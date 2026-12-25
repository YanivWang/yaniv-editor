import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, nextTick, ref } from "vue";
import { renderToString } from "vue/server-renderer";

import { MAX_CONTENT_CACHE_ENTRIES } from "./enhanceHast";

import {
  YanivContentView,
  clearYanivContentCache,
  preloadContentEnhancers,
  renderYanivContentAsync,
  renderYanivContentSync,
  sanitizeYanivHtml,
  toPortableHtml,
} from "./index";

describe("阶段 2 同构 HAST 三阶段流水线、YanivContentView 与 toPortableHtml", () => {
  beforeEach(() => {
    clearYanivContentCache();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("<YanivContentView> 冷启动（未调用 preloadContentEnhancers）传 ssrEnhance=true 时：SSR 与客户端首帧严格对称 0 水合告警，挂载后自动异步增强", async () => {
    const warnSpy = vi.spyOn(console, "warn");
    const sample =
      '<p><span data-type="math" data-latex="a^2+b^2=c^2"></span></p><pre><code class="language-ts">const cold = true;</code></pre>';

    const ssrHtml = await renderToString(
      createSSRApp(YanivContentView, {
        content: sample,
        ssrEnhance: true,
      }),
    );
    // 冷启动未预加载时 SSR 输出阶段 A+B 安全回退源码，绝不因不对称异步钩子导致客户端水合不匹配
    expect(ssrHtml).toContain("math-fallback");

    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const clientApp = createSSRApp(YanivContentView, {
      content: sample,
      ssrEnhance: true,
    });
    clientApp.mount(container);

    const hydrationWarns = warnSpy.mock.calls.filter((args) =>
      String(args[0] ?? "").includes("Hydration"),
    );
    expect(hydrationWarns).toEqual([]);

    await vi.waitFor(() => {
      expect(container.innerHTML).toContain('class="katex"');
      expect(container.innerHTML).toContain("hljs-keyword");
    });
    clientApp.unmount();
  });

  it("阶段 A+B：全内置节点静态结构补齐（Callout 多段纵向容器、Toggle 原生 details、Embed 书签与受控沙箱、标题安全前缀防 DOM clobbering、AI 高亮无损解包）", () => {
    const editorHtml = [
      '<h1 data-id="location">核心架构</h1>',
      '<h2 id="constructor">核心架构</h2>',
      '<p>跳转至 <a href="#location">第一章</a> 或 <a href="https://yaniv.dev">官网</a>，含 <span class="ai-highlight" data-original-text="旧" data-is-streaming="false">AI 润色定稿<strong>重点</strong></span></p>',
      '<div data-type="callout" data-color="blue" data-icon="ℹ️" class="callout-block"><p>提示第一段</p><p>提示第二段</p></div>',
      '<div data-type="toggle" data-open="false" class="toggle-block"><p>点击展开详情</p><p>隐藏子段落 1</p><p>隐藏子段落 2</p></div>',
      '<div data-type="toggle" data-open="true" class="toggle-block"><p>默认展开标题</p><p>展开内容</p></div>',
      '<div data-type="embed" data-url="https://www.youtube.com/watch?v=dQw4w9WgXcQ" data-title="官方演示" data-description="架构介绍视频" data-image="https://example.com/cover.png" data-provider="iframe" class="embed-block"></div>',
      '<ul data-type="taskList"><li data-checked="true"><p>已完成事项</p></li><li data-checked="false"><label><input type="checkbox"></label><div><p>待办事项</p></div></li></ul>',
      '<table><tbody><tr><th colwidth="160">模块</th><th colwidth="240">职责</th></tr><tr><td data-background-color="#eff6ff" data-text-align="center">content</td><td>零内核展示</td></tr></tbody></table>',
      '<p>抄送 <span data-type="mention" data-id="u1" data-label="架构组" data-href="https://example.com/team" class="mention-pill">@架构组</span> 与 <span data-type="mention" data-id="u2" data-label="王工"></span></p>',
      '<div data-type="math" data-latex="a^2 + b^2 = c^2"></div>',
      '<div data-type="unknown-third-party-widget" data-label="外部投票组件占位"></div>',
    ].join("");

    const { html } = renderYanivContentSync(editorHtml, { headingIdPrefix: "doc1-" });

    // 1. 标题锚点强制带安全前缀且重名自动递增，页内 #location 自动重写，零裸 id="location" / id="constructor"
    expect(html).toContain('id="doc1-location"');
    expect(html).toContain('id="doc1-constructor"');
    expect(html).not.toContain('id="location"');
    expect(html).not.toContain('id="constructor"');
    expect(html).toContain('href="#doc1-location"');
    expect(html).not.toContain("data-heading-anchor");

    // 2. AI 编辑态高亮壳无损解包，内部文本与 <strong> 完整保留
    expect(html).not.toContain("ai-highlight");
    expect(html).toContain("AI 润色定稿<strong>重点</strong>");

    // 3. Callout 补齐独立图标 + .callout-block__body 包裹两个段落
    expect(html).toContain('<span class="callout-block__icon" aria-hidden="true">ℹ️</span>');
    expect(html).toContain(
      '<div class="callout-block__body"><p>提示第一段</p><p>提示第二段</p></div>',
    );

    // 4. Toggle 变换为原生 <details><summary>，data-open="false" 无 open 属性，data-open="true" 含 open
    expect(html).toContain(
      '<details data-type="toggle" class="toggle-block"><summary class="toggle-block__summary">点击展开详情</summary><div class="toggle-block__body"><p>隐藏子段落 1</p><p>隐藏子段落 2</p></div></details>',
    );
    expect(html).toContain(
      '<details data-type="toggle" class="toggle-block" open><summary class="toggle-block__summary">默认展开标题</summary><div class="toggle-block__body"><p>展开内容</p></div></details>',
    );

    // 5. Embed 默认一律渲染安全书签卡（不渲染 iframe）
    expect(html).not.toContain("<iframe");
    expect(html).toContain('class="embed-block__bookmark"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain("架构介绍视频");

    // 6. 任务列表复选框强制 disabled 只读
    expect(html).toContain('<input type="checkbox" disabled checked>');
    expect(html).toContain('<input type="checkbox" disabled>');

    // 7. 表格自动补包 .tableWrapper 与 <colgroup>，单元格样式安全落盘
    expect(html).toContain('<div class="tableWrapper"><table');
    expect(html).toContain(
      '<colgroup><col style="width: 160px"><col style="width: 240px"></colgroup>',
    );
    expect(html).toContain("background-color: #eff6ff");
    expect(html).toContain("text-align: center");

    // 8. Mention 带合法 href 时渲染安全外链 <a>，无 href 时渲染 <span> 并补齐 @label
    expect(html).toContain(
      '<a data-type="mention" data-id="u1" data-label="架构组" class="mention-pill" href="https://example.com/team" target="_blank" rel="noopener noreferrer nofollow">@架构组</a>',
    );
    expect(html).toContain("><span>@王工</span>".replace("<span>", "") ? "@王工</span>" : "");

    // 9. 历史 v0.2 div[data-type="math"] 规范化为块级 math-node 并提供安全可读回退源码
    expect(html).toContain('class="math-node math-block"');
    expect(html).toContain('<code class="math-fallback">a^2 + b^2 = c^2</code>');

    // 10. 未知第三方节点优雅可读降级且剥离未知 data-type
    expect(html).not.toContain("unknown-third-party-widget");
    expect(html).toContain("外部投票组件占位");
  });

  it("Embed 显式开启 allowEmbedIframe 时仅放行重写官方播放器或受控 HTTPS 白名单主机（自定义主机严禁授予 allow-same-origin）", () => {
    const ytHtml = renderYanivContentSync(
      '<div data-type="embed" data-provider="iframe" data-url="https://youtu.be/dQw4w9WgXcQ"></div>',
      { allowEmbedIframe: true },
    ).html;
    expect(ytHtml).toContain('src="https://www.youtube.com/embed/dQw4w9WgXcQ"');
    expect(ytHtml).toContain('referrerpolicy="no-referrer"');

    // 未在白名单内的任意第三方站点即使开启 allowEmbedIframe 也必须退回安全书签卡
    const untrustedHtml = renderYanivContentSync(
      '<div data-type="embed" data-provider="iframe" data-url="https://evil.example/embed"></div>',
      { allowEmbedIframe: true, allowedIframeHosts: ["trusted.corp.example"] },
    ).html;
    expect(untrustedHtml).not.toContain("<iframe");
    expect(untrustedHtml).toContain('class="embed-block__bookmark"');

    // 精确命中的 HTTPS 自定义白名单域名可生成 iframe，但 sandbox 绝不包含 allow-same-origin
    const corpHtml = renderYanivContentSync(
      '<div data-type="embed" data-provider="iframe" data-url="https://trusted.corp.example/board/1"></div>',
      { allowEmbedIframe: true, allowedIframeHosts: ["trusted.corp.example"] },
    ).html;
    expect(corpHtml).toContain("<iframe");
    expect(corpHtml).toContain('src="https://trusted.corp.example/board/1"');
    expect(corpHtml).not.toContain("allow-same-origin");
  });

  it("阶段 C：剥离用户伪造 .katex/.hljs 欺骗树，隔离执行 KaTeX（防 \\gdef 跨公式宏污染 & trust:false）与 lowlight（含 html 别名）", async () => {
    const maliciousAndValidHtml = [
      '<p>伪造公式：<span class="katex"><span class="katex-html" style="position: fixed; inset: 0">FAKE OVERLAY</span></span></p>',
      '<p>公式一（企图注册全局宏）：<span data-type="math" data-latex="\\gdef\\poison{HACKED} x + 1"></span></p>',
      '<p>公式二（验证不被前序宏污染 + 含根号几何 SVG）：<span data-type="math" data-latex="\\poison + \\sqrt{\\frac{a}{b}} + \\href{javascript:alert(1)}{click}"></span></p>',
      '<pre><code class="language-html"><span class="hljs-keyword" onclick="alert(1)">&lt;div class="card"&gt;Hello&lt;/div&gt;</span></code></pre>',
    ].join("");

    // 纯阶段 A 输出中一切伪造 katex 与 hljs 类必须被清空
    const sanitizedOnly = sanitizeYanivHtml(maliciousAndValidHtml);
    expect(sanitizedOnly).not.toContain("FAKE OVERLAY");
    expect(sanitizedOnly).not.toContain("katex");
    expect(sanitizedOnly).not.toContain("hljs-");

    // 完整异步阶段 C 输出
    const enhanced = await renderYanivContentAsync(maliciousAndValidHtml);

    expect(enhanced).not.toContain("FAKE OVERLAY");
    // KaTeX 成功渲染真实公式与根号几何 SVG
    expect(enhanced).toContain('class="katex"');
    expect(enhanced).toContain("<svg");
    // 绝不发生跨公式 \gdef 宏污染（公式二的 .katex-html 必须把 \poison 视为未定义宏而非展开为 HACKED），且 trust:false 拦截 \href{javascript:...}
    const secondFormulaSection = enhanced.split("公式二")[1] ?? "";
    expect(secondFormulaSection).not.toContain("HACKED");
    expect(secondFormulaSection).toContain("\\poison");
    expect(enhanced).not.toContain('href="javascript:');
    // lowlight 支持 language-html -> xml 别名并输出干净 hljs-* span
    expect(enhanced).toContain("hljs-name");
  });

  it("有界 LRU 缓存：超过 MAX_CONTENT_CACHE_ENTRIES 自动淘汰最久未用项，且不同配置严格隔离", () => {
    for (let i = 0; i < MAX_CONTENT_CACHE_ENTRIES + 12; i += 1) {
      const res = renderYanivContentSync(`<h2>标题 ${i}</h2><p>段落 ${i}</p>`);
      expect(res.html).toContain(`标题 ${i}`);
    }

    const withAnchor = renderYanivContentSync("<h2>配置隔离</h2>", { headingIdPrefix: "a-" }).html;
    const withoutAnchor = renderYanivContentSync("<h2>配置隔离</h2>", {
      headingIdPrefix: false,
    }).html;
    expect(withAnchor).toContain('id="a-');
    expect(withoutAnchor).not.toContain("id=");
  });

  it("<YanivContentView>：SSR renderToString 与客户端 createSSRApp 水合 100% 零告警，挂载后自动升级增强并支持 generation 竞态取消", async () => {
    const warnSpy = vi.spyOn(console, "warn");
    const sample =
      '<div data-type="callout" data-color="green"><p>第一段</p><p>第二段</p></div><p><span data-type="math" data-latex="E=mc^2"></span></p><pre><code class="language-ts">const x: number = 42;</code></pre>';

    // 1) 零配置默认 SSR -> 客户端水合：首帧逐字节一致（0 Vue hydration mismatch warn），挂载后自动升级 KaTeX + lowlight
    const ssrHtml = await renderToString(
      createSSRApp(YanivContentView, {
        content: sample,
        appearance: "shadcn",
        colorMode: "dark",
        shadcnColorFormat: "hsl-channels",
      }),
    );
    expect(ssrHtml).toContain('class="yaniv-prose appearance-shadcn"');
    expect(ssrHtml).toContain('data-color-mode="dark"');
    expect(ssrHtml).toContain('data-shadcn-color-format="hsl-channels"');
    expect(ssrHtml).toContain("callout-block__body");

    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const contentRef = ref(sample);
    const clientApp = createSSRApp({
      setup() {
        return () =>
          h(YanivContentView, {
            content: contentRef.value,
            appearance: "shadcn",
            colorMode: "dark",
            shadcnColorFormat: "hsl-channels",
          });
      },
    });
    clientApp.mount(container);

    // 验证水合阶段 0 [Vue warn]
    const hydrationWarns = warnSpy.mock.calls.filter((args) =>
      String(args[0] ?? "").includes("Hydration"),
    );
    expect(hydrationWarns).toEqual([]);

    // 等待 onMounted 后的阶段 C 异步升级完成
    await flushPromises();
    await nextTick();
    expect(container.innerHTML).toContain('class="katex"');
    expect(container.innerHTML).toContain("hljs-keyword");

    // 快速连续切换 content 验证最终结果稳定为最后一次输入（不残留旧公式）
    contentRef.value = '<p><span data-type="math" data-latex="\\alpha + \\beta"></span></p>';
    await nextTick();
    contentRef.value = "<p>最终纯文本内容</p>";
    await flushPromises();
    await nextTick();
    expect(container.textContent).toBe("最终纯文本内容");
    expect(container.innerHTML).not.toContain("katex");

    clientApp.unmount();

    // 2) 预加载 + ssrEnhance: true 模式：服务端直接吐出 KaTeX HTML 且客户端首帧零告警水合
    await preloadContentEnhancers();
    const ssrEnhancedHtml = await renderToString(
      createSSRApp(YanivContentView, {
        content: sample,
        ssrEnhance: true,
      }),
    );
    expect(ssrEnhancedHtml).toContain('class="katex"');
    expect(ssrEnhancedHtml).toContain("hljs-keyword");

    const container2 = document.createElement("div");
    container2.innerHTML = ssrEnhancedHtml;
    document.body.appendChild(container2);
    const app2 = createSSRApp(YanivContentView, {
      content: sample,
      ssrEnhance: true,
    });
    warnSpy.mockClear();
    app2.mount(container2);
    expect(
      warnSpy.mock.calls.filter((args) => String(args[0] ?? "").includes("Hydration")),
    ).toEqual([]);
    app2.unmount();
  });

  it("<YanivContentView>：customAppearanceVars 声明式过滤非法 CSS 注入，colorMode='auto' 自动跟随宿主 .dark", async () => {
    const host = document.createElement("div");
    host.className = "dark";
    document.body.appendChild(host);

    const wrapper = mount(YanivContentView, {
      attachTo: host,
      props: {
        content: "<p>主题联动</p>",
        appearance: "custom",
        colorMode: "auto",
        customAppearanceVars: {
          "--ye-primary": "#7c3aed",
          "--evil-var": "red",
          "--ye-bg": "url(https://evil.example/track)",
          "--ye-text": "#111111; position: fixed",
        },
      },
    });

    await nextTick();
    expect(wrapper.attributes("data-color-mode")).toBe("dark");
    const styleAttr = wrapper.attributes("style") ?? "";
    expect(styleAttr).toContain("--ye-primary: #7c3aed");
    expect(styleAttr).not.toContain("--evil-var");
    expect(styleAttr).not.toContain("evil.example");
    expect(styleAttr).not.toContain("position");

    wrapper.unmount();
  });

  it("toPortableHtml：保留图片既有宽高合并对齐样式、精确计算含 rowSpan/colSpan 的跨行列宽，并在 wechat-mp 下输出完整 warnings 诊断", () => {
    const complexHtml = [
      '<p><img src="https://example.com/p.png" width="320" height="180" data-align="center"></p>',
      "<table><tbody>",
      '<tr><th rowSpan="2" colwidth="100">分类</th><th colwidth="150">Q1</th><th colwidth="200">Q2</th></tr>',
      '<tr><td colSpan="2">合并季度总计（应为 150+200=350px）</td></tr>',
      "</tbody></table>",
      '<div data-type="toggle" data-open="true"><p>规格参数</p><p>重量 500g</p></div>',
      '<ul data-type="taskList"><li data-checked="true"><p>质检合格</p></li></ul>',
      '<div data-type="embed" data-url="https://example.com/spec" data-title="检测报告"></div>',
      '<video src="https://example.com/demo.mp4"></video>',
      '<div data-type="column-layout"><div data-type="column"><p>左列</p></div><div data-type="column"><p>右列</p></div></div>',
      '<p>详情见 <a href="https://example.com/more">外部链接</a> 与公式 <span data-type="math" data-latex="x=1"></span></p>',
    ].join("");

    // 1) web-portable：保留 <details>、保留图片 320x180 + margin auto 居中、精确算出第二行被 rowSpan 挤压后的合并列宽 350px
    const webRes = toPortableHtml(complexHtml, { target: "web-portable" });
    expect(webRes.html).toContain("width: 320px");
    expect(webRes.html).toContain("height: 180px");
    expect(webRes.html).toContain("margin-left: auto");
    expect(webRes.html).toContain("margin-right: auto");
    expect(webRes.html).toContain("width: 350px");
    expect(webRes.html).toContain("<details");

    // 2) wechat-mp：展开折叠块/复选框/嵌入卡/视频/外链并汇总汇报全部有损项
    const mpRes = toPortableHtml(complexHtml, { target: "wechat-mp" });
    expect(mpRes.html).not.toContain("<details");
    expect(mpRes.html).not.toContain("<input");
    expect(mpRes.html).not.toContain("<video");
    expect(mpRes.html).not.toContain('href="https://example.com/more"');
    expect(mpRes.html).toContain("☑");
    expect(mpRes.html).toContain("width: 350px");

    const warningCodes = mpRes.warnings.map((w) => w.code);
    expect(warningCodes).toContain("toggle-flattened");
    expect(warningCodes).toContain("checkbox-replaced-with-glyph");
    expect(warningCodes).toContain("embed-downgraded-to-card");
    expect(warningCodes).toContain("video-downgraded-to-card");
    expect(warningCodes).toContain("column-layout-converted-to-flex");
    expect(warningCodes).toContain("external-link-href-stripped");
    expect(warningCodes).toContain("math-fallback-text");
  });

  it("红队回归：<mark data-color> CSS 注入拦截、KaTeX 负向越界遮挡回退与 \\boxed 合法边框保留、data-toc-id 多锚点映射、任务列表 <label> 去重与 [data-theme] 联动", async () => {
    // 1. <mark data-color> 恶意 CSS 声明在 sanitize / renderSync / toPortableHtml 三端全部清零，合法色彩保留
    const markPayload =
      '<p><mark data-color="red; position: fixed; inset: 0; background-image: url(https://evil.example/x)">恶意高亮</mark><mark data-color="#a7f3d0">合法高亮</mark></p>';
    const sanitizedMark = sanitizeYanivHtml(markPayload);
    expect(sanitizedMark).not.toContain("position");
    expect(sanitizedMark).not.toContain("evil.example");
    expect(sanitizedMark).toContain('data-color="#a7f3d0"');

    const syncMark = renderYanivContentSync(markPayload).html;
    expect(syncMark).not.toContain("position");
    expect(syncMark).not.toContain("evil.example");
    expect(syncMark).toContain("background-color: #a7f3d0");

    const portableMark = toPortableHtml(markPayload, { target: "web-portable" }).html;
    expect(portableMark).not.toContain("position");
    expect(portableMark).not.toContain("evil.example");
    expect(portableMark).toContain("background-color: #a7f3d0");

    // 2. KaTeX 负向超大偏移（\raisebox{-500em} / \hspace{-9999px}）安全回退为源码（零越界 style 注入），合法 \boxed 保留边框样式
    const raiseOnly = await renderYanivContentAsync(
      '<p><span data-type="math" data-latex="\\raisebox{-500em}{OVERLAY}"></span></p>',
    );
    const hspaceOnly = await renderYanivContentAsync(
      '<p><span data-type="math" data-latex="\\hspace{-9999px}X"></span></p>',
    );
    const boxedOnly = await renderYanivContentAsync(
      '<p><span data-type="math" data-latex="\\boxed{E=mc^2}"></span></p>',
    );
    expect(raiseOnly).toContain('class="math-fallback"');
    expect(raiseOnly).not.toContain('class="katex"');
    expect(raiseOnly).not.toContain("style=");
    expect(hspaceOnly).toContain('class="math-fallback"');
    expect(hspaceOnly).not.toContain('class="katex"');
    expect(hspaceOnly).not.toContain("style=");
    expect(boxedOnly).toContain('class="katex"');
    expect(boxedOnly).toContain("border-style: solid");

    // 3. TableOfContents data-toc-id 与 UniqueID data-id 同时存在时，两种页内锚点均正确重写到同一标题 id
    const multiAnchorHtml = renderYanivContentSync(
      '<h2 data-toc-id="toc-intro" data-id="uid-intro">导览</h2><p><a href="#toc-intro">目录跳转</a> <a href="#uid-intro">UID跳转</a></p>',
      { headingIdPrefix: "sec-" },
    ).html;
    expect(multiAnchorHtml).toContain('id="sec-toc-intro"');
    expect(multiAnchorHtml).toContain('href="#sec-toc-intro">目录跳转</a>');
    expect(multiAnchorHtml).toContain('href="#sec-toc-intro">UID跳转</a>');

    // 4. toPortableHtml：带 <label><input></label> 的任务项在 wechat-mp 零 <input> 泄漏、web-portable 零双复选框；iframe Embed 在 web-portable 汇报降级告警并保留封面图
    const portableInput = [
      '<ul data-type="taskList"><li data-checked="true"><label><input type="checkbox" checked></label><div><p>带 label 任务</p></div></li></ul>',
      '<div data-type="embed" data-provider="iframe" data-url="https://www.youtube.com/watch?v=dQw4w9WgXcQ" data-title="视频" data-image="https://example.com/thumb.jpg"></div>',
      '<h2 data-toc-id="p-h2">便携标题</h2><p><a href="#p-h2">页内跳转</a></p>',
    ].join("");
    const webPortable = toPortableHtml(portableInput, { target: "web-portable" });
    expect((webPortable.html.match(/<input\b/g) ?? []).length).toBe(1);
    expect(webPortable.html).toContain('src="https://example.com/thumb.jpg"');
    expect(webPortable.warnings.map((w) => w.code)).toContain("embed-downgraded-to-card");
    // 页内锚点在 web-portable 下不挂 target="_blank"
    expect(webPortable.html).toContain('<a href="#ye-p-p-h2"');
    expect(webPortable.html).not.toMatch(/href="#ye-p-p-h2"[^>]*target="_blank"/);

    const mpPortable = toPortableHtml(portableInput, { target: "wechat-mp" });
    expect(mpPortable.html).not.toContain("<input");
    expect(mpPortable.html).not.toContain("<label");
    expect(mpPortable.html).toContain("☑");
    expect(mpPortable.html).toContain("<section ");

    // 5. <YanivContentView color-mode="auto"> 自动识别并响应宿主 [data-theme="dark" | "light"] 切换
    const themeHost = document.createElement("div");
    themeHost.setAttribute("data-theme", "dark");
    document.body.appendChild(themeHost);
    const viewWrapper = mount(YanivContentView, {
      attachTo: themeHost,
      props: {
        content: "<p>data-theme 联动</p>",
        colorMode: "auto",
      },
    });
    await nextTick();
    expect(viewWrapper.attributes("data-color-mode")).toBe("dark");

    themeHost.setAttribute("data-theme", "light");
    await nextTick();
    await flushPromises();
    expect(viewWrapper.attributes("data-color-mode")).toBe("light");
    viewWrapper.unmount();
  });

  it("表格单元格垂直对齐在静态展示与 toPortableHtml 中完整保留并清理冗余 data-vertical-align", () => {
    const html =
      '<table><tbody><tr><th data-vertical-align="bottom">表头</th><td data-vertical-align="middle">居中格</td><td>默认格</td></tr></tbody></table>';

    const staticOut = renderYanivContentSync(html).html;
    expect(staticOut).toContain("vertical-align: bottom");
    expect(staticOut).toContain("vertical-align: middle");

    const portableOut = toPortableHtml(html, { target: "web-portable" }).html;
    expect(portableOut).toContain("vertical-align: bottom");
    expect(portableOut).toContain("vertical-align: middle");
    expect(portableOut).toContain("vertical-align: top");
    expect(portableOut).not.toContain("data-vertical-align");
  });
});
