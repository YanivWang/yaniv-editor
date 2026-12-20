import { expect, test } from "@playwright/test";

import { assertNoRuntimeErrors, attachPageDiagnostics } from "./helpers";

/**
 * 真实浏览器验证（闭环 H4 & H5）：
 * 1. Full (`style.css`)、Inline (`inline.css`)、Static (`content.css`) 三份样式表同页按
 *    正序 (`style → inline → content`) 与逆序 (`content → inline → style`) 加载时，
 *    三个作用域（Full `.yaniv-editor.document-layout .ProseMirror`、Inline `.yaniv-inline-editor .ProseMirror`、
 *    Static `.yaniv-prose`）及其各外观主题下的 `getComputedStyle` 100% 恒定、零互相覆盖；
 * 2. 静态 `.yaniv-prose` 中多段落 Callout 在真实 Chromium Flex 布局下严格纵向堆叠（不发生横排挤压），
 *    且原生 `<details class="toggle-block">` 无 JS 点击 `<summary>` 可正常展开/折叠。
 */

const COEXISTENCE_FIXTURE_BODY = `
  <div id="coexistence-stage" style="max-width: 960px; margin: 0 auto; padding: 16px;">
    <!-- 1. Full 文档编辑器表面 (default & word & notion) -->
    <div id="full-default" class="yaniv-editor document-layout appearance-default" data-color-mode="light">
      <div class="document-container">
        <div class="continuous-pages">
          <div class="document-content">
            <div class="ProseMirror">
              <h1>Full 主标题</h1>
              <p>Full 段落一</p>
              <ul><li>Full 列表项</li></ul>
              <pre><code>const full = 1;</code></pre>
              <div class="tableWrapper"><table><tbody><tr><th>表头</th><td>单元格</td></tr></tbody></table></div>
              <div class="callout-block" data-type="callout" data-color="blue">
                <span class="callout-block__icon">ℹ️</span>
                <div class="callout-block__content"><p>编辑态提示 1</p><p>编辑态提示 2</p></div>
              </div>
              <div class="toggle-block" data-type="toggle" data-open="true">
                <button type="button" class="toggle-block__chevron">▸</button>
                <div class="toggle-block__content"><p>编辑态折叠</p></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div id="full-word" class="yaniv-editor document-layout appearance-word" data-color-mode="light">
      <div class="document-content"><div class="ProseMirror"><h1>Word 大标题</h1><p>Word 段落</p></div></div>
    </div>

    <!-- 2. Inline 轻量评论编辑器表面 (default & word & notion) -->
    <div id="inline-default" class="yaniv-editor yaniv-inline-editor appearance-default" data-color-mode="light">
      <div class="inline-toolbar"></div>
      <div class="yaniv-inline-editor__content">
        <div class="ProseMirror inline-prose">
          <h1>Inline 标题</h1>
          <p>Inline 紧凑段落一</p>
          <p>Inline 紧凑段落二</p>
          <ul><li>Inline 紧凑列表项</li></ul>
        </div>
      </div>
    </div>

    <div id="inline-word" class="yaniv-editor yaniv-inline-editor appearance-word" data-color-mode="light">
      <div class="inline-toolbar"></div>
      <div class="yaniv-inline-editor__content">
        <div class="ProseMirror inline-prose">
          <h1>Inline Word 标题（绝不能被 Full 26pt 污染）</h1>
          <p>Inline Word 段落</p>
        </div>
      </div>
    </div>

    <div id="inline-word-dark" class="yaniv-editor yaniv-inline-editor appearance-word" data-color-mode="dark">
      <div class="inline-toolbar"></div>
      <div class="yaniv-inline-editor__content">
        <div class="ProseMirror inline-prose"><p>Inline Word 暗色段落</p></div>
      </div>
    </div>

    <div id="inline-notion" class="yaniv-editor yaniv-inline-editor appearance-notion" data-color-mode="light">
      <div class="inline-toolbar"></div>
      <div class="yaniv-inline-editor__content">
        <div class="ProseMirror inline-prose"><p>Inline Notion 浅色段落</p></div>
      </div>
    </div>

    <div id="inline-notion-dark" class="yaniv-editor yaniv-inline-editor appearance-notion" data-color-mode="dark">
      <div class="inline-toolbar"></div>
      <div class="yaniv-inline-editor__content">
        <div class="ProseMirror inline-prose"><p>Inline Notion 暗色段落</p></div>
      </div>
    </div>

    <!-- 3. Static 零内核静态展示表面 (.yaniv-prose) -->
    <article id="static-default" class="yaniv-prose appearance-default" data-color-mode="light">
      <h1 id="ye-h-intro">Static 静态主标题</h1>
      <p>Static 正文段落一</p>
      <ul><li>Static 列表项</li></ul>
      <pre><code class="language-ts"><span class="hljs-keyword">const</span> view = <span class="hljs-number">42</span>;</code></pre>
      <div class="tableWrapper"><table><tbody><tr><th>静态表头</th><td>静态数据</td></tr></tbody></table></div>
      <div id="static-callout" class="callout-block" data-type="callout" data-color="blue">
        <span class="callout-block__icon" aria-hidden="true">ℹ️</span>
        <div class="callout-block__body">
          <p id="callout-p1">静态 Callout 第一段（纵向排列）</p>
          <p id="callout-p2">静态 Callout 第二段（纵向排列）</p>
        </div>
      </div>
      <details id="static-toggle" class="toggle-block" data-type="toggle" open>
        <summary class="toggle-block__summary">静态无 JS 折叠标题</summary>
        <div id="static-toggle-body" class="toggle-block__body"><p>折叠内部正文</p></div>
      </details>
      <div class="embed-block" data-type="embed">
        <a class="embed-block__bookmark" href="https://example.com"><div class="embed-block__body"><div class="embed-block__title">静态书签</div></div></a>
      </div>
      <div id="static-wide-table-wrap" class="tableWrapper" style="max-width: 420px;">
        <table id="static-wide-table" style="width: 1200px;">
          <tbody><tr><th>超宽列 A</th><td>超宽列 B</td><td>超宽列 C</td></tr></tbody>
        </table>
      </div>
      <p><span class="mention-pill" data-type="mention">@架构组</span></p>
    </article>

    <article id="static-word" class="yaniv-prose appearance-word" data-color-mode="light">
      <h1>Word 静态标题</h1>
      <p>Word 静态正文</p>
    </article>

    <article id="static-shadcn" class="yaniv-prose appearance-shadcn" data-color-mode="dark">
      <h2>Shadcn 静态标题</h2>
      <p>Shadcn 静态正文</p>
    </article>

    <article id="static-notion-dark" class="yaniv-prose appearance-notion" data-color-mode="dark">
      <h2>Notion 暗色静态块</h2>
      <div class="callout-block" data-type="callout" data-color="orange">
        <span class="callout-block__icon">⚠️</span>
        <div class="callout-block__body"><p>暗色提示</p></div>
      </div>
    </article>
  </div>
`;

const PROBE_SELECTORS: Array<{ label: string; selector: string; props: string[] }> = [
  {
    label: "Full default H1",
    selector: "#full-default .ProseMirror h1",
    props: ["fontSize", "fontWeight", "marginTop", "marginBottom", "color"],
  },
  {
    label: "Full default P",
    selector: "#full-default .ProseMirror > p",
    props: ["fontSize", "lineHeight", "marginTop", "marginBottom", "color"],
  },
  {
    label: "Full default UL",
    selector: "#full-default .ProseMirror > ul",
    props: ["paddingLeft", "marginBottom"],
  },
  {
    label: "Full default Toggle (flex NodeView)",
    selector: "#full-default .ProseMirror .toggle-block",
    props: ["display", "alignItems", "gap"],
  },
  {
    label: "Full Word H1 (26pt)",
    selector: "#full-word .ProseMirror h1",
    props: ["fontSize", "fontWeight", "marginTop", "marginBottom"],
  },
  {
    label: "Inline default P (compact 0.5em)",
    selector: "#inline-default .ProseMirror p:first-of-type",
    props: ["fontSize", "marginTop", "marginBottom"],
  },
  {
    label: "Inline default UL (compact 1.4em)",
    selector: "#inline-default .ProseMirror ul",
    props: ["paddingLeft", "marginTop", "marginBottom"],
  },
  {
    label: "Inline Word H1 (must keep inline compact scale, not 26pt)",
    selector: "#inline-word .ProseMirror h1",
    props: ["fontSize", "fontWeight", "marginBottom", "fontFamily", "color"],
  },
  {
    label: "Inline Word Toolbar & P",
    selector: "#inline-word .inline-toolbar",
    props: ["backgroundColor", "borderBottomColor"],
  },
  {
    label: "Inline Word Dark P & Toolbar",
    selector: "#inline-word-dark .ProseMirror p",
    props: ["fontFamily", "fontSize", "lineHeight", "color"],
  },
  {
    label: "Inline Notion Light P",
    selector: "#inline-notion .ProseMirror p",
    props: ["fontFamily", "fontSize", "lineHeight", "color"],
  },
  {
    label: "Inline Notion Light Toolbar",
    selector: "#inline-notion .inline-toolbar",
    props: ["backgroundColor", "borderBottomColor"],
  },
  {
    label: "Inline Notion Dark P",
    selector: "#inline-notion-dark .ProseMirror p",
    props: ["fontFamily", "fontSize", "lineHeight", "color"],
  },
  {
    label: "Static Word P",
    selector: "#static-word p",
    props: ["fontFamily", "fontSize", "lineHeight", "color"],
  },
  {
    label: "Static Shadcn Dark P",
    selector: "#static-shadcn p",
    props: ["fontSize", "lineHeight", "color"],
  },
  {
    label: "Static default root",
    selector: "#static-default",
    props: ["fontSize", "lineHeight", "color", "backgroundColor"],
  },
  {
    label: "Static default H1",
    selector: "#static-default h1",
    props: ["fontSize", "fontWeight", "marginTop", "marginBottom"],
  },
  {
    label: "Static default P",
    selector: "#static-default > p",
    props: ["marginTop", "marginBottom"],
  },
  {
    label: "Static default Pre & hljs",
    selector: "#static-default pre",
    props: ["paddingTop", "paddingLeft", "backgroundColor", "borderRadius"],
  },
  {
    label: "Static default Table TD",
    selector: "#static-default table td",
    props: ["paddingTop", "paddingLeft", "borderTopWidth", "borderTopStyle", "borderTopColor"],
  },
  {
    label: "Static Callout",
    selector: "#static-callout",
    props: ["display", "gap", "paddingTop", "backgroundColor"],
  },
  {
    label: "Static Toggle (<details> must be display:block, never flex)",
    selector: "#static-toggle",
    props: ["display", "marginTop", "marginBottom"],
  },
  {
    label: "Static Mention pill",
    selector: "#static-default .mention-pill",
    props: ["color", "backgroundColor", "borderRadius", "fontWeight"],
  },
  {
    label: "Static Notion Dark root & Callout",
    selector: "#static-notion-dark .callout-block",
    props: ["backgroundColor", "color"],
  },
];

test.describe("CSS coexistence across Full / Inline / Static (forward vs reverse order)", () => {
  test("forward (style→inline→content) and reverse (content→inline→style) yield identical getComputedStyle and correct static geometry", async ({
    page,
    context,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/");

    // 从 Vite dev server 拉取已完整编译展开的三份真实入口 CSS
    const cssBundles = await page.evaluate(async () => {
      const fetchCss = async (url: string) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch CSS ${url}: ${res.status}`);
        return res.text();
      };
      const [styleCss, inlineCss, contentCss] = await Promise.all([
        fetchCss("/src/styles/index.css?direct"),
        fetchCss("/src/styles/inline.css?direct"),
        fetchCss("/src/styles/prose-entry.css?direct"),
      ]);
      return { styleCss, inlineCss, contentCss };
    });

    expect(cssBundles.styleCss.length).toBeGreaterThan(5000);
    expect(cssBundles.inlineCss.length).toBeGreaterThan(2000);
    expect(cssBundles.contentCss.length).toBeGreaterThan(2000);

    const buildHtmlDoc = (orderedCss: string[]) =>
      `<!DOCTYPE html><html><head><meta charset="utf-8">${orderedCss
        .map((css, i) => `<style data-order="${i}">${css}</style>`)
        .join("")}</head><body>${COEXISTENCE_FIXTURE_BODY}</body></html>`;

    const pageForward = await context.newPage();
    const pageReverse = await context.newPage();
    const pageInlineOnly = await context.newPage();

    await pageForward.setContent(
      buildHtmlDoc([cssBundles.styleCss, cssBundles.inlineCss, cssBundles.contentCss]),
    );
    await pageReverse.setContent(
      buildHtmlDoc([cssBundles.contentCss, cssBundles.inlineCss, cssBundles.styleCss]),
    );
    await pageInlineOnly.setContent(buildHtmlDoc([cssBundles.inlineCss]));

    const readComputedSnapshot = async (targetPage: typeof page, probes = PROBE_SELECTORS) =>
      targetPage.evaluate((probeList) => {
        const out: Record<string, Record<string, string>> = {};
        for (const probe of probeList) {
          const el = document.querySelector(probe.selector);
          if (!el) {
            throw new Error(`Missing probe element: ${probe.selector}`);
          }
          const cs = getComputedStyle(el);
          const record: Record<string, string> = {};
          for (const prop of probe.props) {
            record[prop] = cs[prop as keyof CSSStyleDeclaration] as string;
          }
          out[probe.label] = record;
        }
        return out;
      }, probes);

    const forwardStyles = await readComputedSnapshot(pageForward);
    const reverseStyles = await readComputedSnapshot(pageReverse);

    // 1. 核心断言：正序与逆序加载三份 CSS，所有探针的计算样式 100% 深度恒等！
    expect(reverseStyles).toEqual(forwardStyles);

    // 1b. 三向全等断言：仅加载 inline.css 时，所有 Inline 探针的计算样式与混载 style.css + content.css 时 100% 全等！
    const inlineOnlyProbes = PROBE_SELECTORS.filter((p) => p.label.startsWith("Inline "));
    const inlineStandaloneStyles = await readComputedSnapshot(pageInlineOnly, inlineOnlyProbes);
    const inlineCoexistingStyles = Object.fromEntries(
      inlineOnlyProbes.map((p) => [p.label, forwardStyles[p.label]]),
    );
    expect(inlineStandaloneStyles).toEqual(inlineCoexistingStyles);

    // 2. 关键隔离断言：
    // - Static <details.toggle-block> 必须是 display: "block"，绝不被编辑态 toggle.css 的 display: "flex" 污染
    expect(
      forwardStyles["Static Toggle (<details> must be display:block, never flex)"].display,
    ).toBe("block");
    expect(forwardStyles["Full default Toggle (flex NodeView)"].display).toBe("flex");

    // - Inline Word H1 保持 Inline 紧凑比例（1.75em ≈ 25.67px），绝不被 Full Word H1 (26pt ≈ 34.67px) 污染
    const fullWordH1Px = Number.parseFloat(forwardStyles["Full Word H1 (26pt)"].fontSize);
    const inlineWordH1Px = Number.parseFloat(
      forwardStyles["Inline Word H1 (must keep inline compact scale, not 26pt)"].fontSize,
    );
    expect(fullWordH1Px).toBeGreaterThan(32);
    expect(inlineWordH1Px).toBeLessThan(28);

    // 3. 真实几何验证（闭环 H5）：静态 Callout 内多段落在 Flex 容器中必须纵向堆叠（p2.top >= p1.bottom），绝不横排挤压
    const p1Box = await pageForward.locator("#callout-p1").boundingBox();
    const p2Box = await pageForward.locator("#callout-p2").boundingBox();
    expect(p1Box).not.toBeNull();
    expect(p2Box).not.toBeNull();
    expect(p2Box!.y).toBeGreaterThanOrEqual(p1Box!.y + p1Box!.height - 1);
    expect(Math.abs(p2Box!.x - p1Box!.x)).toBeLessThan(2);

    // 4. 原生无 JS <details> 折叠验证：点击 <summary> 收起正文，再次点击展开
    const toggleBody = pageForward.locator("#static-toggle-body");
    await expect(toggleBody).toBeVisible();
    await pageForward.locator("#static-toggle > summary").click();
    await expect(toggleBody).toBeHidden();
    await pageForward.locator("#static-toggle > summary").click();
    await expect(toggleBody).toBeVisible();

    // 5. 宽表格横向滚动验证（红队 High-4）：1200px 宽表格在 .yaniv-prose .tableWrapper 内不被 max-width:100% 锁死
    const wideTableMetrics = await pageForward.evaluate(() => {
      const wrap = document.querySelector("#static-wide-table-wrap") as HTMLElement;
      return {
        clientWidth: wrap.clientWidth,
        scrollWidth: wrap.scrollWidth,
        overflowX: getComputedStyle(wrap).overflowX,
      };
    });
    expect(wideTableMetrics.overflowX).toBe("auto");
    expect(wideTableMetrics.scrollWidth).toBeGreaterThan(wideTableMetrics.clientWidth);

    await pageForward.close();
    await pageReverse.close();
    await pageInlineOnly.close();
    assertNoRuntimeErrors(errors, "css coexistence");
  });
});
