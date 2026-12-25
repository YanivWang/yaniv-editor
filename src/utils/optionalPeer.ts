/**
 * 可选 Peer 依赖（`katex` / `mammoth` / `docx` / `file-saver`）运行时动态加载与符号守卫。
 *
 * 背景（PLAN-v0.4.0 B1）：
 * 1. 所有对 optional peer 的引用必须为函数内纯字面量 `await import("...")`，
 *    严禁模块顶层静态 `import`（否则未安装可选包的宿主在 `vite build` 静态扫描期直接失败），
 *    且禁止在公开 `.d.ts` 中泄漏任何可选包类型；
 * 2. Vite 生产构建在宿主未安装 optional peer 时，会将动态 `import("pkg")` 编译为返回空对象 `{}`
 *    的 `__viteOptionalPeerDep` shim（不会 reject 进入 `catch`），因此加载后必须执行**运行时导出符号校验**。
 */
import { ref } from "vue";

import type { KatexRenderOptions } from "@/extensions/math/types";

export type OptionalPeerName = "katex" | "mammoth" | "docx" | "file-saver";

export class OptionalPeerMissingError extends Error {
  readonly peerName: OptionalPeerName;

  constructor(peerName: OptionalPeerName, detail?: string) {
    super(
      detail
        ? `Optional peer dependency "${peerName}" is unavailable (${detail}).`
        : `Optional peer dependency "${peerName}" is not installed.`,
    );
    this.name = "OptionalPeerMissingError";
    this.peerName = peerName;
  }
}

export function isOptionalPeerMissingError(error: unknown): error is OptionalPeerMissingError {
  return error instanceof OptionalPeerMissingError;
}

export interface KatexPeerApi {
  renderToString: (
    latex: string,
    options?: KatexRenderOptions & { displayMode?: boolean },
  ) => string;
}

export interface MammothImageElementInput {
  contentType?: string;
  altText?: string;
  read: (encoding?: "base64") => Promise<string | ArrayBuffer | Uint8Array>;
  readAsArrayBuffer?: () => Promise<ArrayBuffer>;
  readAsBase64String?: () => Promise<string>;
}

export interface MammothPeerApi {
  convertToHtml: (
    input: { arrayBuffer: ArrayBuffer },
    options?: {
      styleMap?: string[];
      convertImage?: unknown;
    },
  ) => Promise<{ value: string; messages: Array<{ message: string }> }>;
  images?: {
    imgElement: (
      handler: (image: MammothImageElementInput) => Promise<Record<string, string>>,
    ) => unknown;
  };
}

export type FileSaverSaveAs = (data: Blob, filename?: string) => void;

/**
 * KaTeX 纯函数库缓存：库本身无实例状态，同页多实例共享避免重复动态 import。
 * 配合 `katexLoadedVersion` 让挂载更早的 `MathNodeView` 在异步加载完成后自动重算。
 */
let cachedKatexApi: KatexPeerApi | null = null;
let katexLoadPromise: Promise<KatexPeerApi | null> | null = null;
export const katexLoadedVersion = ref(0);

function safeReadDefault(mod: unknown): unknown {
  if (!mod || (typeof mod !== "object" && typeof mod !== "function")) return undefined;
  try {
    return "default" in mod ? (mod as { default?: unknown }).default : undefined;
  } catch {
    return undefined;
  }
}

function extractKatexApi(mod: unknown): KatexPeerApi | null {
  if (!mod || (typeof mod !== "object" && typeof mod !== "function")) return null;
  try {
    const def = safeReadDefault(mod);
    const candidate = (def ?? mod) as { renderToString?: unknown };
    if (typeof candidate.renderToString === "function") {
      return candidate as KatexPeerApi;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 同步读取已就绪的 KaTeX 实例（未加载或宿主未安装时返回 `null`）。
 */
export function getLoadedKatexPeer(): KatexPeerApi | null {
  return cachedKatexApi;
}

/**
 * 异步加载并校验 `katex` 可选依赖。
 * 未安装或遇到 Vite 生产空 shim `{}` 时返回 `null`（不抛未捕获异常，保证 `full`/`notion` 最小安装不崩溃）。
 */
export async function ensureKatexPeerLoaded(): Promise<KatexPeerApi | null> {
  if (cachedKatexApi) return cachedKatexApi;
  if (katexLoadPromise) return katexLoadPromise;

  const currentPromise = import("katex")
    .then((mod) => {
      const api = extractKatexApi(mod);
      if (api) {
        cachedKatexApi = api;
        katexLoadedVersion.value += 1;
      }
      return api;
    })
    .catch(() => null)
    .finally(() => {
      if (katexLoadPromise === currentPromise) {
        katexLoadPromise = null;
      }
    });

  katexLoadPromise = currentPromise;
  return currentPromise;
}

/** 仅供测试在模拟缺包/空 shim 后复位缓存使用 */
export function resetKatexPeerCacheForTest(): void {
  cachedKatexApi = null;
  katexLoadPromise = null;
}

/**
 * 动态加载并校验 `mammoth` 可选依赖；缺失或为空 shim 时抛 `OptionalPeerMissingError("mammoth")`。
 */
export async function loadMammothPeer(): Promise<MammothPeerApi> {
  let mod: unknown;
  try {
    mod = await import("mammoth");
  } catch {
    throw new OptionalPeerMissingError("mammoth");
  }

  let candidate: Partial<MammothPeerApi> | undefined;
  try {
    const def = safeReadDefault(mod) as Partial<MammothPeerApi> | undefined;
    candidate = def ?? (mod as Partial<MammothPeerApi> | undefined);
    if (!candidate || typeof candidate.convertToHtml !== "function") {
      throw new OptionalPeerMissingError("mammoth", "invalid module exports / empty shim");
    }
  } catch (err) {
    if (isOptionalPeerMissingError(err)) throw err;
    throw new OptionalPeerMissingError("mammoth", "invalid module exports / empty shim");
  }

  return candidate as MammothPeerApi;
}

export type DocxConstructor<T = unknown> = new (...args: unknown[]) => T;

export interface DocxPeerApi {
  Document: DocxConstructor;
  Paragraph: DocxConstructor;
  TextRun: DocxConstructor;
  ImageRun?: DocxConstructor;
  Table: DocxConstructor;
  TableRow: DocxConstructor;
  TableCell: DocxConstructor;
  ExternalHyperlink: DocxConstructor;
  HeadingLevel: Record<string, unknown>;
  AlignmentType: Record<string, unknown>;
  WidthType: Record<string, unknown>;
  BorderStyle: Record<string, unknown>;
  ShadingType?: Record<string, unknown>;
  VerticalAlign?: Record<string, unknown>;
  Packer: {
    toBlob: (doc: unknown) => Promise<Blob>;
  };
}

/**
 * 动态加载并校验 `docx` 可选依赖（不向公开声明泄漏 `docx` 类型）。
 */
export async function loadDocxPeer(): Promise<DocxPeerApi> {
  let mod: unknown;
  try {
    mod = await import("docx");
  } catch {
    throw new OptionalPeerMissingError("docx");
  }

  let resolved: Partial<DocxPeerApi>;
  try {
    const candidate = (mod ?? {}) as Partial<DocxPeerApi>;
    const def = safeReadDefault(mod) as Partial<DocxPeerApi> | undefined;
    resolved = typeof candidate.Document === "function" ? candidate : (def ?? {});

    if (
      typeof resolved.Document !== "function" ||
      typeof resolved.Paragraph !== "function" ||
      typeof resolved.TextRun !== "function" ||
      typeof resolved.Packer?.toBlob !== "function"
    ) {
      throw new OptionalPeerMissingError("docx", "invalid module exports / empty shim");
    }
  } catch (err) {
    if (isOptionalPeerMissingError(err)) throw err;
    throw new OptionalPeerMissingError("docx", "invalid module exports / empty shim");
  }

  return resolved as DocxPeerApi;
}

/**
 * 动态加载并校验 `file-saver` 可选依赖。
 */
export async function loadFileSaverPeer(): Promise<FileSaverSaveAs> {
  let mod: unknown;
  try {
    mod = await import("file-saver");
  } catch {
    throw new OptionalPeerMissingError("file-saver");
  }

  let saveAs: unknown = null;
  try {
    const record = (mod ?? {}) as { saveAs?: unknown };
    const def = safeReadDefault(mod);
    saveAs =
      typeof record.saveAs === "function"
        ? record.saveAs
        : typeof def === "function"
          ? def
          : typeof (def as { saveAs?: unknown } | undefined)?.saveAs === "function"
            ? (def as { saveAs: FileSaverSaveAs }).saveAs
            : null;
  } catch {
    saveAs = null;
  }

  if (!saveAs) {
    throw new OptionalPeerMissingError("file-saver", "invalid module exports / empty shim");
  }

  return saveAs as FileSaverSaveAs;
}
