import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { ref } from "vue";

import { buildExtensions } from "@/capabilities/buildExtensions";
import { CAPABILITIES } from "@/capabilities/registry";
import {
  isCapabilitySupportedOnHost,
  resolveEnabledCapabilities,
} from "@/capabilities/resolveEnabledCapabilities";
import { resolveShowInlineToolbar } from "@/capabilities/resolveShowInlineToolbar";
import type { BuildExtensionsCtx, CapabilityDefinition } from "@/capabilities/types";
import { maskSourceComments } from "@/content/contentEntryZeroEditorKernel.test";
import { resolveChromePolicy } from "@/core/runtime/resolveChromePolicy";
import { resolveEditorProfile } from "@/core/runtime/resolveEditorProfile";
import { resolveInlineGates } from "@/core/runtime/resolveInlineGates";
import type { EditorShellHost, InlineChromePolicy } from "@/core/runtime/types";
import { zhCN } from "@/locales/zh-CN";

const ROOT = process.cwd();
const SRC_ROOT = resolve(ROOT, "src");
const VALID_HOSTS = new Set<EditorShellHost>(["full", "inline"]);

function extractScriptBlocks(filePath: string, rawText: string): string {
  if (!filePath.endsWith(".vue")) return rawText;
  const blocks: string[] = [];
  for (const m of rawText.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    blocks.push(m[1]);
  }
  return blocks.join("\n");
}

/**
 * 提取文件中的**运行时值级静态导入/重导出**（自动排除编译期 100% 擦除的 `import type` / `export type`
 * 以及所有成员均带 `type ` 修饰符的纯类型导入，如 `import { type Foo } from "..."`）。
 */
export function extractRuntimeStaticSpecifiers(filePath: string, rawText: string): string[] {
  const masked = maskSourceComments(extractScriptBlocks(filePath, rawText));
  const specs: string[] = [];

  const stmtRe = /\b(import|export)\b([^;]*?)\bfrom\s*["'`]([^"'`]+)["'`]/g;
  for (const m of masked.matchAll(stmtRe)) {
    const clause = m[2].trim();
    const spec = m[3];
    // `import type ...` 或 `export type ...`
    if (/^type\b/.test(clause)) continue;
    // `import { type A, type B } from "..."` 或 `export { type A } from "..."`
    const braceMatch = /^\{([\s\S]*)\}$/.exec(clause);
    if (braceMatch) {
      const items = braceMatch[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0 && items.every((item) => /^type\s+/.test(item))) {
        continue;
      }
    }
    specs.push(spec);
  }

  const sideEffectRe = /\bimport\s*["'`]([^"'`]+)["'`]/g;
  for (const m of masked.matchAll(sideEffectRe)) {
    specs.push(m[1]);
  }

  return specs;
}

function resolveInternalModulePath(fromFileAbs: string, specifier: string): string | null {
  let baseAbs: string | null = null;
  if (specifier.startsWith("@/")) {
    baseAbs = resolve(SRC_ROOT, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    baseAbs = resolve(dirname(fromFileAbs), specifier);
  } else {
    return null;
  }

  for (const candidate of [
    baseAbs,
    `${baseAbs}.ts`,
    `${baseAbs}.vue`,
    resolve(baseAbs, "index.ts"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/**
 * 从给定入口递归收集全部运行时静态导入可达的源码模块集合（穿透多层 barrel 与 `.vue` SFC）。
 */
export function collectRuntimeStaticClosure(
  entryAbs: string,
  readSource: (absPath: string) => string = (p) => readFileSync(p, "utf8"),
): Set<string> {
  const visited = new Set<string>();
  const walk = (fileAbs: string) => {
    if (visited.has(fileAbs)) return;
    visited.add(fileAbs);
    const raw = readSource(fileAbs);
    for (const spec of extractRuntimeStaticSpecifiers(fileAbs, raw)) {
      const target = resolveInternalModulePath(fileAbs, spec);
      if (target) {
        walk(target);
      }
    }
  };
  walk(entryAbs);
  return visited;
}

/** 检测给定的 Capability 清单是否存在宿主声明缺失、重复 ID 或 ui-only 违规 */
export function auditCapabilityHostMatrix(
  capabilities: ReadonlyArray<CapabilityDefinition>,
): string[] {
  const errors: string[] = [];
  const seenIds = new Set<string>();

  for (const cap of capabilities) {
    if (!cap.id.trim()) {
      errors.push("存在空 capability.id");
    } else if (seenIds.has(cap.id)) {
      errors.push(`重复的 capability.id: "${cap.id}"`);
    } else {
      seenIds.add(cap.id);
    }

    if (!Array.isArray(cap.hosts) || cap.hosts.length === 0) {
      errors.push(`${cap.id}: 必须显式声明非空 hosts`);
    } else {
      for (const h of cap.hosts) {
        if (!VALID_HOSTS.has(h)) {
          errors.push(`${cap.id}: 非法 host "${String(h)}"`);
        }
      }
    }

    if (cap.inlineAlways && !cap.hosts.includes("inline")) {
      errors.push(`${cap.id}: 声明了 inlineAlways 却未包含 "inline" host`);
    }
    if (cap.inlineToolbarSlugs?.length && !cap.hosts.includes("inline")) {
      errors.push(`${cap.id}: 声明了 inlineToolbarSlugs 却未包含 "inline" host`);
    }
    if (cap.fullToolbarSlugs?.length && !cap.hosts.includes("full")) {
      errors.push(`${cap.id}: 声明了 fullToolbarSlugs 却未包含 "full" host`);
    }
  }

  return errors;
}

function makeDummyCtx(gates: BuildExtensionsCtx["gates"]): BuildExtensionsCtx {
  return {
    locale: zhCN,
    gates,
    isEditable: ref(true),
    blockMenuHost: {
      registerInstance: () => {},
      activate: () => {},
      openInsert: () => {},
      hide: () => {},
      updateQuery: () => {},
    },
    upload: { image: () => undefined, video: () => undefined },
    galleryImages: () => [],
    mentionItems: () => undefined,
    officePaste: { onPasteFromOfficeWithImages: () => undefined },
    outline: { scrollParent: () => null, bindScrollParent: () => {} },
    aiConfig: () => undefined,
  };
}

describe("capabilityHostMatrix 静态架构护栏（闭环 H8 & M2）", () => {
  it("CAPABILITIES 全量条目显式声明合法 hosts 且无重复 ID", () => {
    expect(auditCapabilityHostMatrix(CAPABILITIES)).toEqual([]);
  });

  it("护栏自检：能精准捕获缺失 hosts、重复 ID 与宿主/工具栏不匹配违规", () => {
    const broken: CapabilityDefinition[] = [
      {
        id: "dup",
        hosts: [],
        tier: "core",
        order: 1,
        extensions: () => [],
      },
      {
        id: "dup",
        hosts: ["full"],
        tier: "content",
        order: 2,
        inlineToolbarSlugs: ["emoji"],
        extensions: () => [],
      },
    ];
    const report = auditCapabilityHostMatrix(broken);
    expect(report).toContain("dup: 必须显式声明非空 hosts");
    expect(report).toContain('重复的 capability.id: "dup"');
    expect(report).toContain('dup: 声明了 inlineToolbarSlugs 却未包含 "inline" host');
  });

  it("Full notion 与 Inline 共享同一 image / mention 能力，且 Inline 绝不带入其余重型 Notion 块", async () => {
    const imageCap = CAPABILITIES.find((c) => c.id === "image")!;
    const mentionCap = CAPABILITIES.find((c) => c.id === "mention")!;
    expect(isCapabilitySupportedOnHost(imageCap, "full")).toBe(true);
    expect(isCapabilitySupportedOnHost(imageCap, "inline")).toBe(true);
    expect(isCapabilitySupportedOnHost(mentionCap, "full")).toBe(true);
    expect(isCapabilitySupportedOnHost(mentionCap, "inline")).toBe(true);

    // 1. Full notion preset 下 mention 严格只注册 1 次（无重复注册）
    const notionProfile = resolveEditorProfile({ preset: "notion" });
    const fullExts = await buildExtensions("full", makeDummyCtx(notionProfile.gates));
    expect(fullExts.filter((e) => e.name === "mention")).toHaveLength(1);
    expect(fullExts.filter((e) => e.name === "image")).toHaveLength(1);

    // 2. Inline 开启 emoji + mention + image 时：注册 image、pasteImage、mention，零空 emoji 扩展，且零重型 Notion 块泄漏
    const inlineGates = resolveInlineGates(
      { emoji: true, mention: true, image: true },
      CAPABILITIES,
    );
    const inlineEnabledCaps = resolveEnabledCapabilities("inline", inlineGates, CAPABILITIES);
    expect(inlineEnabledCaps.map((c) => c.id)).not.toContain("inline-emoji");

    const inlineExts = await buildExtensions("inline", makeDummyCtx(inlineGates));
    const inlineNames = inlineExts.map((e) => e.name);
    expect(inlineNames).toContain("image");
    expect(inlineNames).toContain("pasteImage");
    expect(inlineNames).toContain("mention");
    for (const forbiddenInInline of [
      "toggleBlock",
      "callout",
      "columnLayout",
      "embed",
      "notionMarkdownInput",
      "slashCommand",
      "dragHandle",
    ]) {
      expect(inlineNames).not.toContain(forbiddenInInline);
    }

    // 3. 仅开启 ui-only 的 `{ emoji: true }` 时 Inline 工具栏仍正常显示
    expect(resolveShowInlineToolbar({ emoji: true }, CAPABILITIES)).toBe(true);
  });

  it("InlineChromePolicy 显式管辖五项显隐，并在 preview 模式下全部收敛为 false", () => {
    const toolbar = { emoji: true, link: true, image: true, mention: true };
    const gates = resolveInlineGates(toolbar, CAPABILITIES);
    const dummyLayout = {
      header: false,
      footer: false,
      floatingMenu: false,
      linkBubble: false,
      tableTools: false,
      shortcutHints: false,
      outlineAnchor: "top-left" as const,
      zoomPlacement: "bottom" as const,
      tableToolsShowMode: 2 as const,
    };

    const editPolicy = resolveChromePolicy({
      profile: { mode: "edit", preset: "basic", features: {} as never, gates },
      layout: dummyLayout,
      gates,
      uiFlags: {
        linkBubble: true,
        tableTools: false,
        image: true,
        video: false,
        floatingMenu: false,
      },
      host: "inline",
      showInlineToolbar: true,
      showInlineCharacterCount: true,
    }) as InlineChromePolicy;

    expect(editPolicy).toEqual({
      host: "inline",
      showEditChrome: true,
      showInlineToolbar: true,
      showLinkBubble: true,
      showImageToolbar: true,
      showMentionMenu: true,
      showCharacterCount: true,
    });

    const previewPolicy = resolveChromePolicy({
      profile: { mode: "preview", preset: "basic", features: {} as never, gates },
      layout: dummyLayout,
      gates,
      uiFlags: {
        linkBubble: true,
        tableTools: false,
        image: true,
        video: false,
        floatingMenu: false,
      },
      host: "inline",
      showInlineToolbar: true,
      showInlineCharacterCount: true,
    }) as InlineChromePolicy;

    expect(previewPolicy).toEqual({
      host: "inline",
      showEditChrome: false,
      showInlineToolbar: false,
      showLinkBubble: false,
      showImageToolbar: false,
      showMentionMenu: false,
      showCharacterCount: false,
    });
  });

  it("M2 递归静态可达图护栏：从 src/inline.ts 递归遍历全量静态导入闭包，严禁触达按需评论积木与 Full 重型扩展", () => {
    const inlineEntryAbs = resolve(SRC_ROOT, "inline.ts");
    const closure = collectRuntimeStaticClosure(inlineEntryAbs);
    const relPaths = [...closure].map((p) => relative(ROOT, p).replace(/\\/g, "/"));

    // 确保闭包遍历器真实穿透了多层模块（绝非空跑）
    expect(relPaths).toContain("src/inline.ts");
    expect(relPaths).toContain("src/core/YanivInlineEditor.vue");
    expect(relPaths).toContain("src/core/shell/EditorShell.vue");
    expect(relPaths).toContain("src/capabilities/registry.ts");

    const forbiddenInMinimalInlineStaticGraph = [
      "src/components/editor/emoji/",
      "src/components/editor/image/",
      "src/components/editor/mention/",
      "src/components/tools/image-toolbar/",
      "src/components/tools/mention-suggestion/",
      "src/components/tools/link-bubble/",
      "src/extensions/pasteImage.ts",
      "src/extensions/resizableImage.ts",
      "src/extensions/mention/",
      "src/extensions/codeBlockLowlight.ts",
      "src/extensions/table/",
      "src/extensions/math/",
      "src/extensions/toggle/",
      "src/extensions/callout/",
      "src/extensions/column/",
      "src/extensions/embed/",
      "src/features/ai/",
      "src/utils/imageUploadWorkflow.ts",
    ];

    const leaked = relPaths.filter((rel) =>
      forbiddenInMinimalInlineStaticGraph.some((forbidden) =>
        forbidden.endsWith("/") ? rel.startsWith(forbidden) : rel === forbidden,
      ),
    );
    expect(
      leaked,
      `最小 <YanivInlineEditor /> 静态导入闭包泄漏了按需或 Full 专属模块: ${leaked.join(", ")}`,
    ).toEqual([]);
  });

  it("护栏自检：多层间接 barrel 静态导入按需模块时会被递归闭包扫描器立即捕获，而纯 type 或动态 import 放行", () => {
    const inlineEntryAbs = resolve(SRC_ROOT, "inline.ts");
    const registryAbs = resolve(SRC_ROOT, "capabilities/registry.ts");

    // 反例：在三层以深的 registry.ts 偷偷加一行静态导入 PasteImage
    const mutatedClosure = collectRuntimeStaticClosure(inlineEntryAbs, (absPath) => {
      const real = readFileSync(absPath, "utf8");
      if (absPath === registryAbs) {
        return `import { PasteImage } from "@/extensions/pasteImage";\n${real}`;
      }
      return real;
    });
    const mutatedRels = [...mutatedClosure].map((p) => relative(ROOT, p).replace(/\\/g, "/"));
    expect(mutatedRels).toContain("src/extensions/pasteImage.ts");
    expect(mutatedRels).toContain("src/utils/imageUploadWorkflow.ts");

    // 正例：纯 `import type` 与函数内 `await import()` 不会被误判为运行时静态依赖
    expect(
      extractRuntimeStaticSpecifiers(
        inlineEntryAbs,
        [
          `import type { PasteImageOptions } from "@/extensions/pasteImage";`,
          `import { type MentionItem } from "@/extensions/mention";`,
          `export type { EmojiEntry } from "./components/editor/emoji/emojiData";`,
          `const load = () => import("@/components/editor/emoji");`,
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});
