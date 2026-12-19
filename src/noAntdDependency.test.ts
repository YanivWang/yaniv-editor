import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, test } from "vitest";

/**
 * 静态架构护栏：全仓零 `ant-design-vue` / `@ant-design/icons-vue` 依赖与选择器残留。
 *
 * 覆盖范围：
 * 1. `package.json` 全部依赖字段与 `pnpm-lock.yaml`
 * 2. `vite.config.ts`、`vite.config.demo.ts`
 * 3. `src/`、`examples/`、`e2e/` 全部源码、SFC、样式与测试文件（跳过本护栏文件自身）
 * 4. `dist/` 构建产物（当 `dist/` 已生成时一并校验 JS/CJS/DTS/CSS）
 */
const ROOT = process.cwd();
const SELF_REL = "src/noAntdDependency.test.ts";

/** 等长掩码块注释、HTML 注释与行注释，保留行号且避免历史背景注释误报 */
export function maskCommentsForAntdScan(source: string, ext: string): string {
  let masked = source;
  if (ext === ".vue" || ext === ".html") {
    masked = masked.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  }
  masked = masked.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  if (ext !== ".css") {
    masked = masked.replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1: string) => {
      return p1 + " ".repeat(m.length - p1.length);
    });
  }
  return masked;
}

const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: "ant-design-vue 包引用", regex: /\bant-design-vue\b/ },
  { label: "@ant-design/* 包引用", regex: /@ant-design\/[\w-]+/ },
  { label: "旧 shared/antd 桥接层引用", regex: /(?:@\/|\.\.?\/)shared\/antd\b/ },
  {
    label: ".ant-* 组件库类名耦合",
    regex:
      /(?:^|[\s"'`.:(>+,~\[])(?:\.?ant-(?:modal|dropdown|select|popover|tooltip|upload|btn|input|checkbox|switch|segmented|collapse|message|notification)(?:-[\w-]+|\b))/,
  },
  { label: ".anticon 图标类名耦合", regex: /\banticon(?:-[\w-]+|\b)/ },
];

export function scanAntdViolationsInSource(
  relPath: string,
  rawContent: string,
  ext: string,
): string[] {
  const masked = maskCommentsForAntdScan(rawContent, ext);
  const lines = masked.split("\n");
  const violations: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const { label, regex } of FORBIDDEN_PATTERNS) {
      const match = line.match(regex);
      if (match) {
        violations.push(`${relPath}:${i + 1} 检出 ${label} (${match[0].trim()})`);
      }
    }
  }

  return violations;
}

function collectFiles(dir: string, exts: Set<string>, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectFiles(full, exts, out);
    } else {
      const dotIdx = entry.lastIndexOf(".");
      const ext = dotIdx >= 0 ? entry.slice(dotIdx) : "";
      if (exts.has(ext)) {
        out.push(full);
      }
    }
  }
  return out;
}

describe("零 Ant Design Vue 依赖与类名耦合静态护栏", () => {
  test("package.json 与 pnpm-lock.yaml 100% 清退 ant-design-vue 与 @ant-design/*", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as Record<
      string,
      Record<string, unknown> | undefined
    >;
    const depFields = [
      "dependencies",
      "peerDependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependenciesMeta",
    ];

    const pkgHits: string[] = [];
    for (const field of depFields) {
      const map = pkg[field];
      if (!map) continue;
      for (const name of Object.keys(map)) {
        if (name === "ant-design-vue" || name.startsWith("@ant-design/")) {
          pkgHits.push(`package.json#${field}: ${name}`);
        }
      }
    }
    expect(pkgHits).toEqual([]);

    const lockPath = join(ROOT, "pnpm-lock.yaml");
    if (existsSync(lockPath)) {
      const lockContent = readFileSync(lockPath, "utf8");
      expect(lockContent).not.toMatch(/\bant-design-vue\b/);
      expect(lockContent).not.toMatch(/@ant-design\//);
    }
  });

  test("src/、examples/、e2e/ 与构建配置零 Antd 引用或 .ant-* / .anticon 残留", () => {
    const codeExts = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".vue", ".css", ".scss"]);
    const files = [
      join(ROOT, "vite.config.ts"),
      join(ROOT, "vite.config.demo.ts"),
      ...collectFiles(join(ROOT, "src"), codeExts),
      ...collectFiles(join(ROOT, "examples"), codeExts),
      ...collectFiles(join(ROOT, "e2e"), codeExts),
    ];

    expect(files.length).toBeGreaterThan(150);

    const violations: string[] = [];
    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      if (rel === SELF_REL) continue;
      const dotIdx = rel.lastIndexOf(".");
      const ext = dotIdx >= 0 ? rel.slice(dotIdx) : "";
      violations.push(...scanAntdViolationsInSource(rel, readFileSync(file, "utf8"), ext));
    }

    expect(violations).toEqual([]);
  });

  test("dist/ 构建产物（若已构建）零 Antd 模块引用与样式选择器残留", () => {
    const distDir = join(ROOT, "dist");
    if (!existsSync(distDir)) return;

    const distExts = new Set([".js", ".cjs", ".ts", ".cts", ".css"]);
    const distFiles = collectFiles(distDir, distExts);
    const violations: string[] = [];
    for (const file of distFiles) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      const dotIdx = rel.lastIndexOf(".");
      const ext = dotIdx >= 0 ? rel.slice(dotIdx) : "";
      violations.push(...scanAntdViolationsInSource(rel, readFileSync(file, "utf8"), ext));
    }

    expect(violations).toEqual([]);
  });
});

describe("扫描器正反变异自检", () => {
  test("检出真实 import、桥接层引用、.ant-* 选择器与 .anticon 类名", () => {
    expect(
      scanAntdViolationsInSource(
        "probe.ts",
        'import { Modal } from "ant-design-vue";\nimport { CloseOutlined } from "@ant-design/icons-vue";',
        ".ts",
      ),
    ).toHaveLength(2);

    expect(
      scanAntdViolationsInSource("probe.ts", 'import { Modal } from "@/shared/antd";', ".ts"),
    ).toHaveLength(1);

    expect(
      scanAntdViolationsInSource(
        "probe.vue",
        '<template><span class="anticon-close" /></template>\n<style>.ant-modal-wrap { padding: 0; }</style>',
        ".vue",
      ),
    ).toHaveLength(2);
  });

  test("忽略代码注释与 HTML 注释中的历史背景描述，不产生假阳性", () => {
    const cleanWithComments = [
      "<!-- 历史说明：已移除 ant-design-vue 的 .ant-modal-wrap -->",
      '<template><div class="ye-dialog-content">ok</div></template>',
      '<script setup lang="ts">',
      "// 以前曾用 @ant-design/icons-vue 的 anticon",
      "/* .ant-dropdown { z-index: 1050; } */",
      "const label = 'constant-value'; // 包含 ant 子串的普通英文单词不应误报",
      "</script>",
    ].join("\n");

    expect(scanAntdViolationsInSource("clean.vue", cleanWithComments, ".vue")).toEqual([]);
  });
});
