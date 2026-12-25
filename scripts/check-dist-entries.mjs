#!/usr/bin/env node
/**
 * 发布前产物全链路自检：
 * 1. 真正加载 `package.json#exports` 的每个入口（ESM `import()` + CJS `require()`）与 CSS 资产；
 * 2. 检验 `.d.ts` / `.d.cts` 非转发空壳，且零泄漏 optional peer（katex/docx/mammoth/file-saver）类型及跨入口 AI 增强泄漏；
 * 3. 递归验证 `dist/content.*` 及 `dist/content.d.ts` 100% 零编辑器内核（@tiptap/* / prosemirror-* / reka-ui）与零 Node 内置模块依赖；
 * 4. 在 Node 22 无 DOMParser/window/document 环境下实测 `dist/content.esm.js` 与 `dist/content.cjs` 同构 HTML 清洗输出逐字节一致（含红队 PoC）；
 * 5. 在真实隔离发布包（仅物理拷贝 `package.json` + `dist/`，杜绝 `symlink` `realpath` 穿透源仓 `devDependencies`）下，
 *    使用真实 `tsc`（`Node16` / `NodeNext` / `Bundler`，强制 `skipLibCheck: false`）
 *    分别编译「全入口消费者」与「零 `@tiptap` 依赖的纯 `/content` 展示端消费者」`.mts` + `.cts` 探针。
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const require = createRequire(join(root, "dist/"));

const OPTIONAL_PEERS = Object.entries(pkg.peerDependenciesMeta ?? {})
  .filter(([, meta]) => meta?.optional === true)
  .map(([name]) => name);

const ESCAPED_BUILTINS = builtinModules
  .map((mod) => mod.replace(/^node:/, ""))
  .filter((value, index, list) => list.indexOf(value) === index)
  .map((mod) => mod.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");

const FORBIDDEN_CONTENT_MODULES_PART = `(?:@tiptap\\/|prosemirror-|reka-ui|node:|(?:${ESCAPED_BUILTINS})(?:["'/]))`;

const FORBIDDEN_IN_CONTENT_RE = new RegExp(
  `(?:from\\s*["']|import\\s*["']|import\\s*\\(\\s*["']|require\\s*\\(\\s*["']|declare\\s+module\\s*["']|types\\s*=\\s*["'])${FORBIDDEN_CONTENT_MODULES_PART}`,
);

const AI_AUGMENTATION_IN_NON_AI_RE =
  /\b(?:acceptAiSuggestion|rejectAiSuggestion|stashAiSuggestion|reopenAiSuggestion|continueWriting|customAi|polish|summarize|translate)\s*:/;

const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.error(`✗ ${msg}`);
};
const pass = (msg) => console.log(`✓ ${msg}`);

function collectTargets() {
  const targets = [];
  for (const [subpath, value] of Object.entries(pkg.exports ?? {})) {
    if (subpath === "./package.json") continue;

    if (typeof value === "string") {
      targets.push({ subpath, condition: "default", file: value, kind: "asset" });
      continue;
    }
    for (const condition of ["import", "require"]) {
      const branch = value[condition];
      if (!branch) {
        fail(`exports["${subpath}"] 缺少 "${condition}" 条件`);
        continue;
      }
      targets.push({
        subpath,
        condition,
        file: branch.default,
        types: branch.types,
        kind: condition,
      });
    }
  }
  return targets;
}

/** 递归扫描 JS 或 .d.ts 产物文件及其相对 import/export 闭包 */
function collectRelativeChunkClosure(entryAbs, visited = new Set()) {
  if (visited.has(entryAbs) || !existsSync(entryAbs)) return visited;
  visited.add(entryAbs);
  const code = readFileSync(entryAbs, "utf8");
  const relSpecifiers = [
    ...code.matchAll(
      /(?:from\s*|import\s*|import\s*\(\s*|require\s*\(\s*|path\s*=\s*)["'](\.[^"']+)["']/g,
    ),
  ].map((m) => m[1]);

  for (const rel of relSpecifiers) {
    const candidate = resolve(dirname(entryAbs), rel);
    for (const ext of ["", ".d.ts", ".d.cts", ".js", ".cjs"]) {
      if (existsSync(`${candidate}${ext}`)) {
        collectRelativeChunkClosure(`${candidate}${ext}`, visited);
      }
    }
  }
  return visited;
}

/** 掩码 JS 源码中的块注释与行注释（保留字符串字面量不被误伤） */
function maskJsComments(code) {
  return code.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => (match.startsWith("/") ? " " : match),
  );
}

/** 按配平括号剥离 CJS 中由动态 `import()` 编译出的 `Promise.resolve().then(...)` 异步块 */
function stripCjsDynamicImportPromises(code) {
  const marker = "Promise.resolve().then(";
  let result = "";
  let cursor = 0;
  while (cursor < code.length) {
    const idx = code.indexOf(marker, cursor);
    if (idx === -1) {
      result += code.slice(cursor);
      break;
    }
    result += code.slice(cursor, idx);
    let depth = 1;
    let i = idx + marker.length;
    while (i < code.length && depth > 0) {
      const ch = code[i];
      if (ch === '"' || ch === "'" || ch === "`") {
        const quote = ch;
        i += 1;
        while (i < code.length && code[i] !== quote) {
          if (code[i] === "\\") i += 1;
          i += 1;
        }
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
      }
      i += 1;
    }
    cursor = i;
  }
  return result;
}

/** 仅沿顶层静态 import/export/require 收集启动期同步加载的相对 chunk 闭包（排除 ESM 动态 import(...) 与 CJS Promise.resolve().then(...) 异步分包） */
function collectStaticStartupChunkClosure(entryAbs, visited = new Set()) {
  if (visited.has(entryAbs) || !existsSync(entryAbs)) return visited;
  visited.add(entryAbs);
  const masked = maskJsComments(readFileSync(entryAbs, "utf8"));
  const cleaned = entryAbs.endsWith(".cjs") ? stripCjsDynamicImportPromises(masked) : masked;
  const staticRelSpecifiers = [
    ...cleaned.matchAll(/(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*)["'](\.[^"']+)["']/g),
  ].map((m) => m[1]);

  for (const rel of staticRelSpecifiers) {
    const candidate = resolve(dirname(entryAbs), rel);
    for (const ext of ["", ".js", ".cjs"]) {
      if (existsSync(`${candidate}${ext}`)) {
        collectStaticStartupChunkClosure(`${candidate}${ext}`, visited);
      }
    }
  }
  return visited;
}

/** 在真实 Node 运行时清空 dist/*.cjs 缓存后同步 require 入口，采样实际同步加载进 require.cache 的本包 CJS 文件集 */
function collectRuntimeSyncRequiredCjsFiles(entryAbs) {
  const distPrefix = `${resolve(root, "dist")}/`;
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(distPrefix)) {
      delete require.cache[key];
    }
  }
  require(entryAbs);
  return new Set(Object.keys(require.cache).filter((key) => key.startsWith(distPrefix)));
}

function verifyStaticStartupClosureAndCodeSplit() {
  const GATED_MARKERS = [
    'new PluginKey("dragHandle")',
    'new PluginKey("slashCommand")',
    'new PluginKey("markdownPaste")',
    "yanivSearchReplace",
    "chat/completions",
  ];

  // 1) 主入口 index.esm.js & index.cjs 全量静态启动闭包不得混入门控能力
  for (const indexRel of ["dist/index.esm.js", "dist/index.cjs"]) {
    const indexAbs = resolve(root, indexRel);
    const indexClosure = collectStaticStartupChunkClosure(indexAbs);
    if (indexRel.endsWith(".cjs")) {
      for (const loaded of collectRuntimeSyncRequiredCjsFiles(indexAbs)) {
        indexClosure.add(loaded);
      }
    }
    let indexClean = true;
    for (const chunkFile of indexClosure) {
      const text = readFileSync(chunkFile, "utf8");
      for (const marker of GATED_MARKERS) {
        if (text.includes(marker)) {
          indexClean = false;
          fail(`${indexRel} 静态启动闭包 (${chunkFile}) 混入了门控能力特征串: ${marker}`);
        }
      }
    }
    if (indexClean) {
      pass(`${indexRel} 静态启动闭包 (${indexClosure.size} 文件) 门控能力代码分割完备`);
    }
  }

  // 2) 行内入口 inline.esm.js & inline.cjs 全量静态启动闭包零引用 Full 专属壳层/面板/分页/AI托管/预设及门控扩展
  const FORBIDDEN_FULL_MARKERS_IN_INLINE = [
    ...GATED_MARKERS,
    "FullEditorShell",
    "EditorWorkspace",
    "provideOutlinePanel",
    'Symbol("outlinePanel")',
    "provideFindReplacePanel",
    'Symbol("findReplacePanel")',
    "provideBlockMenuHost",
    'Symbol("blockMenuHost")',
    "calculatePages",
    "A4_HEIGHT_PX",
    "setHostAiConfig",
    "yaniv-ai-config",
    "officePasteImageTitle",
    "outline-rail__handle",
    "COMPACT_TOOLBAR_CONFIG",
    "FULL_TOOLBAR_CONFIG",
    "fullEditorPresetConfig",
  ];

  for (const inlineRel of ["dist/inline.esm.js", "dist/inline.cjs"]) {
    const inlineAbs = resolve(root, inlineRel);
    const inlineClosure = collectStaticStartupChunkClosure(inlineAbs);
    if (inlineRel.endsWith(".cjs")) {
      for (const loaded of collectRuntimeSyncRequiredCjsFiles(inlineAbs)) {
        inlineClosure.add(loaded);
      }
    }
    let inlineClean = true;
    for (const chunkFile of inlineClosure) {
      const text = readFileSync(chunkFile, "utf8");
      for (const marker of FORBIDDEN_FULL_MARKERS_IN_INLINE) {
        if (text.includes(marker)) {
          inlineClean = false;
          fail(`${inlineRel} 静态启动闭包 (${chunkFile}) 泄漏了 Full 专属模块特征串: ${marker}`);
        }
      }
    }
    if (inlineClean) {
      pass(`${inlineRel} 静态启动闭包 (${inlineClosure.size} 文件) 零 Full 专属模块泄漏`);
    }
  }
}

function assertDeclarationQuality(label, subpath, typesPath) {
  const typesAbs = resolve(root, typesPath);
  if (!existsSync(typesAbs)) {
    fail(`${label}: 类型声明缺失 ${typesPath}`);
    return;
  }

  const content = readFileSync(typesAbs, "utf8");
  if (/^export \* from ['"]\.\/src\//m.test(content)) {
    fail(`${label}: ${typesPath} 是未打包的 ./src/ 转发空壳`);
    return;
  }
  if (content.trim().length < 300) {
    fail(`${label}: ${typesPath} 仅 ${content.length}B，疑似类型打包失效`);
    return;
  }

  // 所有公开声明文件禁止引用 optional peer 类型
  for (const optPkg of OPTIONAL_PEERS) {
    const escaped = optPkg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const leakRe = new RegExp(
      `(?:from\\s*["']${escaped}(?:["'/])|import\\s*\\(\\s*["']${escaped}(?:["'/])|declare\\s+module\\s*["']${escaped}(?:["'/])|types\\s*=\\s*["']${escaped}["'])`,
    );
    if (leakRe.test(content)) {
      fail(`${label}: ${typesPath} 泄漏了可选 peer 依赖 "${optPkg}" 的类型引用`);
    }
  }

  // 非 /ai 入口的声明文件不得混入 /ai 子包专属 declare module 命令增强块
  if (subpath !== "./ai") {
    const declareBlocks = content.match(/^declare module "[^"]+" \{\n[\s\S]*?^\}/gm) ?? [];
    if (declareBlocks.some((block) => AI_AUGMENTATION_IN_NON_AI_RE.test(block))) {
      fail(`${label}: ${typesPath} 混入了 /ai 专属的 @tiptap/core 命令增强声明`);
    }
  }
}

async function verifyContentIsomorphicZeroKernel() {
  for (const relFile of [
    "dist/content.esm.js",
    "dist/content.cjs",
    "dist/content.d.ts",
    "dist/content.d.cts",
  ]) {
    const abs = resolve(root, relFile);
    if (!existsSync(abs)) {
      fail(`content 零内核检查：缺少 ${relFile}`);
      continue;
    }
    const closure = collectRelativeChunkClosure(abs);

    let clean = true;
    for (const chunkFile of closure) {
      const text = readFileSync(chunkFile, "utf8");
      const hit = FORBIDDEN_IN_CONTENT_RE.exec(text);
      if (hit) {
        clean = false;
        fail(`${relFile} 可达闭包 (${chunkFile}) 含禁止的编辑器内核或 Node 专属依赖: ${hit[0]}`);
      }
    }
    if (clean) {
      pass(`${relFile} 可达闭包 (${closure.size} 文件) 零编辑器内核 & 零 Node 内置模块依赖`);
    }
  }

  const savedGlobals = {
    DOMParser: globalThis.DOMParser,
    window: globalThis.window,
    document: globalThis.document,
  };
  try {
    delete globalThis.DOMParser;
    delete globalThis.window;
    delete globalThis.document;

    const esmMod = await import(pathToFileURL(resolve(root, "dist/content.esm.js")).href);
    const cjsMod = require(resolve(root, "dist/content.cjs"));

    const probeInput = [
      '<p id="clobber" style="color: #2563eb; position: fixed; inset: 0">Hello <strong>SSR</strong></p>',
      "<p style=\"constructor: /* ' */; position: fixed; inset: 0; z-index: 999999; background: url(https://evil.example/steal); /* ' */\">desync</p>",
      '<a href="java\tscript:80/%0aalert(1)">bad</a>',
      '<a href="/\\evil.example/x">伪路径</a>',
      '<a href="https:foo">假哨兵测试</a>',
      '<a href="https://example.com/docs">docs</a>',
      "<details open><summary>折叠标题</summary><p>折叠正文</p></details>",
      '<svg onload="alert(1)"><script>alert(2)</script></svg>',
      '<span class="katex-html">forged</span>',
    ].join("");

    const esmHtml = esmMod.sanitizeYanivHtml(probeInput);
    const cjsHtml = cjsMod.sanitizeYanivHtml(probeInput);
    const esmPortable = esmMod.toPortableHtml(
      '<div data-type="toggle" data-open="true"><p>标题</p><p>内容</p></div>',
      { target: "wechat-mp" },
    );
    const cjsPortable = cjsMod.toPortableHtml(
      '<div data-type="toggle" data-open="true"><p>标题</p><p>内容</p></div>',
      { target: "wechat-mp" },
    );

    if (typeof esmHtml !== "string" || esmHtml.length === 0) {
      fail("content 同构探针：ESM sanitizeYanivHtml 返回空结果");
    } else if (esmHtml !== cjsHtml || esmPortable.html !== cjsPortable.html) {
      fail(`content 同构探针：ESM 与 CJS 输出不一致\n  ESM: ${esmHtml}\n  CJS: ${cjsHtml}`);
    } else if (
      esmPortable.warnings.length === 0 ||
      esmPortable.warnings[0].code !== "toggle-flattened"
    ) {
      fail("content 同构探针：toPortableHtml(wechat-mp) 未返回预期的有损降级诊断");
    } else if (
      esmHtml.includes("javascript:") ||
      esmHtml.includes("evil.example") ||
      esmHtml.includes("yaniv.local") ||
      esmHtml.includes("position") ||
      esmHtml.includes("constructor") ||
      esmHtml.includes("<svg") ||
      esmHtml.includes("<script") ||
      esmHtml.includes('id="clobber"') ||
      esmHtml.includes("katex-html") ||
      !esmHtml.includes("<details open>")
    ) {
      fail(`content 同构探针：危险载荷未被清除或合法语义属性丢失: ${esmHtml}`);
    } else {
      pass(
        "content 同构探针：无 DOMParser 纯 Node 22 下 ESM / CJS 输出逐字节一致且通过全部红队载荷",
      );
    }

    // 进一步在无 DOM 的纯 Node 22 环境下验证 <YanivContentView> 服务端 SSR renderToString
    const { createSSRApp } = await import("vue");
    const { renderToString } = await import("vue/server-renderer");
    const ssrHtml = await renderToString(
      createSSRApp(esmMod.YanivContentView, {
        content:
          '<div data-type="callout" data-color="blue"><p>段1</p><p>段2</p></div><div data-type="toggle" data-open="false"><p>折叠项</p><p>隐藏正文</p></div>',
        appearance: "notion",
      }),
    );
    if (
      !ssrHtml.includes('class="yaniv-prose appearance-notion"') ||
      !ssrHtml.includes("callout-block__body") ||
      !ssrHtml.includes("<details") ||
      !ssrHtml.includes("toggle-block__summary")
    ) {
      fail(`content SSR 探针：<YanivContentView> 服务端输出缺失关键静态结构: ${ssrHtml}`);
    } else {
      pass("content SSR 探针：无 DOM 纯 Node 22 下 <YanivContentView> renderToString 输出完备");
    }
  } finally {
    if (savedGlobals.DOMParser !== undefined) globalThis.DOMParser = savedGlobals.DOMParser;
    if (savedGlobals.window !== undefined) globalThis.window = savedGlobals.window;
    if (savedGlobals.document !== undefined) globalThis.document = savedGlobals.document;
  }
}

async function verifyMarkdownIsomorphic() {
  const savedGlobals = {
    DOMParser: globalThis.DOMParser,
    window: globalThis.window,
    document: globalThis.document,
  };
  try {
    delete globalThis.DOMParser;
    delete globalThis.window;
    delete globalThis.document;

    const esmMod = await import(pathToFileURL(resolve(root, "dist/markdown.esm.js")).href);
    const cjsMod = require(resolve(root, "dist/markdown.cjs"));

    const sampleMd = [
      "# 标题与公式",
      "",
      "> [!NOTE]",
      "> 这是提示段落，含 **加粗** 与行内公式 $a^2 + b^2 = c^2$ 以及价格 $100 and $200。",
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "| 列 A | 列 B |",
      "| :--- | :---: |",
      "| 数据 1 | 数据 2 |",
      "",
      "- [x] 已完成任务",
      "- [ ] 待办任务",
    ].join("\n");

    const esmParsed = esmMod.parseMarkdownToDoc(sampleMd);
    const cjsParsed = cjsMod.parseMarkdownToDoc(sampleMd);
    const esmOut = esmMod.serializeDocToMarkdown(esmParsed.doc);
    const cjsOut = cjsMod.serializeDocToMarkdown(cjsParsed.doc);

    const mathPara = esmParsed.json.content?.find(
      (n) =>
        n.type === "paragraph" &&
        n.content?.[0]?.type === "math" &&
        n.content[0].attrs?.block === true,
    );

    if (
      JSON.stringify(esmParsed.json) !== JSON.stringify(cjsParsed.json) ||
      esmOut.markdown !== cjsOut.markdown
    ) {
      fail("markdown 同构探针：ESM 与 CJS 解析/序列化输出不一致");
    } else if (!mathPara) {
      fail("markdown 同构探针：顶层块级 $$...$$ 未包裹为 paragraph > math({ block: true })");
    } else if (esmParsed.warnings.length > 0 || esmOut.warnings.length > 0) {
      fail(
        `markdown 同构探针：无损子集意外产生告警: ${JSON.stringify([...esmParsed.warnings, ...esmOut.warnings])}`,
      );
    } else {
      pass(
        "markdown 同构探针：无 DOM 纯 Node 22 下 ESM / CJS 双向往返一致且严守 inline math 包装契约",
      );
    }

    // 安全红队载荷校验：allowDangerousHtml: false + 静态媒体白名单 + @mention 零伪造 + ai-strict 零媒体
    const hostileMd = [
      "<script>alert(1)</script>",
      "",
      "![svg](data:image/svg+xml;base64,PHN2Zz4=)",
      "",
      "![blob](blob:https://example.com/uuid)",
      "",
      "[bad](javascript:alert(1)) @alice",
    ].join("\n");

    const hostileRes = esmMod.parseMarkdownToDoc(hostileMd);
    const hostileJsonStr = JSON.stringify(hostileRes.json);
    const strictRes = esmMod.parseMarkdownToDoc(
      "![ok](https://example.com/a.png) [link](https://example.com)",
      {
        profile: "ai-strict",
      },
    );

    if (
      hostileJsonStr.includes('"type":"image"') ||
      hostileJsonStr.includes('"type":"mention"') ||
      hostileJsonStr.includes("javascript:") ||
      !hostileJsonStr.includes("<script>alert(1)</script>") ||
      !hostileRes.warnings.some((w) => w.code === "UNSAFE_MEDIA_URL_REJECTED") ||
      !hostileRes.warnings.some((w) => w.code === "UNSAFE_LINK_URL_STRIPPED")
    ) {
      fail(`markdown 安全探针：危险载荷或伪造 Mention 未被正确拦截: ${hostileJsonStr}`);
    } else if (
      JSON.stringify(strictRes.json).includes('"type":"image"') ||
      !strictRes.warnings.some((w) => w.code === "STRICT_MEDIA_STRIPPED")
    ) {
      fail("markdown 安全探针：ai-strict 未剥离外部图片媒体");
    } else {
      pass(
        "markdown 安全探针：allowDangerousHtml:false、静态媒体白名单、@mention 零伪造与 ai-strict 零媒体全部通过",
      );
    }
  } finally {
    if (savedGlobals.DOMParser !== undefined) globalThis.DOMParser = savedGlobals.DOMParser;
    if (savedGlobals.window !== undefined) globalThis.window = savedGlobals.window;
    if (savedGlobals.document !== undefined) globalThis.document = savedGlobals.document;
  }
}

function stagePublishedPackageInto(nmDir) {
  const pkgTarget = join(nmDir, "@yanivjs/yaniv-editor");
  mkdirSync(pkgTarget, { recursive: true });
  // 仅真实拷贝发布态 package.json + dist/，杜绝 symlink realpath 回溯源仓 node_modules / src/
  cpSync(resolve(root, "package.json"), join(pkgTarget, "package.json"));
  cpSync(resolve(root, "dist"), join(pkgTarget, "dist"), { recursive: true });
}

function runTscMatrix(tscBin, probeRoot, suiteLabel) {
  const modes = [
    {
      label: `${suiteLabel} — Node16 (ESM .mts + CJS .cts)`,
      module: "Node16",
      moduleResolution: "Node16",
      files: ["consumer.mts", "consumer.cts"],
    },
    {
      label: `${suiteLabel} — NodeNext (ESM .mts + CJS .cts)`,
      module: "NodeNext",
      moduleResolution: "NodeNext",
      files: ["consumer.mts", "consumer.cts"],
    },
    {
      label: `${suiteLabel} — Bundler (ESM .mts)`,
      module: "ESNext",
      moduleResolution: "Bundler",
      files: ["consumer.mts"],
    },
  ];

  for (const mode of modes) {
    const tsconfigPath = join(probeRoot, `tsconfig.${mode.moduleResolution.toLowerCase()}.json`);
    writeFileSync(
      tsconfigPath,
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            lib: ["ES2022", "DOM", "DOM.Iterable"],
            module: mode.module,
            moduleResolution: mode.moduleResolution,
            strict: true,
            skipLibCheck: false,
            noEmit: true,
            types: [],
          },
          files: mode.files,
        },
        null,
        2,
      ),
    );

    try {
      execFileSync(process.execPath, [tscBin, "-p", tsconfigPath], {
        cwd: probeRoot,
        stdio: "pipe",
        encoding: "utf8",
      });
      pass(`真实 tsc 类型消费探针 [skipLibCheck: false] — ${mode.label}`);
    } catch (err) {
      const output = `${err.stdout ?? ""}\n${err.stderr ?? ""}`.trim();
      fail(`真实 tsc 类型消费探针 [${mode.label}] 编译失败:\n${output}`);
    }
  }
}

function verifyRealTypeScriptConsumers() {
  const tscBin = resolve(root, "node_modules/typescript/bin/tsc");
  if (!existsSync(tscBin)) {
    fail("找不到 node_modules/typescript/bin/tsc，无法运行真实 TS 消费探针");
    return;
  }

  // 1) 全入口严格消费探针（仅提供必需依赖，不提供 optional peers 与 devDependencies）
  const fullProbeRoot = mkdtempSync(join(tmpdir(), "yaniv-dts-full-probe-"));
  try {
    const nmDir = join(fullProbeRoot, "node_modules");
    stagePublishedPackageInto(nmDir);

    for (const dep of ["vue", "@vue", "csstype", "@tiptap", "reka-ui"]) {
      const srcDep = resolve(root, "node_modules", dep);
      if (existsSync(srcDep)) {
        symlinkSync(srcDep, join(nmDir, dep), "dir");
      }
    }

    writeFileSync(
      join(fullProbeRoot, "package.json"),
      JSON.stringify({ name: "yaniv-dts-full-probe", private: true, type: "module" }, null, 2),
    );

    writeFileSync(
      join(fullProbeRoot, "consumer.mts"),
      [
        'import { YanivEditor, resolveEditorProfile, type EditorRuntimeProfile } from "@yanivjs/yaniv-editor";',
        'import { YanivInlineEditor, DEFAULT_INLINE_TOOLBAR, type InlineToolbarConfig } from "@yanivjs/yaniv-editor/inline";',
        'import { createAiClient, AI_PROVIDERS } from "@yanivjs/yaniv-editor/ai";',
        'import { sanitizeYanivHtml, normalizeSafeUrlForSink, type UrlSink } from "@yanivjs/yaniv-editor/content";',
        'import { parseMarkdownToDoc, serializeDocToMarkdown, classifyClipboardForMarkdown, type ParseMarkdownResult } from "@yanivjs/yaniv-editor/markdown";',
        "",
        'const profile: EditorRuntimeProfile = resolveEditorProfile({ preset: "basic" });',
        "const toolbar: InlineToolbarConfig = { ...DEFAULT_INLINE_TOOLBAR };",
        'const sink: UrlSink = "a:href";',
        'const safe = normalizeSafeUrlForSink("https://example.com", sink);',
        'const html: string = sanitizeYanivHtml("<p>probe</p>");',
        'const mdParsed: ParseMarkdownResult = parseMarkdownToDoc("# Hello");',
        "const mdOut = serializeDocToMarkdown(mdParsed.doc);",
        'const route = classifyClipboardForMarkdown({ plainText: "# Hello\\n\\n- item" });',
        "void [YanivEditor, YanivInlineEditor, createAiClient, AI_PROVIDERS, profile, toolbar, safe, html, mdOut, route];",
        "",
      ].join("\n"),
    );

    writeFileSync(
      join(fullProbeRoot, "consumer.cts"),
      [
        'import mainPkg = require("@yanivjs/yaniv-editor");',
        'import inlinePkg = require("@yanivjs/yaniv-editor/inline");',
        'import aiPkg = require("@yanivjs/yaniv-editor/ai");',
        'import contentPkg = require("@yanivjs/yaniv-editor/content");',
        'import mdPkg = require("@yanivjs/yaniv-editor/markdown");',
        "",
        'const profile = mainPkg.resolveEditorProfile({ preset: "basic" });',
        "const toolbar = inlinePkg.DEFAULT_INLINE_TOOLBAR;",
        "const providers = aiPkg.AI_PROVIDERS;",
        'const clean: string = contentPkg.sanitizeYanivHtml("<p>cjs</p>");',
        'const mdRes = mdPkg.parseMarkdownToDoc("# CJS");',
        "void [profile, toolbar, providers, clean, mdRes];",
        "",
      ].join("\n"),
    );

    runTscMatrix(tscBin, fullProbeRoot, "全入口");
  } finally {
    rmSync(fullProbeRoot, { recursive: true, force: true });
  }

  // 2) 零编辑器内核纯 `/content` 隔离消费探针（node_modules 内无任何 @tiptap / reka-ui）
  const contentOnlyRoot = mkdtempSync(join(tmpdir(), "yaniv-dts-content-only-"));
  try {
    const nmDir = join(contentOnlyRoot, "node_modules");
    stagePublishedPackageInto(nmDir);

    for (const dep of ["vue", "@vue", "csstype"]) {
      const srcDep = resolve(root, "node_modules", dep);
      if (existsSync(srcDep)) {
        symlinkSync(srcDep, join(nmDir, dep), "dir");
      }
    }

    writeFileSync(
      join(contentOnlyRoot, "package.json"),
      JSON.stringify({ name: "yaniv-dts-content-only", private: true, type: "module" }, null, 2),
    );

    writeFileSync(
      join(contentOnlyRoot, "consumer.mts"),
      [
        'import { YanivContentView, sanitizeYanivHtml, toPortableHtml, renderYanivContentSync, normalizeSafeUrlForSink, YANIV_SANITIZE_POLICY_VERSION, type UrlSink, type YanivContentViewProps, type ToPortableHtmlResult } from "@yanivjs/yaniv-editor/content";',
        'const sink: UrlSink = "img:src";',
        'const url = normalizeSafeUrlForSink("https://example.com/a.png", sink, { surface: "static" });',
        'const html: string = sanitizeYanivHtml("<p>zero-kernel</p>");',
        'const portable: ToPortableHtmlResult = toPortableHtml("<p>portable</p>", { target: "wechat-mp" });',
        'const viewProps: YanivContentViewProps = { content: html, appearance: "shadcn", colorMode: "auto" };',
        "const syncRes = renderYanivContentSync(html);",
        "void [YanivContentView, YANIV_SANITIZE_POLICY_VERSION, url, html, portable, viewProps, syncRes];",
        "",
      ].join("\n"),
    );

    writeFileSync(
      join(contentOnlyRoot, "consumer.cts"),
      [
        'import contentPkg = require("@yanivjs/yaniv-editor/content");',
        'const html: string = contentPkg.sanitizeYanivHtml("<p>zero-kernel-cjs</p>");',
        'const portable = contentPkg.toPortableHtml(html, { target: "web-portable" });',
        "void [contentPkg.YanivContentView, html, portable];",
        "",
      ].join("\n"),
    );

    runTscMatrix(tscBin, contentOnlyRoot, "纯 /content 零内核");
  } finally {
    rmSync(contentOnlyRoot, { recursive: true, force: true });
  }
}

async function main() {
  for (const target of collectTargets()) {
    const label = `${pkg.name}${target.subpath.slice(1)} [${target.condition}]`;
    const abs = resolve(root, target.file);

    if (!existsSync(abs)) {
      fail(`${label}: 产物缺失 ${target.file}`);
      continue;
    }

    if (target.types) {
      if (target.condition === "require" && !target.types.endsWith(".d.cts")) {
        fail(`${label}: "type":"module" 下 require 条件的类型必须是 .d.cts，实为 ${target.types}`);
      }
      assertDeclarationQuality(label, target.subpath, target.types);
    }

    if (target.kind === "asset") {
      if (readFileSync(abs, "utf8").trim().length === 0) {
        fail(`${label}: 样式产物为空 ${target.file}`);
      } else {
        pass(`${label}: ${target.file}`);
      }
      continue;
    }

    if (target.condition === "require" && !target.file.endsWith(".cjs")) {
      fail(`${label}: "type":"module" 下 CJS 产物必须用 .cjs 后缀，实为 ${target.file}`);
      continue;
    }

    try {
      const mod =
        target.condition === "require" ? require(abs) : await import(pathToFileURL(abs).href);
      const keys = Object.keys(mod).filter((key) => key !== "default" && key !== "__esModule");
      if (keys.length === 0) {
        fail(`${label}: 加载成功但没有任何具名导出`);
      } else {
        pass(`${label}: ${target.file} (${keys.length} 个导出)`);
      }
    } catch (error) {
      fail(`${label}: 加载失败 — ${error.name}: ${String(error.message).split("\n")[0]}`);
    }
  }

  for (const [field, value] of [
    ["main", pkg.main],
    ["module", pkg.module],
    ["types", pkg.types],
  ]) {
    if (!value) continue;
    existsSync(resolve(root, value))
      ? pass(`${field}: ${value}`)
      : fail(`${field} 指向不存在的文件 ${value}`);
  }

  const forbiddenInstallScripts = ["preinstall", "install", "postinstall", "prepare"].filter(
    (name) => typeof pkg.scripts?.[name] === "string" && pkg.scripts[name].trim().length > 0,
  );
  if (forbiddenInstallScripts.length > 0) {
    fail(
      `package.json#scripts 含随包安装的生命周期钩子 [${forbiddenInstallScripts.join(", ")}]，会导致 pnpm@10+ 消费端触发 Ignored build scripts 警告`,
    );
  } else {
    pass("package.json#scripts 零随包安装生命周期钩子（pnpm@10+ 零 Ignored build scripts 警告）");
  }

  await verifyContentIsomorphicZeroKernel();
  await verifyMarkdownIsomorphic();
  verifyStaticStartupClosureAndCodeSplit();
  verifyInlineCssZeroFullLeak();
  verifyRealTypeScriptConsumers();
  verifyGzipBudgets();

  if (failures.length) {
    console.error(`\n产物自检未通过：${failures.length} 项`);
    process.exit(1);
  }
  console.log("\n产物自检通过：所有入口均可真实加载并通过严格隔离 TS、体积预算与同构零内核探针");
}

/**
 * 阻断 Full 专属能力/组件样式经 Rollup 动态图泄漏进轻量 `dist/inline.css`。
 * 作为 `vite.config.ts` 手写 `INLINE_EXCLUDED_MODULE_PATTERNS` 的产物级硬护栏。
 */
function verifyInlineCssZeroFullLeak() {
  const inlineCssAbs = resolve(root, "dist/inline.css");
  if (!existsSync(inlineCssAbs)) {
    fail("dist/inline.css 缺失，无法校验跨入口样式隔离");
    return;
  }
  const css = readFileSync(inlineCssAbs, "utf8");
  const FORBIDDEN_FULL_SELECTORS = [
    ".math-node-wrapper",
    ".math-editor-",
    ".ai-highlight",
    ".ai-suggestion-panel",
    ".ai-settings-",
    ".outline-panel",
    ".outline-rail__handle",
    ".drag-handle-btn",
    ".drag-handle-menu__item",
    ".block-picker-menu",
    ".table-insert-panel",
    ".table-menu-btn",
    ".video-menu-content",
    ".gallery-grid",
    ".template-card",
    ".find-replace-dialog",
    ".ye-checkbox-root",
    ".callout-block__body",
    ".callout-picker",
    ".toggle-block__summary",
    ".column-layout__col",
    ".embed-node",
    ".toolbar-overflow-",
  ];
  const leaked = FORBIDDEN_FULL_SELECTORS.filter((selector) => css.includes(selector));
  if (leaked.length > 0) {
    fail(`dist/inline.css 检测到 Full 专属样式泄漏: ${leaked.join(", ")}`);
  } else {
    pass(
      `dist/inline.css 零 Full 专属样式泄漏 (${FORBIDDEN_FULL_SELECTORS.length} 项阻断特征全部清零)`,
    );
  }
}

function verifyGzipBudgets() {
  const distDir = join(root, "dist");
  const kernelChunks = readdirSync(distDir).filter(
    (name) => name.startsWith("useEditorKernel") && name.endsWith(".js"),
  );
  if (kernelChunks.length === 0) {
    fail("找不到 dist/useEditorKernel*.js 共享内核主 chunk");
    return;
  }

  // 1) 关键单 chunk 与全部 3 个公开 CSS 入口预算（gzip）
  const singleFileBudgets = [
    { rel: `dist/${kernelChunks[0]}`, limit: 35000, label: "共享内核主 chunk (ESM)" },
    { rel: "dist/inline.esm.js", limit: 5500, label: "inline 壳层入口 (ESM)" },
    { rel: "dist/style.css", limit: 19600, label: "style.css" },
    { rel: "dist/inline.css", limit: 10500, label: "inline.css" },
    { rel: "dist/content.css", limit: 8500, label: "content.css" },
  ];

  for (const { rel, limit, label } of singleFileBudgets) {
    const abs = resolve(root, rel);
    if (!existsSync(abs)) {
      fail(`gzip 预算检查缺失文件: ${rel}`);
      continue;
    }
    const size = gzipSync(readFileSync(abs)).byteLength;
    if (size > limit) {
      fail(`${label} (${rel}) gzip ${size}B 超出 CI 预算 ${limit}B`);
    } else {
      pass(`体积预算 [gzip]: ${label} = ${size}B <= ${limit}B`);
    }
  }

  // 2) 全部 5 个公开 JS 入口的完整静态启动闭包累计 gzip 预算
  //    （按顶层静态 import 闭包累加，杜绝 Rollup 共享 chunk 拆分掏空单文件预算或跨 chunk 挪移误报）
  const closureBudgets = [
    { rel: "dist/index.esm.js", limit: 76000, label: "Full 主入口完整静态闭包" },
    { rel: "dist/inline.esm.js", limit: 62000, label: "/inline 完整静态闭包" },
    { rel: "dist/content.esm.js", limit: 98000, label: "/content 完整静态闭包" },
    { rel: "dist/ai.esm.js", limit: 70000, label: "/ai 完整静态闭包" },
    { rel: "dist/markdown.esm.js", limit: 27500, label: "/markdown 完整静态闭包" },
  ];

  for (const { rel, limit, label } of closureBudgets) {
    const entryAbs = resolve(root, rel);
    if (!existsSync(entryAbs)) {
      fail(`闭包 gzip 预算检查缺失入口: ${rel}`);
      continue;
    }
    const closure = collectStaticStartupChunkClosure(entryAbs);
    let totalGzip = 0;
    for (const chunkAbs of closure) {
      totalGzip += gzipSync(readFileSync(chunkAbs)).byteLength;
    }
    if (totalGzip > limit) {
      fail(`${label} (${closure.size} 文件) 合计 gzip ${totalGzip}B 超出 ${limit}B 预算`);
    } else {
      pass(`体积预算 [gzip]: ${label} (${closure.size} 文件) = ${totalGzip}B <= ${limit}B`);
    }
  }
}

await main();
