import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, test } from "vitest";

/**
 * 静态架构护栏：双模安全 Portal 归属与零 `document.body` 浮层逃逸契约（架构不变量 13 & H1）。
 *
 * 锁死三条底线：
 * 1. `src/` 与 `examples/` 业务源码严禁使用 `<Teleport to="body">` 或 `document.body.appendChild/append`
 *    （仅 `src/testing/` 测试宿主固件允许创建挂载容器）。
 * 2. 所有 `reka-ui` `*Portal`（`DialogPortal` / `PopoverPortal` / `TooltipPortal` / `SelectPortal` / `DropdownMenuPortal`）
 *    标签必须同时具备显式 `:to="portalTarget"` 与 `v-if="portalTarget..."` 门控，
 *    100% 阻断首帧 `null`/`undefined` 时 `reka-ui` `Teleport` 默认回退 `"body"`。
 * 3. `useResolvedPortalTarget.ts` 必须显式校验 `isConnected === true` 且不得包含任何 `document.body` 回退。
 */
const ROOT = process.cwd();
const SELF_REL = "src/portalOwnership.test.ts";

/** 匹配任意大驼峰 *Portal 组件开始标签（支持属性值内含 `>` 的引号字符串） */
const ANY_PORTAL_OPEN_TAG_RE = /<([A-Z]\w*Portal)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

/**
 * 校验 `v-if` 表达式必须在顶层合取（`&&`）中正向要求 `portalTarget` 为真值：
 * 拒绝缺省 `v-if`、`v-if="!portalTarget"`、`v-if="open || portalTarget"` 等当 `portalTarget === null` 时仍会渲染的写法。
 */
function hasStrictPortalTargetGuard(attrs: string): boolean {
  const match = attrs.match(/\sv-if\s*=\s*(?:"([^"]*)"|'([^']*)')/);
  if (!match) return false;
  const expr = (match[1] ?? match[2] ?? "").trim();
  if (!expr) return false;

  // 若顶层存在逻辑或 `||`（未在括号内），一旦另一分支为真就会在 portalTarget=null 时挂载逃逸
  let depth = 0;
  for (let i = 0; i < expr.length - 1; i += 1) {
    const ch = expr[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === "|" && expr[i + 1] === "|") {
      return false;
    }
  }

  const conjuncts = expr.split("&&").map((part) => part.trim());
  return conjuncts.some(
    (part) =>
      /^portalTarget$/.test(part) ||
      /^Boolean\(\s*portalTarget\s*\)$/.test(part) ||
      /^!!\s*portalTarget$/.test(part),
  );
}

function maskComments(source: string, ext: string): string {
  let masked = source;
  if (ext === ".vue") {
    masked = masked.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  }
  masked = masked.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  masked = masked.replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1: string) => {
    return p1 + " ".repeat(m.length - p1.length);
  });
  return masked;
}

const lineOf = (text: string, index: number): number => text.slice(0, index).split("\n").length;

/**
 * 瞬态原生浏览器 API（非 UI 浮层）精确白名单：
 * - HTML5 `DataTransfer.setDragImage` 规范要求屏幕外/瞬态克隆节点处于文档树内并在下一拍或 dragend 立即移除
 * - 隐藏 `<input type="file">` 唤起系统文件选择器，change/cancel 后立即移除
 */
const TRANSIENT_NATIVE_API_BODY_ALLOWLIST: Record<string, number> = {
  "src/components/tools/block-menu/blockMenuActions.ts": 1,
  "src/extensions/dragHandle/DragHandleExtension.ts": 1,
  "src/extensions/resizableImage.ts": 1,
};

export function scanPortalOwnershipViolations(
  relPath: string,
  rawSource: string,
  ext: string,
): string[] {
  const masked = maskComments(rawSource, ext);
  const violations: string[] = [];

  // 1. 禁止 Teleport 直挂 body
  const teleportBodyRe =
    /<(?:Teleport|teleport)\b[^>]*\b:?to\s*=\s*["'](?:\s*'body'\s*|body|document\.body)["']/g;
  let m: RegExpExecArray | null;
  while ((m = teleportBodyRe.exec(masked)) !== null) {
    violations.push(`${relPath}:${lineOf(masked, m.index)} 禁止 Teleport 挂载至 body`);
  }

  // 2. 禁止业务源码直接向 document.body 挂载浮层 DOM（瞬态原生 API 白名单按精确次数豁免）
  const bodyAppendRe =
    /\bdocument\.body\.(?:appendChild|append|prepend|insertBefore|insertAdjacentElement|replaceChildren)\s*\(/g;
  const bodyAppendHits: number[] = [];
  while ((m = bodyAppendRe.exec(masked)) !== null) {
    bodyAppendHits.push(lineOf(masked, m.index));
  }
  const allowedCount = TRANSIENT_NATIVE_API_BODY_ALLOWLIST[relPath] ?? 0;
  if (bodyAppendHits.length > allowedCount) {
    for (const line of bodyAppendHits.slice(allowedCount)) {
      violations.push(`${relPath}:${line} 禁止直接向 document.body 挂载节点`);
    }
  }

  // 3. 所有 *Portal 组件必须显式绑定 :to="portalTarget" 且带正向合取 v-if="portalTarget..." 守卫
  if (ext === ".vue") {
    ANY_PORTAL_OPEN_TAG_RE.lastIndex = 0;
    while ((m = ANY_PORTAL_OPEN_TAG_RE.exec(masked)) !== null) {
      const [fullTag, tagName, attrs] = m;
      const line = lineOf(masked, m.index);
      const hasBoundTo = /\s:to\s*=\s*["']portalTarget["']/.test(attrs);
      const hasSafeVIf = hasStrictPortalTargetGuard(attrs);
      if (!hasBoundTo) {
        violations.push(
          `${relPath}:${line} <${tagName}> 缺少 :to="portalTarget" (${fullTag.trim()})`,
        );
      }
      if (!hasSafeVIf) {
        violations.push(
          `${relPath}:${line} <${tagName}> 缺少正向合取 v-if="portalTarget..." 首帧防逃逸门控 (${fullTag.trim()})`,
        );
      }
    }
  }

  return violations;
}

function collectRuntimeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "testing" || entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectRuntimeFiles(full, out);
    } else if (/\.(ts|vue)$/.test(entry) && !entry.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("Portal 挂载所有权与零 body 逃逸静态护栏", () => {
  test("src/ 与 examples/ 所有组件及脚本严格遵守双模安全 Portal 契约", () => {
    const files = [
      ...collectRuntimeFiles(join(ROOT, "src")),
      ...collectRuntimeFiles(join(ROOT, "examples")),
    ];
    expect(files.length).toBeGreaterThan(120);

    const violations: string[] = [];
    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      if (rel === SELF_REL) continue;
      const ext = rel.endsWith(".vue") ? ".vue" : ".ts";
      violations.push(...scanPortalOwnershipViolations(rel, readFileSync(file, "utf8"), ext));
    }

    expect(violations).toEqual([]);
  });

  test("useResolvedPortalTarget 必须校验 isConnected === true 且绝不回退 document.body", () => {
    const resolverPath = join(ROOT, "src/components/primitives/useResolvedPortalTarget.ts");
    const masked = maskComments(readFileSync(resolverPath, "utf8"), ".ts");

    expect(masked).toContain("el.isConnected === true");
    expect(masked).not.toContain("document.body");
  });

  test("瞬态原生 API 白名单本身不存在过期文件", () => {
    for (const rel of Object.keys(TRANSIENT_NATIVE_API_BODY_ALLOWLIST)) {
      expect(() => statSync(join(ROOT, rel)), `白名单里的 ${rel} 已不存在`).not.toThrow();
    }
  });
});

describe("Portal 归属扫描器正反变异自检", () => {
  test("检出裸用 reka-ui Portal（缺 :to 或缺 v-if 守卫）、Teleport to='body' 与 document.body.appendChild", () => {
    expect(
      scanPortalOwnershipViolations(
        "bad1.vue",
        "<template><PopoverPortal><div /></PopoverPortal></template>",
        ".vue",
      ),
    ).toHaveLength(2);

    expect(
      scanPortalOwnershipViolations(
        "bad2.vue",
        '<template><DialogPortal :to="portalTarget"><div /></DialogPortal></template>',
        ".vue",
      ),
    ).toHaveLength(1);

    expect(
      scanPortalOwnershipViolations(
        "bad3.vue",
        '<template><Teleport to="body"><div /></Teleport></template>',
        ".vue",
      ),
    ).toHaveLength(1);

    expect(
      scanPortalOwnershipViolations("bad4.ts", "document.body.appendChild(floatingEl);", ".ts"),
    ).toHaveLength(1);

    // 涵盖其他 *Portal 组件名、取反/析取的错误 v-if 条件与 prepend/replaceChildren
    expect(
      scanPortalOwnershipViolations(
        "bad5.vue",
        '<template><HoverCardPortal v-if="open || portalTarget" :to="portalTarget"><div /></HoverCardPortal></template>',
        ".vue",
      ),
    ).toHaveLength(1);

    expect(
      scanPortalOwnershipViolations(
        "bad6.vue",
        '<template><ComboboxPortal v-if="!portalTarget" :to="portalTarget"><div /></ComboboxPortal></template>',
        ".vue",
      ),
    ).toHaveLength(1);

    expect(
      scanPortalOwnershipViolations("bad7.ts", "document.body.prepend(floatingEl);", ".ts"),
    ).toHaveLength(1);
  });

  test("放行合规的双模安全 Portal 模板并忽略注释", () => {
    const validVue = [
      '<!-- 注释：严禁 <Teleport to="body"> 或 document.body.appendChild(x) -->',
      "<template>",
      '  <PopoverPortal v-if="portalTarget && modelOpen" :to="portalTarget" force-mount>',
      "    <div />",
      "  </PopoverPortal>",
      "</template>",
      '<script setup lang="ts">',
      "// document.body.appendChild(notExecuted)",
      "</script>",
    ].join("\n");

    expect(scanPortalOwnershipViolations("good.vue", validVue, ".vue")).toEqual([]);
  });
});
