// @vitest-environment jsdom

/**
 * 静态与端到端黄金保真护栏（闭环 B4 / H5 / H6 / H7 / M5）：
 * 1. 版本化红队安全语料库（`sanitizerVectorCorpus.json`）逐条校验 `sanitizeYanivHtml`、`renderYanivContentAsync` 与 `toPortableHtml`；
 * 2. 全内置节点由真实 Tiptap `Editor`（`buildExtensions("full", notion + formatPainter)`）产出真实 `editor.getHTML()`，
 *    验证零内核 `<YanivContentView>`、`renderYanivContentAsync` 与 `toPortableHtml` 的写读 1:1 黄金结构保真度。
 */
import { Editor } from "@tiptap/core";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextTick, ref } from "vue";

import { buildExtensions } from "@/capabilities/buildExtensions";
import { resolveEditorProfile } from "@/core/runtime/resolveEditorProfile";
import { zhCN } from "@/locales/zh-CN";

import corpus from "./fixtures/sanitizerVectorCorpus.json";

import {
  YANIV_SANITIZE_POLICY_VERSION,
  YanivContentView,
  clearYanivContentCache,
  renderYanivContentAsync,
  sanitizeYanivHtml,
  toPortableHtml,
} from "./index";

const SAFE_INLINE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg+M+AAAADAQEAmeOZTQAAAABJRU5ErkJggg==";

export function auditCorpusAgainstSanitizer(sanitizeFn: (html: string) => string): string[] {
  const failures: string[] = [];

  for (const vec of corpus.maliciousVectors) {
    const out = sanitizeFn(vec.input);
    for (const forbidden of vec.mustNotContain) {
      if (out.includes(forbidden)) {
        failures.push(`[malicious:${vec.id}] 未拦截危险片段 "${forbidden}" => ${out}`);
      }
    }
    for (const expected of vec.mustContain) {
      if (!out.includes(expected)) {
        failures.push(`[malicious:${vec.id}] 误伤了应保留的安全内容 "${expected}" => ${out}`);
      }
    }
  }

  for (const vec of corpus.benignVectors) {
    const out = sanitizeFn(vec.input);
    for (const expected of vec.mustContain) {
      if (!out.includes(expected)) {
        failures.push(`[benign:${vec.id}] 丢失合法排版特征 "${expected}" => ${out}`);
      }
    }
  }

  return failures;
}

describe("sanitizerAndDisplayFidelity — 版本化安全清洗语料库与全内置节点黄金保真护栏", () => {
  beforeEach(() => {
    clearYanivContentCache();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("语料库版本与当前 YANIV_SANITIZE_POLICY_VERSION 严格对齐，且全量红队恶意/合法样本 100% 通过三端验证", async () => {
    expect(corpus.expectedPolicyVersion).toBe(YANIV_SANITIZE_POLICY_VERSION);
    expect(corpus.maliciousVectors.length).toBeGreaterThanOrEqual(10);

    // 1. 阶段 A 纯清洗验证 + 幂等性校验
    expect(auditCorpusAgainstSanitizer(sanitizeYanivHtml)).toEqual([]);
    for (const vec of [...corpus.maliciousVectors, ...corpus.benignVectors]) {
      const once = sanitizeYanivHtml(vec.input);
      expect(sanitizeYanivHtml(once), `向量 ${vec.id} 二次清洗必须逐字节幂等`).toBe(once);
    }

    // 2. 阶段 A+B+C 异步增强与 toPortableHtml 同样不得泄漏任何恶意载荷
    for (const vec of corpus.maliciousVectors) {
      const asyncHtml = await renderYanivContentAsync(vec.input);
      const portableWeb = toPortableHtml(vec.input, { target: "web-portable" }).html;
      const portableMp = toPortableHtml(vec.input, { target: "wechat-mp" }).html;

      for (const forbidden of vec.mustNotContain) {
        expect(asyncHtml, `async:${vec.id}`).not.toContain(forbidden);
        expect(portableWeb, `web-portable:${vec.id}`).not.toContain(forbidden);
        expect(portableMp, `wechat-mp:${vec.id}`).not.toContain(forbidden);
      }
      // 防御超大 <col span="..."> 等结构膨胀 DoS：单条测试向量的展开 HTML 长度严格受控
      expect(asyncHtml.length, `async-dos-bound:${vec.id}`).toBeLessThan(8000);
      expect(portableWeb.length, `portable-dos-bound:${vec.id}`).toBeLessThan(8000);
    }
  });

  it("护栏自检：当清洗器被削弱（如漏拦控制字符 javascript: 或漏剥伪造 .katex）时，语料审计器立即报错捕获", () => {
    const brokenSanitizer = (raw: string) => raw;
    const report = auditCorpusAgainstSanitizer(brokenSanitizer);
    expect(report.length).toBeGreaterThan(10);
    expect(report.some((line) => line.includes("mxss-svg-foreign-style"))).toBe(true);
    expect(report.some((line) => line.includes("url-backslash-open-redirect"))).toBe(true);
    expect(report.some((line) => line.includes("forged-katex-and-hljs-overlay"))).toBe(true);
  });

  it("写读黄金保真闭环：由真实 Tiptap Editor 全内置节点产出的 getHTML() 在 <YanivContentView> 与 toPortableHtml 中 100% 忠实呈现", async () => {
    const profile = resolveEditorProfile({
      preset: "notion",
      features: { formatPainter: true },
    });

    const extensions = await buildExtensions("full", {
      locale: zhCN,
      gates: profile.gates,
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
      mentionItems: () => [
        { id: "u-1", label: "Ada", href: "https://example.com/ada", type: "user" },
      ],
      officePaste: { onPasteFromOfficeWithImages: () => undefined },
      outline: { scrollParent: () => null, bindScrollParent: () => {} },
      aiConfig: () => undefined,
    });

    const hostEl = document.createElement("div");
    document.body.appendChild(hostEl);

    // 构造覆盖 Yaniv Editor 全量内置 Schema 节点与标记的黄金 ProseMirror JSON 文档
    const editor = new Editor({
      element: hostEl,
      extensions,
      content: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 1, textAlign: "center" },
            content: [{ type: "text", text: "全内置节点黄金保真总览" }],
          },
          {
            type: "paragraph",
            attrs: { lineHeight: "1.8" },
            content: [
              { type: "text", marks: [{ type: "bold" }], text: "粗体" },
              { type: "text", text: " " },
              {
                type: "text",
                marks: [{ type: "italic" }, { type: "underline" }],
                text: "斜体下划线",
              },
              { type: "text", text: " " },
              { type: "text", marks: [{ type: "strike" }], text: "删除线" },
              { type: "text", text: " H" },
              { type: "text", marks: [{ type: "subscript" }], text: "2" },
              { type: "text", text: "O X" },
              { type: "text", marks: [{ type: "superscript" }], text: "2" },
              { type: "text", text: " " },
              { type: "text", marks: [{ type: "code" }], text: "inlineCode()" },
              { type: "text", text: " " },
              {
                type: "text",
                marks: [
                  {
                    type: "textStyle",
                    attrs: { color: "#2563eb", fontSize: "18px", fontFamily: "Georgia" },
                  },
                ],
                text: "定制字体色号",
              },
              { type: "text", text: " " },
              {
                type: "text",
                marks: [{ type: "highlight", attrs: { color: "#fde68a" } }],
                text: "荧光标记",
              },
              { type: "text", text: " " },
              {
                type: "text",
                marks: [{ type: "link", attrs: { href: "https://yaniv.dev/spec" } }],
                text: "官方文档",
              },
              { type: "text", text: " " },
              {
                type: "mention",
                attrs: {
                  id: "u-1",
                  label: "Ada",
                  href: "https://example.com/ada",
                  mentionType: "user",
                },
              },
              { type: "text", text: " " },
              {
                type: "math",
                attrs: { latex: "E = mc^2", block: false },
              },
            ],
          },
          {
            type: "blockquote",
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: "引用段落与硬回车" },
                  { type: "hardBreak" },
                  { type: "text", text: "第二行" },
                ],
              },
            ],
          },
          {
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: true },
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "已完成门禁验收" }] },
                ],
              },
              {
                type: "taskItem",
                attrs: { checked: false },
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "待发布 npm 包" }] },
                ],
              },
            ],
          },
          {
            type: "callout",
            attrs: { icon: "🚀", color: "blue" },
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Callout 第一段标题" }] },
              {
                type: "paragraph",
                content: [{ type: "text", text: "Callout 第二段详细说明（纵向排列不挤压）" }],
              },
            ],
          },
          {
            type: "toggleBlock",
            attrs: { open: true },
            content: [
              { type: "paragraph", content: [{ type: "text", text: "折叠摘要标题" }] },
              { type: "paragraph", content: [{ type: "text", text: "折叠内部正文段落" }] },
            ],
          },
          {
            type: "columnLayout",
            attrs: { columns: 2 },
            content: [
              {
                type: "column",
                content: [{ type: "paragraph", content: [{ type: "text", text: "左栏内容" }] }],
              },
              {
                type: "column",
                content: [{ type: "paragraph", content: [{ type: "text", text: "右栏内容" }] }],
              },
            ],
          },
          {
            type: "codeBlock",
            attrs: { language: "typescript" },
            content: [{ type: "text", text: "export const GOLDEN_VERIFIED: boolean = true;" }],
          },
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableHeader",
                    attrs: { colwidth: [180] },
                    content: [{ type: "paragraph", content: [{ type: "text", text: "指标" }] }],
                  },
                  {
                    type: "tableHeader",
                    attrs: { colwidth: [240] },
                    content: [{ type: "paragraph", content: [{ type: "text", text: "结果" }] }],
                  },
                ],
              },
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableCell",
                    attrs: { colwidth: [180], backgroundColor: "#ecfdf5", textAlign: "center" },
                    content: [{ type: "paragraph", content: [{ type: "text", text: "保真率" }] }],
                  },
                  {
                    type: "tableCell",
                    attrs: { colwidth: [240] },
                    content: [{ type: "paragraph", content: [{ type: "text", text: "100%" }] }],
                  },
                ],
              },
            ],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: SAFE_INLINE_PNG,
                  alt: "黄金测试图",
                  width: 280,
                  height: 140,
                  align: "center",
                },
              },
            ],
          },
          {
            type: "video",
            attrs: {
              src: "https://example.com/demo-video.mp4",
              width: 480,
              height: 270,
              align: "right",
            },
          },
          {
            type: "embed",
            attrs: {
              url: "https://example.com/articles/architecture",
              title: "Yaniv 架构白皮书",
              description: "同构零内核展示设计详解",
              provider: "generic",
            },
          },
          { type: "horizontalRule" },
        ],
      },
    });

    const rawEditorHtml = editor.getHTML();
    editor.destroy();

    // 0. 同构纯数据 HAST 异步渲染结果（Tiptap DOMSerializer 在 jsdom 下输出 rgb()，验证色彩与字号完整保留）
    const isomorphicHtml = await renderYanivContentAsync(rawEditorHtml, {
      headingIdPrefix: "ye-gold-",
    });
    expect(isomorphicHtml).toMatch(/color:\s*(?:#2563eb|rgb\(37,\s*99,\s*235\))/);
    expect(isomorphicHtml).toContain("font-size: 18px");
    expect(isomorphicHtml).toMatch(/background-color:\s*(?:#fde68a|rgb\(253,\s*230,\s*138\))/);
    expect(isomorphicHtml).toMatch(/background-color:\s*(?:#ecfdf5|rgb\(236,\s*253,\s*245\))/);

    // 1. 挂载真实 <YanivContentView> 验证全节点 DOM 结构与阶段 C 异步增强（KaTeX + lowlight）
    const viewWrapper = mount(YanivContentView, {
      attachTo: document.body,
      props: {
        content: rawEditorHtml,
        appearance: "shadcn",
        headingIdPrefix: "ye-gold-",
      },
    });

    await flushPromises();
    await nextTick();
    // 等待异步按需加载 katex 与 lowlight 完成
    for (let i = 0; i < 20; i += 1) {
      if (
        viewWrapper.html().includes('class="katex"') &&
        viewWrapper.html().includes("hljs-keyword")
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
      await flushPromises();
    }

    const renderedHtml = viewWrapper.html();
    expect(viewWrapper.find("h1").attributes("id")).toMatch(/^ye-gold-/);
    expect(renderedHtml).toContain("text-align: center");
    expect(renderedHtml).toContain("line-height: 1.8");
    expect(renderedHtml).toContain("<strong>粗体</strong>");
    expect(renderedHtml).toContain("<sub>2</sub>");
    expect(renderedHtml).toContain("<sup>2</sup>");
    expect(renderedHtml).toContain("font-size: 18px");
    expect(viewWrapper.find('a.mention-pill[href="https://example.com/ada"]').text()).toBe("@Ada");
    expect(viewWrapper.findAll('input[type="checkbox"][disabled]')).toHaveLength(2);
    expect(viewWrapper.find(".callout-block__icon").text()).toBe("🚀");
    expect(viewWrapper.findAll(".callout-block__body p")).toHaveLength(2);
    expect(
      viewWrapper.find("details.toggle-block[open] summary.toggle-block__summary").text(),
    ).toBe("折叠摘要标题");
    expect(viewWrapper.findAll('[data-type="column"]')).toHaveLength(2);
    expect(renderedHtml).toContain("hljs-keyword");
    expect(renderedHtml).toContain('class="katex"');
    expect(viewWrapper.find(".tableWrapper table colgroup").exists()).toBe(true);
    expect(renderedHtml).toMatch(/background-color:\s*(?:#ecfdf5|rgb\(236,\s*253,\s*245\))/);
    const imgEl = viewWrapper.find('img[alt="黄金测试图"]');
    expect(imgEl.exists()).toBe(true);
    expect(imgEl.attributes("style")).toContain("width: 280px");
    expect(imgEl.attributes("style")).toContain("height: 140px");
    expect(imgEl.attributes("data-align")).toBe("center");
    const videoEl = viewWrapper.find('video[src="https://example.com/demo-video.mp4"]');
    expect(videoEl.exists()).toBe(true);
    expect(videoEl.attributes("data-align")).toBe("right");
    expect(viewWrapper.find(".embed-block__bookmark").text()).toContain("Yaniv 架构白皮书");
    expect(viewWrapper.find("hr").exists()).toBe(true);

    viewWrapper.unmount();

    // 2. 验证同一份真实 editor.getHTML() 在 toPortableHtml 双目标下的样式保留与损失诊断完整性
    const webPortable = toPortableHtml(rawEditorHtml, { target: "web-portable" });
    expect(webPortable.html).toContain("width: 280px");
    expect(webPortable.html).toContain("height: 140px");
    expect(webPortable.html).toMatch(/background-color:\s*(?:#ecfdf5|rgb\(236,\s*253,\s*245\))/);
    expect(webPortable.html).toContain("<details");

    const wechatPortable = toPortableHtml(rawEditorHtml, { target: "wechat-mp" });
    expect(wechatPortable.html).not.toContain("<details");
    expect(wechatPortable.html).not.toContain("<video");
    expect(wechatPortable.html).not.toContain("<input");
    const mpWarningCodes = wechatPortable.warnings.map((w) => w.code);
    expect(mpWarningCodes).toContain("toggle-flattened");
    expect(mpWarningCodes).toContain("video-downgraded-to-card");
    expect(mpWarningCodes).toContain("checkbox-replaced-with-glyph");
  });
});
