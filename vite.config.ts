import { copyFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { resolve } from "path";

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";

import type { OutputAsset, OutputBundle, OutputChunk } from "rollup";
import type { Plugin, UserConfig } from "vite";

/**
 * 单一库构建入口注册表（Single Source of Truth）。
 *
 * - `jsEntries`：4 个公开 JS 子路径（每个均产出 `.esm.js` + `.cjs` + `.d.ts` + `.d.cts`）
 * - `cssEntries`：3 个公开 CSS 子路径（按各自可达闭包独立汇总样式，避免跨入口串味；
 *   其中静态排版源定名为 `src/styles/prose-entry.css` → `dist/content.css`，避开内部 `src/styles/content.css`）
 */
export const LIB_ENTRIES = {
  js: [
    { name: "index", subpath: ".", src: "src/index.ts" },
    { name: "inline", subpath: "./inline", src: "src/inline.ts" },
    { name: "ai", subpath: "./ai", src: "src/ai.ts" },
    { name: "content", subpath: "./content", src: "src/content.ts" },
    { name: "markdown", subpath: "./markdown", src: "src/markdown.ts" },
  ],
  css: [
    {
      entryName: "style",
      subpath: "./style.css",
      src: "src/styles/index.css",
      output: "style.css",
      codeEntries: ["index", "ai"],
    },
    {
      entryName: "inline-style",
      subpath: "./inline.css",
      src: "src/styles/inline.css",
      output: "inline.css",
      codeEntries: ["inline"],
    },
    {
      entryName: "prose-style",
      subpath: "./content.css",
      src: "src/styles/prose-entry.css",
      output: "content.css",
      codeEntries: ["content"],
    },
  ],
} as const;

const JS_ENTRY_NAMES = new Set<string>(LIB_ENTRIES.js.map((entry) => entry.name));
const CSS_ONLY_ENTRY_NAMES = new Set<string>(LIB_ENTRIES.css.map((entry) => entry.entryName));

function getAssetSource(asset: OutputAsset): string {
  return typeof asset.source === "string"
    ? asset.source
    : Buffer.from(asset.source as Uint8Array).toString("utf-8");
}

/** KaTeX 字体样式由接入方 `import 'katex/dist/katex.min.css'` 提供，不打入包内 */
function isKatexCss(source: string): boolean {
  return source.includes("font-family:KaTeX");
}

function isCssOnlyEntryChunk(chunk: OutputChunk): boolean {
  if (!chunk.isEntry) return false;
  if (!CSS_ONLY_ENTRY_NAMES.has(chunk.name)) return false;
  return chunk.code.trim() === "";
}

type ChunkCssMeta = { viteMetadata?: { importedCss?: Set<string> } };

/**
 * Inline 入口不支持的 Full 专属能力/工具目录前缀（对应 `CAPABILITIES` 中 `hosts: ["full"]`）。
 *
 * 背景：inline 入口通过共享内核 `useEditorKernel` -> `CAPABILITIES` 注册表间接能沿 Rollup
 * `dynamicImports` 触达 Full 专属异步 chunk（如 `MathNodeView.vue`、`AiSettingsModal.vue`）。
 * 合并 `dist/inline.css` 时必须沿此清单拦截，避免把 Full 专属 SFC 样式泄漏进轻量 inline 样式包。
 */
const INLINE_EXCLUDED_MODULE_PATTERNS = [
  "/src/features/ai/",
  "/src/extensions/math/",
  "/src/extensions/table/",
  "/src/extensions/video",
  "/src/extensions/dragHandle/",
  "/src/extensions/slashCommand/",
  "/src/extensions/search-replace/",
  "/src/extensions/office-paste/",
  "/src/extensions/format-painter/",
  "/src/extensions/callout/",
  "/src/extensions/toggle/",
  "/src/extensions/column/",
  "/src/extensions/embed/",
  "/src/components/tools/outline/",
  "/src/components/tools/floating-menu/",
  "/src/components/tools/video-toolbar/",
  "/src/components/tools/table-toolbar/",
  "/src/components/editor/table/",
  "/src/components/editor/gallery/",
  "/src/components/editor/template/",
  "/src/components/editor/find-replace/",
  "/src/components/editor/color/",
];

function isExcludedFromInlineCss(chunk: OutputChunk): boolean {
  const matches = (id: string) =>
    INLINE_EXCLUDED_MODULE_PATTERNS.some((pattern) => id.includes(pattern));
  return Boolean(
    (chunk.facadeModuleId && matches(chunk.facadeModuleId)) || chunk.moduleIds.some(matches),
  );
}

/**
 * 按「入口可达性」把 CSS 资产分配给 style.css / inline.css。
 *
 * 背景：Vue SFC 的 `<style>` 会随所属 JS chunk 产出独立 CSS 资产。full 与 inline 两个入口
 * 共享无 UI 的 `useEditorKernel` chunk；inline 拥有独立的 `InlineEditorShell`，不应背上 full 专属的
 * document-layout / table / outline / drag-handle / math / ai / appearance 等整包样式。
 *
 * 旧实现把 style.css 全量拼进 inline.css（inline.css 139KB > style.css 114KB），
 * 与 inline 入口「评论 / 表单轻量场景」的定位冲突。这里改为沿 rollup import 图
 * 从各入口做传递闭包，只收该入口真正可达的 CSS。
 */
function consolidateLibCssPlugin(): Plugin {
  return {
    name: "yaniv-consolidate-lib-css",
    generateBundle(_, bundle: OutputBundle) {
      const chunks = Object.values(bundle).filter(
        (item): item is OutputChunk => item.type === "chunk",
      );
      const chunkByFileName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));

      /** 从入口 chunk 沿 import 图做传递闭包，收集途经 chunk 的 importedCss */
      const reachableCss = (entryName: string): string[] => {
        const entry = chunks.find((chunk) => chunk.isEntry && chunk.name === entryName);
        if (!entry) return [];

        const seen = new Set<string>();
        const queue = [entry.fileName];
        const css: string[] = [];

        while (queue.length) {
          const fileName = queue.shift()!;
          if (seen.has(fileName)) continue;
          seen.add(fileName);

          const chunk = chunkByFileName.get(fileName);
          if (!chunk) continue;

          // Inline 入口不含 Full 专属能力（math / ai / table / dragHandle 等）；排除 registry 动态引用带来的跨入口 CSS 泄漏
          if (entryName === "inline" && isExcludedFromInlineCss(chunk)) {
            continue;
          }

          const imported = (chunk as ChunkCssMeta).viteMetadata?.importedCss;
          if (imported) {
            for (const name of imported) if (!css.includes(name)) css.push(name);
          }
          queue.push(...chunk.imports, ...chunk.dynamicImports);
        }

        return css;
      };

      for (const group of LIB_ENTRIES.css) {
        // 纯 CSS 入口在前（variables.css 必须最先），再按可达顺序追加组件样式
        const ordered = [
          ...reachableCss(group.entryName),
          ...group.codeEntries.flatMap((entry) => reachableCss(entry)),
        ].filter((name, index, all) => all.indexOf(name) === index);

        const parts: string[] = [];
        for (const fileName of ordered) {
          const asset = bundle[fileName];
          if (!asset || asset.type !== "asset") continue;
          const source = getAssetSource(asset)
            .replace(/@charset\s+["']UTF-8["']\s*;/gi, "")
            .replace(/\/\*\$vite\$:\d+\*\//g, "")
            .trim();
          if (!source || isKatexCss(source)) continue;
          parts.push(source);
        }

        if (!parts.length) continue;

        bundle[group.output] = {
          type: "asset",
          fileName: group.output,
          names: [group.output],
          originalFileNames: [],
          needsCodeReference: false,
          source: parts.join("\n"),
        } as OutputAsset;
      }

      for (const [key, item] of Object.entries(bundle)) {
        if (item.type === "chunk") {
          if (isCssOnlyEntryChunk(item)) delete bundle[key];
          continue;
        }
        // 分片 CSS 已并入 style.css / inline.css；未被任一入口引用的孤立 CSS 同样丢弃
        if (item.fileName.endsWith(".css") && item.fileName.startsWith("assets/")) {
          delete bundle[key];
        }
      }
    },
  };
}

/** vite-plugin-dts may emit declarations for CSS-only entries; they are not public API. */
function removeCssEntryDeclarationsPlugin(): Plugin {
  return {
    name: "yaniv-remove-css-entry-declarations",
    closeBundle() {
      for (const cssEntry of LIB_ENTRIES.css) {
        const filePath = resolve(__dirname, "dist", `${cssEntry.entryName}.d.ts`);
        if (existsSync(filePath)) unlinkSync(filePath);
      }
    },
  };
}

/**
 * 把声明文件里的 `declare module "..."` 增强块**按文本排序**，让输出稳定。
 *
 * `vite-plugin-dts` 发射这些块时没有稳定排序：**同一个 commit、同一台机器连跑两次，
 * `{index,ai,inline}.d.ts` 里 17 个 `declare module "@tiptap/core"` 块的先后就会不同**
 * （2026-09-05 实测；也正因如此 0.3.0 的 tarball 有 6 个声明文件永远无法逐字节复现）。
 * 块之间只是 TS 的声明合并，顺序不影响语义，排序是安全的。
 *
 * ## 根因（2026-09-05 定位到具体一行，**是第三方包的 bug，不是本仓库的**）
 *
 * `unplugin-dts`（`vite-plugin-dts` 的依赖）`dist/shared/unplugin-dts.*.mjs`：
 *
 * ```js
 * await runParallel(cpus().length, Array.from(declarationFiles.entries()),
 *   async ([filePath, content]) => {
 *     …
 *     declareModules.push(...result.declareModules);   // ← 并发回调里往共享数组 push
 *   });
 * const declared = declareModules.join("\n");          // ← 原样拼进 bundle 后的 d.ts
 * ```
 *
 * push 的顺序 = 各文件**处理完成**的顺序，与输入顺序无关 ⟹ 每次构建都可能不同。
 * 修法很小：`runParallel` 本身 `return Promise.all(ret)`，**返回值是按输入顺序的**，
 * 所以让回调 `return result.declareModules`、再从返回值按序 flat 即可。
 *
 * ⚠ `vite-plugin-dts@5.1.0`（unplugin-dts 1.1.0，2026-09-05 时的 latest）**仍未修**，
 * 三次构建实测仍不同 ⟹ 上游大概率还没发现。
 * **issue 已写好待提交：`docs/upstream-issue-unplugin-dts.md`**（含最小复现、根因定位到
 * 具体两行、以及可直接采用的 diff）。上游一旦合入并发版，**把本插件整个删掉**，
 * 别让绕行代码在这里长住。
 *
 * ⚠ 为什么不用 `pnpm patch` 直接改依赖：**这不是致命问题**——声明合并与顺序无关，
 * 不影响任何运行时行为，只影响「两次构建能否逐字节一致」。为它把依赖版本钉死、
 * 每次升级都要重做补丁，代价大于收益。等上游修了，**把这个插件整个删掉**即可。
 *
 * ⚠ 必须排在 `emitCjsTypeDeclarationsPlugin()` **之前**——`.d.cts` 是从 `.d.ts` 复制的，
 * 先复制再排序会让两者不一致。
 */
const AI_DECLARE_MODULE_MARKER_RE =
  /\b(?:aiSession|continueWriting|customAi|polish|summarize|translation)\s*:/;
const MARKDOWN_DECLARE_MODULE_MARKER_RE = /\bmarkdownPaste\s*:/;

function sortAmbientModuleBlocksPlugin(): Plugin {
  return {
    name: "yaniv-sort-ambient-module-blocks",
    closeBundle() {
      for (const { name: entry } of LIB_ENTRIES.js) {
        const filePath = resolve(__dirname, "dist", `${entry}.d.ts`);
        if (!existsSync(filePath)) continue;

        const source = readFileSync(filePath, "utf-8");
        // 顶层块：从行首的 `declare module "..." {` 到行首的 `}`
        const blockRe = /^declare module "[^"]+" \{\n[\s\S]*?^\}\n?/gm;

        // `content` 是零编辑器内核入口：不论块是否连续，无条件剥离一切顶层 `declare module` 增强块
        if (entry === "content") {
          const stripped = `${source.replace(blockRe, "").trimEnd()}\n`;
          if (stripped !== source) {
            writeFileSync(filePath, stripped, "utf-8");
          }
          continue;
        }

        const blocks: string[] = [];
        const spans: Array<[number, number]> = [];
        for (let m = blockRe.exec(source); m; m = blockRe.exec(source)) {
          blocks.push(m[0].endsWith("\n") ? m[0] : `${m[0]}\n`);
          spans.push([m.index, m.index + m[0].length]);
        }
        if (blocks.length === 0) continue;

        for (let i = 1; i < spans.length; i++) {
          const gap = source.slice(spans[i - 1][1], spans[i][0]);
          if (gap.trim() !== "") {
            throw new Error(
              `[sortAmbientModuleBlocksPlugin] ${entry}.d.ts contains non-contiguous declare module blocks; refusing silent skip.`,
            );
          }
        }

        const start = spans[0][0];
        const end = spans[spans.length - 1][1];

        const keptBlocks = blocks.filter((block) => {
          const isAiBlock = AI_DECLARE_MODULE_MARKER_RE.test(block);
          if (entry === "ai") return isAiBlock;
          if (entry === "markdown") return MARKDOWN_DECLARE_MODULE_MARKER_RE.test(block);
          return !isAiBlock;
        });

        const sorted = [...keptBlocks].sort();
        const rebuilt = sorted.join("\n");
        const prefix =
          keptBlocks.length === 0
            ? `${source.slice(0, start).trimEnd()}\n`
            : source.slice(0, start);
        const nextSource = prefix + rebuilt + source.slice(end);

        if (nextSource !== source) {
          writeFileSync(filePath, nextSource, "utf-8");
        }
      }
    },
  };
}

/**
 * 为 CJS 产物补一份 `.d.cts` 声明。
 *
 * 本包是 `"type": "module"`，在 `node16` / `nodenext` 解析下，`.d.ts` 一律被当成 **ESM 类型**。
 * `exports.require` 若指回 `.d.ts`，CJS 侧接入方会拿到 “这些 import 会编译成 require”
 * 一类的报错（`arethetypeswrong` 的 Masquerading as ESM）。声明文件已由 `bundleTypes`
 * 打成自包含的单文件（无任何相对 import），因此直接复制即可，无需重写路径。
 */
function emitCjsTypeDeclarationsPlugin(): Plugin {
  return {
    name: "yaniv-emit-cjs-type-declarations",
    closeBundle() {
      for (const { name: entry } of LIB_ENTRIES.js) {
        const source = resolve(__dirname, "dist", `${entry}.d.ts`);
        if (existsSync(source)) copyFileSync(source, resolve(__dirname, "dist", `${entry}.d.cts`));
      }
    },
  };
}

const libConfig: UserConfig = {
  plugins: [
    vue(),
    dts({
      insertTypesEntry: true,
      outDir: "dist",
      // vite-plugin-dts 5（改由 unplugin-dts 驱动）把 rollupTypes 更名为 bundleTypes；
      // 旧名会被静默忽略，导致 d.ts 退化成 `export * from './src/index.js'` 的空壳。
      bundleTypes: true, // Bundle all .d.ts into one file
      strictOutput: false,
    }),
    consolidateLibCssPlugin(),
    removeCssEntryDeclarationsPlugin(),
    sortAmbientModuleBlocksPlugin(),
    emitCjsTypeDeclarationsPlugin(),
  ],
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
      ...Object.fromEntries(
        LIB_ENTRIES.css.map((entry) => [
          `@yanivjs/yaniv-editor/${entry.subpath.slice(2)}`,
          resolve(__dirname, entry.src),
        ]),
      ),
      ...Object.fromEntries(
        LIB_ENTRIES.js
          .filter((entry) => entry.subpath !== ".")
          .map((entry) => [
            `@yanivjs/yaniv-editor/${entry.subpath.slice(2)}`,
            resolve(__dirname, entry.src),
          ]),
      ),
      "@yanivjs/yaniv-editor": resolve(__dirname, "src/index.ts"),
    },
  },
  optimizeDeps: {
    // 一次性扫描全部懒加载示例页与异步门控扩展依赖，彻底根除并发 E2E 中途 504 Outdated Optimize Dep 抖动
    entries: ["index.html", "examples/**/*.vue", "src/**/!(*.test).{ts,vue}"],
    include: ["@tiptap/pm/history", "parse5", "katex", "lowlight"],
  },
  server: {
    port: 9527,
  },
  build: {
    // Modern browsers that support CSS nesting
    target: ["es2022", "chrome105", "safari16", "firefox110", "edge105"],
    lib: {
      entry: {
        ...Object.fromEntries(
          LIB_ENTRIES.js.map((entry) => [entry.name, resolve(__dirname, entry.src)]),
        ),
        ...Object.fromEntries(
          LIB_ENTRIES.css.map((entry) => [entry.entryName, resolve(__dirname, entry.src)]),
        ),
      },
      name: "YanivEditor",
      formats: ["es", "cjs"],
      /**
       * CJS 产物必须用 `.cjs` 后缀。本包是 `"type": "module"`，Node 会把 `dist/*.js`
       * 一律当作 ESM 解析——里面的 `exports` / `require` 在 ESM 作用域下不存在，
       * `require("@yanivjs/yaniv-editor")` 会直接抛
       * `ReferenceError: exports is not defined in ES module scope`。
       * （Rollup 对共享 chunk 本来就自动用了 `.cjs`，只有入口被这里覆盖成了 `.js`。）
       */
      fileName: (format, entryName) => {
        if (JS_ENTRY_NAMES.has(entryName)) {
          return format === "es" ? `${entryName}.esm.js` : `${entryName}.cjs`;
        }
        return `${entryName}.js`;
      },
    },
    /**
     * 压缩策略（以 Vite 6 实际行为为准，不要再加 `NODE_ENV` 条件分支）：
     *
     * - **CJS 产物**：由 terser 压缩。
     * - **ESM 产物**：Vite 的 `vite:terser` 插件对 `build.lib && format === "es"` 直接
     *   `return null`，**不做压缩**。这是有意设计——保留换行与 `/*#__PURE__*\/` 标注，
     *   让接入方的打包器能正确 tree-shake 并自行压缩。Vue / React / Tiptap /
     *   Ant Design Vue 等库同样以未压缩 ESM 发布，属于面向打包器的标准做法。
     *
     * 旧配置把压缩挂在 `NODE_ENV === "production"` 上，而 `prepublishOnly` 只跑
     * `pnpm build`（不带 NODE_ENV），导致连 CJS 也从未被压缩过。
     */
    minify: "terser",
    sourcemap: true,
    terserOptions: {
      compress: {
        // 保留 console.warn / console.error：库的运行时诊断信息对接入方排障有价值，
        // 旧配置的 `drop_console: true` 会把 session 重建失败等关键告警一并抹掉
        pure_funcs: ["console.log", "console.debug", "console.info"],
        drop_debugger: true,
      },
      format: {
        comments: false,
      },
      /**
       * 不做属性名 mangle。Vue（`_ctx` / `__vccOpts` / `__name`）、Tiptap 扩展 options
       * 与 ProseMirror 插件状态都依赖下划线前缀属性跨包访问，重命名会在运行时断链。
       */
      mangle: true,
    },
    rollupOptions: {
      external: [
        "vue",
        "@tiptap/vue-3",
        "@tiptap/core",
        "@tiptap/pm",
        "@tiptap/starter-kit",
        /^@tiptap\/.*/,
        "linkifyjs",
        "docx",
        "file-saver",
        "katex",
        "mammoth",
        "lowlight",
        /^highlight\.js(?:\/.*)?$/,
        "reka-ui",
        /^reka-ui\/.*/,
        /^prosemirror-.*/,
      ],
      output: {
        /**
         * CJS 产物的默认导入互操作方式。
         *
         * Rollup 默认是 `"default"`——即假定 external 是纯 CJS、`module.exports` 本身就是
         * 默认导出，于是 `import X from "pkg"` 直接编译成 `const X = require("pkg")`。
         * 但 `@tiptap/*` 等依赖的 CJS 产物都带 `__esModule: true`，
         * 默认导出挂在 `.default` 上，于是 `X.configure(...)` 在 require 侧直接抛
         * `TypeError: X.configure is not a function`（ESM 侧完全正常，因此一直没被发现）。
         *
         * `"auto"` 即 Babel / TypeScript 的 `__esModule` 探测语义：带标记取 `.default`，
         * 不带则取 `module.exports`。本仓库全部 external 均符合该约定
         * （见 scripts/check-dist-entries.mjs 的加载自检）。
         */
        interop: "auto",
        globals: {
          vue: "Vue",
        },
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith(".css")) return "assets/[name]-[hash][extname]";
          return assetInfo.name || "asset";
        },
      },
    },
    cssCodeSplit: true,
  },
};

/**
 * ⚠⚠ **库构建绝不能把开发机的 `.env` 编译进产物。**
 *
 * `src/features/ai/envConfig.ts` 与 `client.ts` 读 `import.meta.env.VITE_AI_*`，
 * 而 vite 会在**构建期**把它们静态替换掉——值就此冻结在发布那一刻。后果实测过：
 * 已发布的 `0.3.0` 是在存在 `.env`（`VITE_AI_DEMO_MODE=true`）的机器上打的，
 * `isAiDemoMode()` 被常量折叠成 `true`，**所有接入方拿到的都是恒开的模拟 AI 流，
 * 运行时关不掉**；同时那个 tarball 也无法只从 git 复现（少了这个被 gitignore 的文件，
 * 237 个产物文件里 124 个对不上）。
 *
 * 所以 `command === "build"` 时把 `envPrefix` 换成一个永不匹配的前缀：
 * 任何 `VITE_*` 都不再被内联，`import.meta.env` 只剩 vite 内置的那几项。
 * **`serve`（`pnpm dev`）不受影响**，本地调试照旧能用 `.env` 打开 demo 模式。
 *
 * ⚠ 由此，配置分级里第 4 级「构建期 `VITE_AI_*`」对**已发布的 npm 包不再生效**
 * ——它本来也不生效（冻结的是发布者的值，不是接入方的），只是现在变成确定的不生效。
 * 接入方要用构建期变量，只能从源码接入（走他们自己的 vite 构建）。
 */
const NEVER_MATCHING_ENV_PREFIX = "YANIV_LIB_NO_ENV_INLINE_";

export default defineConfig(({ command }) =>
  command === "build" ? { ...libConfig, envPrefix: NEVER_MATCHING_ENV_PREFIX } : libConfig,
);
