/**
 * 同构 HAST 阶段 C：隔离可信增强（KaTeX 公式排版 + lowlight 代码高亮）与有界 LRU 缓存。
 *
 * 安全铁律（对齐 PLAN-v0.4.0 模块 2 第 3 条 / 闭环 H6）：
 * 1. 严格来源隔离：仅消费阶段 A+B 清洗后的干净纯文本与 `data-latex`，任何 UGC 伪造的 `.katex*`/`.hljs*`
 *    均已在阶段 A 连根剥离；
 * 2. KaTeX 隔离限额：函数内纯动态 `await import("katex")` + 运行时导出符号守卫，强制 `trust: false`、
 *    `throwOnError: false`、`maxSize: 10`、`maxExpand: 100`、单条公式长度上限 4096、每次新建空 `macros: {}`
 *    （防 `\gdef` 跨公式污染），输出再经受限几何白名单 HAST 沙箱过滤；未安装 `katex` 或异常时保留安全源码回退；
 * 3. lowlight 隔离限额：函数内纯动态 `await import("lowlight")` + 运行时导出符号守卫，仅对已注册白名单语言
 *    （含 `html`→`xml` 等别名）高亮，递归仅输出 `text` 与仅带 `hljs-*` 类名的 `span`；
 * 4. 有界 LRU 缓存：容量上限 128 条（单条输入 ≤ 256 KB），key 含策略版本 + 完整渲染配置 + 渲染器实际就绪位 + 双哈希，
 *    命中时做原文全等校验确保 100% 零碰撞。
 */
import { parseHtmlFragmentToHast, serializeHastToHtml } from "./hastParser";
import { YANIV_SANITIZE_POLICY_VERSION, sanitizeHtmlToHast } from "./sanitize";
import { normalizeSafeCssColor } from "./security/stylePolicy";
import {
  extractHastText,
  transformStaticHast,
  type StaticTransformOptions,
} from "./transformStaticHast";

import type { Element, ElementContent, Properties, Root, RootContent } from "hast";

export const MAX_LATEX_INPUT_LENGTH = 4096;
export const MAX_MATH_NODES_PER_DOC = 200;
export const MAX_CODE_HIGHLIGHT_LENGTH = 50_000;
export const MAX_CODE_BLOCKS_PER_DOC = 100;
export const MAX_CONTENT_CACHE_ENTRIES = 128;
export const MAX_CACHEABLE_HTML_LENGTH = 262_144;

type KatexRenderFn = (
  latex: string,
  options: {
    displayMode: boolean;
    throwOnError: boolean;
    trust: boolean;
    strict: "ignore";
    output: "html";
    maxSize: number;
    maxExpand: number;
    macros: Record<string, string>;
  },
) => string;

interface LowlightLike {
  registered: (language: string) => boolean;
  highlight: (language: string, value: string) => Root;
  register: (alias: string, grammar: unknown) => void;
}

let cachedKatexRender: KatexRenderFn | null = null;
let katexLoadPromise: Promise<KatexRenderFn | null> | null = null;

let cachedLowlight: LowlightLike | null = null;
let lowlightLoadPromise: Promise<LowlightLike | null> | null = null;

const LANGUAGE_ALIASES: Record<string, string> = {
  html: "xml",
  vue: "xml",
  svg: "xml",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  py: "python",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  yml: "yaml",
  md: "markdown",
  cs: "csharp",
};

async function loadKatexRenderer(): Promise<KatexRenderFn | null> {
  if (cachedKatexRender) return cachedKatexRender;
  if (katexLoadPromise) return katexLoadPromise;

  katexLoadPromise = (async () => {
    try {
      const mod: unknown = await import("katex");
      const candidate =
        mod && typeof mod === "object" && "default" in mod && mod.default ? mod.default : mod;
      if (
        candidate &&
        typeof candidate === "object" &&
        "renderToString" in candidate &&
        typeof candidate.renderToString === "function"
      ) {
        const fn = (candidate as { renderToString: KatexRenderFn }).renderToString.bind(candidate);
        cachedKatexRender = fn;
        return fn;
      }
      katexLoadPromise = null;
      return null;
    } catch {
      // 允许后续宿主动态安装或重试，不永久锁死失败 Promise
      katexLoadPromise = null;
      return null;
    }
  })();

  return katexLoadPromise;
}

async function loadLowlightHighlighter(): Promise<LowlightLike | null> {
  if (cachedLowlight) return cachedLowlight;
  if (lowlightLoadPromise) return lowlightLoadPromise;

  lowlightLoadPromise = (async () => {
    try {
      const mod: unknown = await import("lowlight");
      if (
        mod &&
        typeof mod === "object" &&
        "createLowlight" in mod &&
        typeof mod.createLowlight === "function" &&
        "common" in mod &&
        mod.common &&
        typeof mod.common === "object"
      ) {
        const { createLowlight, common } = mod as {
          createLowlight: (grammars: Record<string, unknown>) => LowlightLike;
          common: Record<string, unknown>;
        };
        const instance = createLowlight(common);
        if (common.xml) {
          instance.register("html", common.xml);
        }
        cachedLowlight = instance;
        return instance;
      }
      lowlightLoadPromise = null;
      return null;
    } catch {
      lowlightLoadPromise = null;
      return null;
    }
  })();

  return lowlightLoadPromise;
}

/**
 * 预加载可选的静态展示增强器（`katex` 与 `lowlight`）。
 * 适用于 SSR 同构首屏直出或客户端在 `app.mount()` 前预热以实现同步增强输出。
 */
export async function preloadContentEnhancers(options?: {
  math?: boolean;
  codeHighlight?: boolean;
}): Promise<{ mathReady: boolean; codeHighlightReady: boolean }> {
  const wantMath = options?.math !== false;
  const wantCode = options?.codeHighlight !== false;
  const [katexFn, lowlightInst] = await Promise.all([
    wantMath ? loadKatexRenderer() : Promise.resolve(null),
    wantCode ? loadLowlightHighlighter() : Promise.resolve(null),
  ]);
  return {
    mathReady: Boolean(katexFn),
    codeHighlightReady: Boolean(lowlightInst),
  };
}

function extractClassList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") return raw.split(/\s+/);
  return [];
}
const KATEX_CLASS_TOKEN_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const KATEX_LENGTH_PROPS = new Set([
  "top",
  "bottom",
  "height",
  "min-height",
  "width",
  "min-width",
  "margin",
  "margin-left",
  "margin-right",
  "margin-top",
  "margin-bottom",
  "padding",
  "padding-left",
  "padding-right",
  "padding-top",
  "padding-bottom",
  "vertical-align",
  "border-width",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "font-size",
]);
const KATEX_COLOR_PROPS = new Set(["color", "background-color", "border-color"]);
const KATEX_BORDER_STYLE_PROPS = new Set([
  "border-style",
  "border-top-style",
  "border-right-style",
  "border-bottom-style",
  "border-left-style",
]);
const ALLOWED_BORDER_STYLE_WORDS = new Set(["none", "solid", "dashed", "dotted", "double"]);
const KATEX_FORBIDDEN_STYLE_VAL_RE =
  /[;{}\\]|\/\*|\*\/|--|!|\b(?:url|var|expression|image-set|attr|fixed|sticky|absolute)\b|@/i;
const SVG_SAFE_ATTR_RE = /^[a-zA-Z0-9.,%\s+-]{1,4096}$/;

function isSafeKatexLengthValue(val: string): boolean {
  const tokens = val.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 4) return false;

  for (const tok of tokens) {
    if (tok === "0" || tok === "auto") continue;
    const m = /^([+-]?\d+(?:\.\d+)?)(em|ex|rem|px|pt|%)$/i.exec(tok);
    if (!m) return false;
    const num = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (!Number.isFinite(num)) return false;
    const abs = Math.abs(num);
    // 阻断 \raisebox{-500em} / \hspace{-9999px} 等负值/超大跨屏 UI 遮挡攻击（上游 maxSize 仅拦截正上限）
    if ((unit === "em" || unit === "ex" || unit === "rem") && abs > 25) {
      throw new RangeError("KaTeX dimension exceeds safe em bound");
    }
    if ((unit === "px" || unit === "pt") && abs > 320) {
      throw new RangeError("KaTeX dimension exceeds safe px bound");
    }
    if (unit === "%" && abs > 200) {
      throw new RangeError("KaTeX dimension exceeds safe percentage bound");
    }
  }
  return true;
}

function sanitizeKatexStyle(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const safeDecls: string[] = [];
  for (const chunk of raw.split(";")) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) continue;
    const prop = trimmed.slice(0, colon).trim().toLowerCase();
    const val = trimmed.slice(colon + 1).trim();
    if (!val || val.length > 80 || KATEX_FORBIDDEN_STYLE_VAL_RE.test(val)) continue;

    if (prop === "position") {
      if (val.toLowerCase() === "relative") {
        safeDecls.push("position: relative");
      }
      continue;
    }

    if (KATEX_COLOR_PROPS.has(prop)) {
      const safeColor = normalizeSafeCssColor(val);
      if (safeColor) {
        safeDecls.push(`${prop}: ${safeColor}`);
      }
      continue;
    }

    if (KATEX_BORDER_STYLE_PROPS.has(prop)) {
      const words = val.toLowerCase().split(/\s+/).filter(Boolean);
      if (
        words.length >= 1 &&
        words.length <= 4 &&
        words.every((w) => ALLOWED_BORDER_STYLE_WORDS.has(w))
      ) {
        safeDecls.push(`${prop}: ${words.join(" ")}`);
      }
      continue;
    }

    if (KATEX_LENGTH_PROPS.has(prop) && isSafeKatexLengthValue(val)) {
      safeDecls.push(`${prop}: ${val}`);
    }
  }
  return safeDecls.length > 0 ? safeDecls.join("; ") : undefined;
}

function sanitizeKatexGeneratedNodes(nodes: RootContent[] | ElementContent[]): ElementContent[] {
  const out: ElementContent[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      out.push({ type: "text", value: node.value });
      continue;
    }
    if (node.type !== "element") continue;

    const tag = node.tagName.toLowerCase();
    const rawProps = node.properties ?? {};

    if (tag === "span") {
      const nextProps: Properties = {};
      const safeCls = extractClassList(rawProps.className).filter((c) =>
        KATEX_CLASS_TOKEN_RE.test(c),
      );
      if (safeCls.length > 0) nextProps.className = safeCls;

      const safeStyle = sanitizeKatexStyle(rawProps.style);
      if (safeStyle) nextProps.style = safeStyle;

      if (rawProps["aria-hidden"] === "true" || rawProps.ariaHidden === "true") {
        nextProps.ariaHidden = "true";
      }

      out.push({
        type: "element",
        tagName: "span",
        properties: nextProps,
        children: sanitizeKatexGeneratedNodes(node.children),
      });
      continue;
    }

    if (tag === "svg" || tag === "path" || tag === "line") {
      const allowedSvgAttrs =
        tag === "svg"
          ? ["width", "height", "viewBox", "preserveAspectRatio"]
          : tag === "path"
            ? ["d", "fill"]
            : ["x1", "y1", "x2", "y2", "stroke", "stroke-width"];
      const nextProps: Properties = {};
      for (const attr of allowedSvgAttrs) {
        const rawVal = rawProps[attr];
        if (typeof rawVal === "string" && SVG_SAFE_ATTR_RE.test(rawVal)) {
          nextProps[attr] = rawVal;
        }
      }
      if (tag === "svg") {
        const safeStyle = sanitizeKatexStyle(rawProps.style);
        if (safeStyle) nextProps.style = safeStyle;
        nextProps.ariaHidden = "true";
      }
      out.push({
        type: "element",
        tagName: tag,
        properties: nextProps,
        children: tag === "svg" ? sanitizeKatexGeneratedNodes(node.children) : [],
      });
    }
  }

  return out;
}

const HLJS_CLASS_TOKEN_RE = /^hljs(?:-[a-zA-Z0-9_-]{1,32})?$/;

function sanitizeLowlightNodes(nodes: RootContent[] | ElementContent[]): ElementContent[] {
  const out: ElementContent[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      out.push({ type: "text", value: node.value });
      continue;
    }
    if (node.type !== "element") continue;

    const children = sanitizeLowlightNodes(node.children);
    if (node.tagName.toLowerCase() !== "span") {
      out.push(...children);
      continue;
    }

    const safeCls = extractClassList(node.properties?.className).filter((c) =>
      HLJS_CLASS_TOKEN_RE.test(c),
    );

    if (safeCls.length === 0) {
      out.push(...children);
      continue;
    }

    out.push({
      type: "element",
      tagName: "span",
      properties: { className: safeCls },
      children,
    });
  }

  return out;
}

function resolveCodeLanguage(codeEl: Element): string | null {
  const rawCls = extractClassList(codeEl.properties?.className);
  for (const cls of rawCls) {
    const m = /^language-([a-z0-9_+-]{1,32})$/i.exec(cls);
    if (m) {
      const lower = m[1].toLowerCase();
      return Object.hasOwn(LANGUAGE_ALIASES, lower) ? LANGUAGE_ALIASES[lower] : lower;
    }
  }
  return null;
}

interface EnhanceCounters {
  mathCount: number;
  codeCount: number;
}

function applyEnhancersToNodes(
  nodes: RootContent[] | ElementContent[],
  katexRender: KatexRenderFn | null,
  lowlight: LowlightLike | null,
  counters: EnhanceCounters,
): ElementContent[] {
  const out: ElementContent[] = [];

  for (const node of nodes) {
    if (node.type !== "element") {
      out.push(node as ElementContent);
      continue;
    }

    const tag = node.tagName.toLowerCase();
    const props = node.properties ?? {};

    // 1. KaTeX 隔离增强：仅消费阶段 B 规范化后的 math 节点上的干净 dataLatex
    if (props.dataType === "math" && katexRender) {
      const latex = typeof props.dataLatex === "string" ? props.dataLatex : "";
      if (
        latex.length > 0 &&
        latex.length <= MAX_LATEX_INPUT_LENGTH &&
        counters.mathCount < MAX_MATH_NODES_PER_DOC
      ) {
        counters.mathCount += 1;
        const isBlock = String(props.dataBlock) === "true";
        try {
          const renderedHtml = katexRender(latex, {
            displayMode: isBlock,
            throwOnError: false,
            trust: false,
            strict: "ignore",
            output: "html",
            maxSize: 10,
            maxExpand: 100,
            // 每次调用必须传入全新空对象，防止 \gdef 跨公式宏污染
            macros: {},
          });
          const parsedKatex = parseHtmlFragmentToHast(renderedHtml, {
            allowTrustedGeometricSvg: true,
          });
          if (!parsedKatex.error && parsedKatex.tree.children.length > 0) {
            const safeChildren = sanitizeKatexGeneratedNodes(parsedKatex.tree.children);
            if (safeChildren.length > 0) {
              out.push({
                ...node,
                children: safeChildren,
              });
              continue;
            }
          }
        } catch {
          // 任何渲染异常静默保留阶段 B 生成的安全源码 <code class="math-fallback">
        }
      }
      out.push(node);
      continue;
    }

    // 2. lowlight 隔离增强：仅消费 <pre><code class="language-*"> 内的干净纯文本
    if (tag === "pre" && lowlight) {
      const codeChild = node.children.find(
        (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "code",
      );
      if (codeChild && counters.codeCount < MAX_CODE_BLOCKS_PER_DOC) {
        const lang = resolveCodeLanguage(codeChild);
        if (lang && lowlight.registered(lang)) {
          const rawCode = extractHastText(codeChild);
          if (rawCode.length > 0 && rawCode.length <= MAX_CODE_HIGHLIGHT_LENGTH) {
            counters.codeCount += 1;
            try {
              const highlightedRoot = lowlight.highlight(lang, rawCode);
              const safeSpans = sanitizeLowlightNodes(highlightedRoot.children);
              const nextPreChildren = node.children.map((c) =>
                c === codeChild ? { ...codeChild, children: safeSpans } : c,
              );
              out.push({
                ...node,
                children: nextPreChildren,
              });
              continue;
            } catch {
              // 异常时保留干净纯文本代码块
            }
          }
        }
      }
      out.push(node);
      continue;
    }

    if (node.children.length > 0) {
      out.push({
        ...node,
        children: applyEnhancersToNodes(node.children, katexRender, lowlight, counters),
      });
    } else {
      out.push(node);
    }
  }

  return out;
}

export interface RenderYanivContentOptions extends StaticTransformOptions {
  /** 是否启用 KaTeX 数学公式排版增强（默认 `true`） */
  math?: boolean;
  /** 是否启用 `lowlight` 代码块语法高亮增强（默认 `true`） */
  codeHighlight?: boolean;
}

interface CacheEntry {
  rawHtml: string;
  renderedHtml: string;
  hasMath: boolean;
  hasCode: boolean;
}

const contentLruCache = new Map<string, CacheEntry>();

function hashStringDual(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2, 33) ^ code;
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function buildContentCacheKey(
  rawHtml: string,
  options: RenderYanivContentOptions | undefined,
  katexActive: boolean,
  lowlightActive: boolean,
): string {
  const safeHosts = Array.isArray(options?.allowedIframeHosts)
    ? options.allowedIframeHosts
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
        .sort()
    : [];
  const cfgKey = JSON.stringify({
    v: YANIV_SANITIZE_POLICY_VERSION,
    hp: options?.headingIdPrefix ?? "ye-h-",
    ei: Boolean(options?.allowEmbedIframe),
    eh: safeHosts,
    k: katexActive,
    l: lowlightActive,
  });
  return `${cfgKey}|${rawHtml.length}:${hashStringDual(rawHtml)}`;
}

function readFromCache(key: string, rawHtml: string): CacheEntry | null {
  const hit = contentLruCache.get(key);
  if (!hit || hit.rawHtml !== rawHtml) return null;
  // LRU 刷新至队尾
  contentLruCache.delete(key);
  contentLruCache.set(key, hit);
  return hit;
}

function writeToCache(
  key: string,
  rawHtml: string,
  renderedHtml: string,
  hasMath: boolean,
  hasCode: boolean,
): void {
  if (rawHtml.length > MAX_CACHEABLE_HTML_LENGTH) return;
  if (contentLruCache.has(key)) {
    contentLruCache.delete(key);
  } else if (contentLruCache.size >= MAX_CONTENT_CACHE_ENTRIES) {
    const oldestKey = contentLruCache.keys().next().value;
    if (oldestKey !== undefined) {
      contentLruCache.delete(oldestKey);
    }
  }
  contentLruCache.set(key, { rawHtml, renderedHtml, hasMath, hasCode });
}

/** 清空内部静态渲染 LRU 缓存（供测试与内存回收使用） */
export function clearYanivContentCache(): void {
  contentLruCache.clear();
}

function treeNeedsMathEnhancement(nodes: RootContent[] | ElementContent[]): boolean {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    if (
      node.properties?.dataType === "math" &&
      typeof node.properties.dataLatex === "string" &&
      node.properties.dataLatex.length > 0
    ) {
      return true;
    }
    if (treeNeedsMathEnhancement(node.children)) return true;
  }
  return false;
}

function treeNeedsCodeEnhancement(nodes: RootContent[] | ElementContent[]): boolean {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    if (node.tagName.toLowerCase() === "pre") {
      const hasLangCode = node.children.some(
        (c) =>
          c.type === "element" &&
          c.tagName.toLowerCase() === "code" &&
          resolveCodeLanguage(c) !== null,
      );
      if (hasLangCode) return true;
    }
    if (treeNeedsCodeEnhancement(node.children)) return true;
  }
  return false;
}

export interface SyncContentRenderResult {
  html: string;
  /** 当前文档是否包含待异步加载渲染器升级的数学公式或带语言代码块 */
  needsAsyncEnhancement: boolean;
}

/**
 * 同步同构渲染流水线（阶段 A + 阶段 B + 可选已预热的阶段 C）。
 * 在 Node 22 SSR（无 `DOMParser`）与客户端首帧输出 100% 逐字节确定性一致的安全 HTML。
 */
export function renderYanivContentSync(
  html: string | null | undefined,
  options?: RenderYanivContentOptions & { usePreloadedEnhancers?: boolean },
): SyncContentRenderResult {
  if (typeof html !== "string" || html.length === 0) {
    return { html: "", needsAsyncEnhancement: false };
  }

  const usePreloaded = Boolean(options?.usePreloadedEnhancers);
  const wantMath = options?.math !== false;
  const wantCode = options?.codeHighlight !== false;
  const katexFn = usePreloaded && wantMath ? cachedKatexRender : null;
  const lowlightInst = usePreloaded && wantCode ? cachedLowlight : null;

  const cacheKey = buildContentCacheKey(html, options, Boolean(katexFn), Boolean(lowlightInst));
  const cached = readFromCache(cacheKey, html);
  // O(1) 缓存命中直接短路返回，不再重跑 parse5 + hast-util-sanitize + transformStaticHast
  if (cached !== null) {
    const needsMath = wantMath && !katexFn && cached.hasMath;
    const needsCode = wantCode && !lowlightInst && cached.hasCode;
    return {
      html: cached.renderedHtml,
      needsAsyncEnhancement: needsMath || needsCode,
    };
  }

  const sanitizedTree = sanitizeHtmlToHast(html, { keepHeadingAnchors: true });
  const structuredTree = transformStaticHast(sanitizedTree, options);

  const hasMath = treeNeedsMathEnhancement(structuredTree.children);
  const hasCode = treeNeedsCodeEnhancement(structuredTree.children);
  const needsMath = wantMath && !katexFn && hasMath;
  const needsCode = wantCode && !lowlightInst && hasCode;

  let finalTree: Root = structuredTree;
  if (katexFn || lowlightInst) {
    finalTree = {
      type: "root",
      children: applyEnhancersToNodes(structuredTree.children, katexFn, lowlightInst, {
        mathCount: 0,
        codeCount: 0,
      }),
    };
  }

  const rendered = serializeHastToHtml(finalTree);
  writeToCache(cacheKey, html, rendered, hasMath, hasCode);

  return {
    html: rendered,
    needsAsyncEnhancement: needsMath || needsCode,
  };
}

/**
 * 异步完整渲染流水线（阶段 A + 阶段 B + 按需动态加载的阶段 C KaTeX / lowlight 增强）。
 * Node 22 SSR 预渲染与浏览器客户端输出逐字节一致。
 */
export async function renderYanivContentAsync(
  html: string | null | undefined,
  options?: RenderYanivContentOptions,
): Promise<string> {
  if (typeof html !== "string" || html.length === 0) {
    return "";
  }

  const wantMath = options?.math !== false;
  const wantCode = options?.codeHighlight !== false;

  // O(1) 快速路径：以当前已就绪的增强器状态查缓存，若命中且已满足所需的 math/code 增强，直接短路返回
  const fastKatex = wantMath ? cachedKatexRender : null;
  const fastLowlight = wantCode ? cachedLowlight : null;
  const fastKey = buildContentCacheKey(html, options, Boolean(fastKatex), Boolean(fastLowlight));
  const fastHit = readFromCache(fastKey, html);
  if (
    fastHit !== null &&
    (!wantMath || !fastHit.hasMath || Boolean(fastKatex)) &&
    (!wantCode || !fastHit.hasCode || Boolean(fastLowlight))
  ) {
    return fastHit.renderedHtml;
  }

  const sanitizedTree = sanitizeHtmlToHast(html, { keepHeadingAnchors: true });
  const structuredTree = transformStaticHast(sanitizedTree, options);

  const hasMath = treeNeedsMathEnhancement(structuredTree.children);
  const hasCode = treeNeedsCodeEnhancement(structuredTree.children);
  const shouldLoadMath = wantMath && hasMath;
  const shouldLoadCode = wantCode && hasCode;

  const [katexFn, lowlightInst] = await Promise.all([
    shouldLoadMath ? loadKatexRenderer() : Promise.resolve(null),
    shouldLoadCode ? loadLowlightHighlighter() : Promise.resolve(null),
  ]);

  const cacheKey = buildContentCacheKey(html, options, Boolean(katexFn), Boolean(lowlightInst));
  const cached = readFromCache(cacheKey, html);
  if (cached !== null) {
    return cached.renderedHtml;
  }

  const enhancedTree: Root =
    katexFn || lowlightInst
      ? {
          type: "root",
          children: applyEnhancersToNodes(structuredTree.children, katexFn, lowlightInst, {
            mathCount: 0,
            codeCount: 0,
          }),
        }
      : structuredTree;

  const rendered = serializeHastToHtml(enhancedTree);
  writeToCache(cacheKey, html, rendered, hasMath, hasCode);
  return rendered;
}
