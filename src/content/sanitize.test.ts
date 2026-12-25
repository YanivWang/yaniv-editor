import { describe, expect, it } from "vitest";

import { MAX_HAST_DEPTH, parseHtmlFragmentToHast } from "./hastParser";
import { sanitizeYanivHtml } from "./sanitize";

describe("content 同构 HTML5 AST 安全清洗（无 DOMParser 依赖）", () => {
  it("在禁用 DOMParser 的情况下仍能确定性清洗富文本并拦截脚本/外链劫持/DOM clobbering/伪造 KaTeX", () => {
    const savedDomParser = globalThis.DOMParser;
    try {
      // 模拟 Node 22 / Edge Workers SSR 无 DOMParser 环境
      // @ts-expect-error test environment deletion
      delete globalThis.DOMParser;

      const dirty = [
        '<h2 id="location" name="document">章节标题</h2>',
        '<p style="color: #2563eb; position: fixed; inset: 0; background: url(https://evil/bg.png)">',
        '正文 <a href="java\tscript:alert(1)">恶意脚本</a> ',
        '<a href="/\\evil.example/phish">伪相对路径</a> ',
        '<a href="https://yaniv.dev/guide">外部文档</a> ',
        '<a href="#sec-1">页内锚点</a>',
        "</p>",
        "<svg><style><img src=x onerror=alert(1)></style></svg>",
        "<math><mtext><script>alert(2)</script></mtext></math>",
        '<span class="katex-html"><span style="position:fixed">伪造公式树</span></span>',
        '<img src="data:image/svg+xml,<svg onload=alert(1)>" alt="svg-xss">',
        '<img src="blob:https://local/123" alt="session-blob">',
        '<img src="https://cdn.example.com/ok.png" width="320" alt="ok">',
        '<ul data-type="taskList"><li data-checked="true"><input type="checkbox" checked><input type="text" value="forged">任务</li></ul>',
      ].join("");

      const clean = sanitizeYanivHtml(dirty);

      expect(clean).toContain("<h2>章节标题</h2>");
      expect(clean).not.toContain('id="location"');
      expect(clean).not.toContain('name="document"');
      expect(clean).toContain("color: #2563eb");
      expect(clean).not.toContain("position");
      expect(clean).not.toContain("url(");
      expect(clean).not.toContain("javascript:");
      expect(clean).not.toContain("evil.example");
      expect(clean).toContain(
        '<a href="https://yaniv.dev/guide" target="_blank" rel="noopener noreferrer nofollow">外部文档</a>',
      );
      expect(clean).toContain('<a href="#sec-1">页内锚点</a>');
      expect(clean).not.toContain("<svg");
      expect(clean).not.toContain("<math");
      expect(clean).not.toContain("<script");
      expect(clean).not.toContain("katex-html");
      expect(clean).not.toContain("svg+xml");
      expect(clean).not.toContain("blob:");
      expect(clean).toContain('src="https://cdn.example.com/ok.png"');
      expect(clean).toContain('loading="lazy"');
      expect(clean).toContain("disabled");
      expect(clean).not.toContain('type="text"');

      // 二次清洗幂等
      expect(sanitizeYanivHtml(clean)).toBe(clean);
    } finally {
      globalThis.DOMParser = savedDomParser;
    }
  });

  it("红队回归：拦截 constructor 原型链 + CSS 注释引号失步 PoC，并完整保留 Callout data-icon、Mention mention-pill/data-href、Table colwidth 与 <details open>", () => {
    const bypassPoc =
      "<p style=\"constructor: /* ' */; position: fixed; inset: 0; z-index: 999999; background: url(https://evil.example/steal); /* ' */\">BYPASS</p>";
    expect(sanitizeYanivHtml(bypassPoc)).toBe("<p>BYPASS</p>");

    const editorFidelityHtml = [
      '<div data-type="callout" data-icon="🚨" data-color="red" class="callout-block"><p>告警</p></div>',
      '<p><span data-type="mention" class="mention-pill" data-id="u1" data-label="Alice" href="#alice">@Alice</span></p>',
      '<table><tbody><tr><td colwidth="240" data-background-color="#fef3c7" data-vertical-align="middle" style="vertical-align: middle"><p>单元格</p></td></tr></tbody></table>',
      "<details open><summary>展开项</summary><p>内容</p></details>",
    ].join("");

    const clean = sanitizeYanivHtml(editorFidelityHtml);
    expect(clean).toContain('data-icon="🚨"');
    expect(clean).toContain('class="mention-pill"');
    expect(clean).toContain('data-href="#alice"');
    expect(clean).not.toContain(' href="#alice"');
    expect(clean).toContain('colwidth="240"');
    expect(clean).toContain('data-vertical-align="middle"');
    expect(clean).toContain("vertical-align: middle");
    expect(clean).toContain("<details open>");
  });

  it("超深畸形嵌套触发深度限额截断而不发生递归栈溢出", () => {
    const deepDepth = MAX_HAST_DEPTH + 40;
    const html = `${"<div>".repeat(deepDepth)}deep${"</div>".repeat(deepDepth)}`;
    const parsed = parseHtmlFragmentToHast(html);
    expect(parsed.error).toBeNull();
    expect(parsed.truncated).toBe(true);
    expect(() => sanitizeYanivHtml(html)).not.toThrow();
  });
});
