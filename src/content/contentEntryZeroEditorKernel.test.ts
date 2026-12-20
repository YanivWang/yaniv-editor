import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, test } from "vitest";

/**
 * 静态架构护栏：`@yanivjs/yaniv-editor/content` 必须保持 100% 零编辑器内核与零反向依赖闭包（闭环 B7 / M5）。
 *
 * 扫描维度（含红队 5 类语法绕过加固）：
 * 1. 掩码注释前先提取三斜线指令 `/// <reference types/path="..." />`；
 * 2. 拆分无分号跨行吞噬的静态导入/重导出扫描（支持无空格 `import{x}from"..."` / `export*from"..."` /
 *    纯副作用 `import "..."` / `require("...")` / `declare module "..."`）；
 * 3. 扫描所有 `import(...)` 调用：禁止非纯静态字符串字面量的动态拼接/模板插值/变量导入，
 *    且将 `import("katex").Foo` 类型属性访问识别为静态类型引用予以拦截；
 * 4. 递归扫描 `src/content/` 源码与 `dist/content.{esm.js,cjs,d.ts,d.cts}` chunk 闭包。
 */
const ROOT = process.cwd();
const CONTENT_DIR = resolve(ROOT, "src/content");

const OPTIONAL_PEERS = ["katex", "docx", "mammoth", "file-saver"] as const;

const NODE_BUILTINS = new Set(
  builtinModules.flatMap((mod) => [
    mod,
    mod.replace(/^node:/, ""),
    `node:${mod.replace(/^node:/, "")}`,
  ]),
);

/** 等长掩码块注释与行注释（保留 URL 中的 `://`，保持行号不偏移） */
export function maskSourceComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(
      /(^|[^:])\/\/[^\n]*/g,
      (m, prefix: string) => prefix + " ".repeat(m.length - prefix.length),
    );
}

function extractScriptContent(filePath: string, rawText: string): string {
  if (!filePath.endsWith(".vue")) return rawText;
  const blocks: string[] = [];
  for (const match of rawText.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    blocks.push(match[1]);
  }
  return blocks.join("\n");
}

export interface ModuleImportRecord {
  specifier: string;
  kind: "static" | "dynamic" | "type-access" | "non-literal-dynamic";
  line: number;
}

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

export function extractModuleImports(filePath: string, rawText: string): ModuleImportRecord[] {
  const script = extractScriptContent(filePath, rawText);
  const records: ModuleImportRecord[] = [];

  // 0. 在掩码行注释前先提取三斜线指令 `/// <reference types="..." />` 或 `path="..."`
  const tripleSlashRe = /^\s*\/\/\/\s*<reference\s+(?:types|path|lib)\s*=\s*["']([^"']+)["']/gm;
  for (const m of script.matchAll(tripleSlashRe)) {
    records.push({ specifier: m[1], kind: "static", line: lineAt(script, m.index) });
  }

  const masked = maskSourceComments(script);

  // 1. 带 `from` 的静态 import / export（禁止跨越 `;` 或非导入边界，兼容无空格压缩语法 `import{a}from"x"` / `export*from"x"`）
  const fromImportRe = /\b(?:import|export)\b(?:\s+type\b)?[^;]*?\bfrom\s*["'`]([^"'`]+)["'`]/g;
  for (const m of masked.matchAll(fromImportRe)) {
    records.push({ specifier: m[1], kind: "static", line: lineAt(masked, m.index) });
  }

  // 2. 纯副作用静态导入：`import "pkg"` / `import"pkg"`
  const sideEffectImportRe = /\bimport\s*["'`]([^"'`]+)["'`]/g;
  for (const m of masked.matchAll(sideEffectImportRe)) {
    records.push({ specifier: m[1], kind: "static", line: lineAt(masked, m.index) });
  }

  // 3. CJS `require("...")` 与 TS `declare module "..."`
  const requireOrDeclareRe =
    /\brequire\s*\(\s*["'`]([^"'`]+)["'`]\s*\)|\bdeclare\s+module\s*["'`]([^"'`]+)["'`]/g;
  for (const m of masked.matchAll(requireOrDeclareRe)) {
    const spec = m[1] ?? m[2];
    if (spec) {
      records.push({ specifier: spec, kind: "static", line: lineAt(masked, m.index) });
    }
  }

  // 4. 所有 `import(...)` 调用（区分纯字面量运行时动态导入、TS `import("pkg").Type` 类型访问与非字面量拼接表达式）
  const dynamicCallRe = /\bimport\s*\(([^)]*)\)(\s*\.)?/g;
  for (const m of masked.matchAll(dynamicCallRe)) {
    const arg = m[1].trim();
    const hasTrailingDot = Boolean(m[2]);
    const line = lineAt(masked, m.index);
    const literalMatch = /^["']([^"']+)["']$/.exec(arg);
    if (!literalMatch) {
      records.push({ specifier: arg || "<empty>", kind: "non-literal-dynamic", line });
      continue;
    }
    records.push({
      specifier: literalMatch[1],
      kind: hasTrailingDot ? "type-access" : "dynamic",
      line,
    });
  }

  return records;
}

export function findContentSourceViolations(
  fileAbs: string,
  rawText: string,
  contentRootAbs = CONTENT_DIR,
): string[] {
  const relFile = relative(ROOT, fileAbs);
  const imports = extractModuleImports(fileAbs, rawText);
  const violations: string[] = [];

  for (const { specifier, kind, line } of imports) {
    if (kind === "non-literal-dynamic") {
      violations.push(
        `${relFile}:${line} 禁止使用非纯单/双引号字面量的动态 import(${specifier})（防拼接或模板绕过静态分析）`,
      );
      continue;
    }

    if (
      specifier.startsWith("@tiptap/") ||
      specifier.startsWith("prosemirror-") ||
      specifier === "reka-ui" ||
      specifier.startsWith("reka-ui/")
    ) {
      violations.push(`${relFile}:${line} 禁止引入编辑器内核或 UI 原语依赖 "${specifier}"`);
      continue;
    }

    if (specifier.startsWith("node:") || NODE_BUILTINS.has(specifier)) {
      violations.push(`${relFile}:${line} 同构展示层禁止引入 Node 专属内置模块 "${specifier}"`);
      continue;
    }

    if (specifier.startsWith("@/")) {
      const targetAbs = resolve(ROOT, "src", specifier.slice(2));
      if (!targetAbs.startsWith(`${contentRootAbs}/`) && targetAbs !== contentRootAbs) {
        violations.push(
          `${relFile}:${line} 禁止通过别名 "${specifier}" 反向引用 src/content/ 外部模块`,
        );
      }
      continue;
    }

    if (specifier.startsWith(".")) {
      const targetAbs = resolve(dirname(fileAbs), specifier);
      if (!targetAbs.startsWith(`${contentRootAbs}/`) && targetAbs !== contentRootAbs) {
        violations.push(
          `${relFile}:${line} 禁止通过相对路径 "${specifier}" 逃出 src/content/ 隔离边界`,
        );
      }
      continue;
    }

    if (
      (kind === "static" || kind === "type-access") &&
      OPTIONAL_PEERS.some((peer) => specifier === peer || specifier.startsWith(`${peer}/`))
    ) {
      violations.push(
        `${relFile}:${line} 禁止静态导入或内联类型引用 optional peer "${specifier}"（必须使用函数内纯 await import()）`,
      );
    }
  }

  return violations;
}

function collectContentSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectContentSourceFiles(full, out);
    } else if (/\.(ts|vue)$/.test(entry) && !entry.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

function collectDistClosure(entryAbs: string, visited = new Set<string>()): Set<string> {
  if (visited.has(entryAbs) || !existsSync(entryAbs)) return visited;
  visited.add(entryAbs);
  const raw = readFileSync(entryAbs, "utf8");
  for (const rec of extractModuleImports(entryAbs, raw)) {
    if (!rec.specifier.startsWith(".")) continue;
    const base = resolve(dirname(entryAbs), rec.specifier);
    for (const ext of ["", ".js", ".cjs", ".d.ts", ".d.cts"]) {
      if (existsSync(`${base}${ext}`)) {
        collectDistClosure(`${base}${ext}`, visited);
      }
    }
  }
  return visited;
}

describe("contentEntryZeroEditorKernel — /content 零编辑器内核与零反向依赖护栏", () => {
  const sourceFiles = collectContentSourceFiles(CONTENT_DIR);

  test("源码文件集合非空（防止扫描器空跑）", () => {
    expect(sourceFiles.length).toBeGreaterThanOrEqual(7);
  });

  test("src/content/ 全部源码模块 100% 零编辑器内核、零 Node 内置依赖、零外部反向引用、零可选包静态或类型导入", () => {
    const violations = sourceFiles.flatMap((file) =>
      findContentSourceViolations(file, readFileSync(file, "utf8")),
    );
    expect(violations).toEqual([]);
  });

  test("dist/content.*（若存在）递归 chunk 与类型闭包零编辑器内核及 optional peer 类型泄漏", () => {
    const distTargets = [
      "dist/content.esm.js",
      "dist/content.cjs",
      "dist/content.d.ts",
      "dist/content.d.cts",
    ];
    for (const rel of distTargets) {
      const abs = resolve(ROOT, rel);
      if (!existsSync(abs)) continue;
      const closure = collectDistClosure(abs);
      expect(closure.size).toBeGreaterThanOrEqual(1);

      for (const chunkAbs of closure) {
        const raw = readFileSync(chunkAbs, "utf8");
        const imports = extractModuleImports(chunkAbs, raw);
        for (const rec of imports) {
          expect(
            rec.kind === "non-literal-dynamic" ||
              rec.specifier.startsWith("@tiptap/") ||
              rec.specifier.startsWith("prosemirror-") ||
              rec.specifier === "reka-ui" ||
              rec.specifier.startsWith("reka-ui/") ||
              rec.specifier.startsWith("node:") ||
              NODE_BUILTINS.has(rec.specifier),
            `${relative(ROOT, chunkAbs)} 泄漏了被禁依赖 "${rec.specifier}"`,
          ).toBe(false);

          if (rel.endsWith(".d.ts") || rel.endsWith(".d.cts")) {
            expect(
              OPTIONAL_PEERS.some(
                (peer) => rec.specifier === peer || rec.specifier.startsWith(`${peer}/`),
              ),
              `${relative(ROOT, chunkAbs)} 声明文件泄漏了 optional peer "${rec.specifier}"`,
            ).toBe(false);
          }
        }
      }
    }
  });
});

describe("护栏自检（正反例、5 类红队语法绕过与注释抗干扰）", () => {
  const fakeFile = resolve(CONTENT_DIR, "probe.ts");

  test("精确拦截标准导入及全部 5 类红队语法绕过（跨语句副作用导入、无空格压缩语法、模板/拼接动态导入、import('katex').Type、三斜线与 declare module）", () => {
    expect(
      findContentSourceViolations(fakeFile, `import { Editor } from "@tiptap/core";`),
    ).toHaveLength(1);
    expect(
      findContentSourceViolations(
        fakeFile,
        `import "@tiptap/core";\nimport { sanitizeYanivHtml } from "./sanitize";`,
      ),
    ).toHaveLength(1);
    expect(findContentSourceViolations(fakeFile, `import{Editor}from"@tiptap/core";`)).toHaveLength(
      1,
    );
    expect(findContentSourceViolations(fakeFile, `export*from"@tiptap/core";`)).toHaveLength(1);
    expect(findContentSourceViolations(fakeFile, `export{x}from"../core/index";`)).toHaveLength(1);
    expect(
      findContentSourceViolations(fakeFile, "const m = await import(`@tiptap/core`);"),
    ).toHaveLength(1);
    expect(
      findContentSourceViolations(fakeFile, `const m = await import("@tiptap/" + "core");`),
    ).toHaveLength(1);
    expect(
      findContentSourceViolations(fakeFile, `export type Opts = import("katex").KatexOptions;`),
    ).toHaveLength(1);
    expect(
      findContentSourceViolations(fakeFile, `/// <reference types="katex" />\nexport const a = 1;`),
    ).toHaveLength(1);
    expect(findContentSourceViolations(fakeFile, `declare module "@tiptap/core" {}`)).toHaveLength(
      1,
    );
  });

  test("放行函数内动态 await import('katex')、内部同级引用与注释文本", () => {
    const validCode = [
      "// 注释里的 import { Editor } from '@tiptap/core' 不应误报",
      "/* import katex from 'katex'; import '../core/YanivEditor.vue'; */",
      'import { sanitizeYanivHtml } from "./sanitize";',
      "export async function load() { return await import('katex'); }",
    ].join("\n");
    expect(findContentSourceViolations(fakeFile, validCode)).toEqual([]);
  });
});
