// @vitest-environment jsdom

import { Editor, type Extensions } from "@tiptap/core";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { redo, undo } from "@tiptap/pm/history";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import { MarkdownPaste } from "@/extensions/markdownPaste";
import { MaxLengthGuard } from "@/extensions/maxLengthGuard";
import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";

import { OfficePaste, type LargePasteOutcome } from "./index";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

let editor: Editor | null = null;

function createClipboardPasteEvent(payload: {
  html?: string;
  plainText?: string;
  files?: File[];
}): ClipboardEvent {
  const ev = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  const files = payload.files ?? [];
  const clipboardData = {
    getData: (type: string) => {
      if (type === "text/html") return payload.html ?? "";
      if (type === "text/plain") return payload.plainText ?? "";
      return "";
    },
    files,
    items: files.map((f) => ({ kind: "file", type: f.type })),
    types: [payload.html ? "text/html" : "", payload.plainText ? "text/plain" : ""].filter(Boolean),
  };
  Object.defineProperty(ev, "clipboardData", { value: clipboardData });
  return ev;
}

function buildLargeOfficeHtml(paragraphCount = 40): string {
  const paragraphs = Array.from(
    { length: paragraphCount },
    (_, i) =>
      `<p class="MsoNormal">第 ${i + 1} 段企业级超长文档正文内容，用于验证时间片解析与单步原子撤销。</p>`,
  ).join("");
  const mergedTable = [
    "<table><tbody>",
    '<tr><th rowspan="2">跨行表头A</th><th colspan="2">跨列表头BC</th></tr>',
    "<tr><td>单元格B2</td><td>单元格C2</td></tr>",
    "</tbody></table>",
  ].join("");
  const nestedList =
    "<ul><li>外层列表一<ul><li>嵌套子项1-1</li><li>嵌套子项1-2</li></ul></li><li>外层列表二</li></ul>";
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><body><div class="WordSection1">${paragraphs}${mergedTable}${nestedList}</div></body></html>`;
}

function mountEditorHost(options?: {
  content?: string;
  threshold?: number;
  minChunkDelayMs?: number;
  maxLength?: number;
  withMarkdownPaste?: boolean;
  onSettled?: (outcome: LargePasteOutcome) => void;
}) {
  const root = document.createElement("div");
  root.className = EDITOR_ROOT_CLASS;
  const portal = document.createElement("div");
  portal.className = OVERLAY_PORTAL_CLASS;
  const host = document.createElement("div");
  root.append(portal, host);
  document.body.append(root);

  const extensions: Extensions = [
    StarterKit,
    Table.configure({ resizable: false }),
    TableRow,
    TableHeaderWithBackground,
    TableCellWithBackground,
    OfficePaste.configure({
      largePasteThresholdChars: options?.threshold ?? 1024,
      largePasteSliceBudgetMs: 12,
      largePasteMinChunkDelayMs: options?.minChunkDelayMs ?? 0,
      getLocaleText: (k) => k,
      onLargePasteSettled: options?.onSettled,
    }),
  ];
  if (options?.withMarkdownPaste) {
    extensions.push(MarkdownPaste.configure({ getConfig: () => true }));
  }
  if (typeof options?.maxLength === "number") {
    extensions.push(MaxLengthGuard.configure({ getMaxLength: () => options.maxLength }));
  }

  editor = new Editor({
    element: host,
    extensions,
    content: options?.content ?? "<p>初始基线段落</p>",
  });
  return { editor, root, portal };
}

function dispatchDomPaste(ed: Editor, ev: ClipboardEvent): boolean {
  let handled = false;
  ed.view.someProp("handleDOMEvents", (handlers) => {
    if (handlers.paste?.(ed.view, ev)) {
      handled = true;
      return true;
    }
    return false;
  });
  return handled;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

describe("超长粘贴前置拦截、后台时间片解析与单事务原子提交（B8/B9/M2）", () => {
  it("后台分片总耗时 > 550ms（跨过 newGroupDelay=500ms）后唯一事务原子提交，1 次 Undo 100% 撤回、1 次 Redo 100% 重做，且保真跨行合并表格与嵌套列表", async () => {
    let resolveSettled!: (outcome: LargePasteOutcome) => void;
    const settledPromise = new Promise<LargePasteOutcome>((r) => {
      resolveSettled = r;
    });

    const { editor: ed, portal } = mountEditorHost({
      content: "<p>粘贴前正文</p>",
      threshold: 1024,
      // 至少 4 个时间片 * 160ms > 640ms，稳定跨过 prosemirror-history newGroupDelay=500ms
      minChunkDelayMs: 160,
      onSettled: resolveSettled,
    });

    // 模拟粘贴前正常打字并定格粘贴前快照
    ed.view.dispatch(ed.state.tr.insertText("尾缀", ed.state.doc.content.size - 1));
    const beforePasteJson = ed.getJSON();
    const onUpdate = vi.fn();
    ed.on("update", onUpdate);

    const largeHtml = buildLargeOfficeHtml(48);
    const ev = createClipboardPasteEvent({ html: largeHtml, plainText: "fallback" });

    const syncStart = performance.now();
    const intercepted = dispatchDomPaste(ed, ev);
    const syncDuration = performance.now() - syncStart;

    expect(intercepted).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    expect(syncDuration).toBeLessThan(80);

    // 进度浮层已挂在实例 overlayPortal 内（不落到 document.body）
    expect(portal.querySelector("[data-ye-large-paste-progress]")).not.toBeNull();
    // 后台解析尚未完成前：文档 0 写入、宿主 0 残缺 update 事件
    expect(onUpdate).toHaveBeenCalledTimes(0);

    const outcome = await settledPromise;
    expect(outcome.status).toBe("committed");
    expect(outcome.elapsedMs).toBeGreaterThanOrEqual(550);
    expect(outcome.chunksProcessed).toBeGreaterThanOrEqual(2);
    // 全程仅触发唯一 1 次宿主 update，且进度浮层自动清理
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(portal.querySelector("[data-ye-large-paste-progress]")).toBeNull();

    const pastedHtml = ed.getHTML();
    expect(pastedHtml).toContain("第 1 段企业级超长文档正文内容");
    expect(pastedHtml).toContain("第 48 段企业级超长文档正文内容");
    expect(pastedHtml).toContain('rowspan="2"');
    expect(pastedHtml).toContain('colspan="2"');
    expect(pastedHtml).toContain("嵌套子项1-1");
    expect(pastedHtml).toContain("嵌套子项1-2");
    const afterPasteJson = ed.getJSON();

    // 粘贴后紧随继续打字，验证后置 closeHistory 封口
    ed.view.dispatch(ed.state.tr.insertText("后续追加"));
    expect(ed.getText()).toContain("后续追加");

    // 第 1 次 Undo：仅撤回后续打字
    expect(undo(ed.state, ed.view.dispatch)).toBe(true);
    expect(ed.getJSON()).toEqual(afterPasteJson);

    // 第 2 次 Undo：100% 原子撤回整篇超大文档（含表格与嵌套列表），精准还原粘贴前快照
    expect(undo(ed.state, ed.view.dispatch)).toBe(true);
    expect(ed.getJSON()).toEqual(beforePasteJson);

    // 第 1 次 Redo：100% 完整重做整篇超大文档
    expect(redo(ed.state, ed.view.dispatch)).toBe(true);
    expect(ed.getJSON()).toEqual(afterPasteJson);
  });

  it("中途点击「取消」按钮或切入 preview 只读态：立即中止后台任务，文档 0 脏数据写入、宿主 0 update、浮层彻底移除", async () => {
    let resolveSettled1!: (outcome: LargePasteOutcome) => void;
    const p1 = new Promise<LargePasteOutcome>((r) => {
      resolveSettled1 = r;
    });

    const { editor: ed1, portal: portal1 } = mountEditorHost({
      content: "<p>原始安全文档</p>",
      threshold: 512,
      minChunkDelayMs: 60,
      onSettled: resolveSettled1,
    });
    const initialJson1 = ed1.getJSON();
    const onUpdate1 = vi.fn();
    ed1.on("update", onUpdate1);

    const ev1 = createClipboardPasteEvent({ html: buildLargeOfficeHtml(30) });
    expect(dispatchDomPaste(ed1, ev1)).toBe(true);

    const cancelBtn = portal1.querySelector<HTMLButtonElement>("[data-ye-large-paste-cancel]");
    expect(cancelBtn).not.toBeNull();
    cancelBtn!.click();

    const outcome1 = await p1;
    expect(outcome1.status).toBe("cancelled");
    expect(onUpdate1).toHaveBeenCalledTimes(0);
    expect(ed1.getJSON()).toEqual(initialJson1);
    expect(portal1.querySelector("[data-ye-large-paste-progress]")).toBeNull();

    ed1.destroy();
    document.body.innerHTML = "";

    // 场景 2：解析中途切入只读态（mode="preview" -> setEditable(false)）
    let resolveSettled2!: (outcome: LargePasteOutcome) => void;
    const p2 = new Promise<LargePasteOutcome>((r) => {
      resolveSettled2 = r;
    });
    const { editor: ed2, portal: portal2 } = mountEditorHost({
      content: "<p>切预览基线</p>",
      threshold: 512,
      minChunkDelayMs: 60,
      onSettled: resolveSettled2,
    });
    const initialJson2 = ed2.getJSON();
    const onUpdate2 = vi.fn();
    ed2.on("update", onUpdate2);

    expect(
      dispatchDomPaste(ed2, createClipboardPasteEvent({ html: buildLargeOfficeHtml(30) })),
    ).toBe(true);
    // 传入 emitUpdate=false 隔离 Tiptap setEditable 自身事件，精确断言粘贴管线触发 0 次 update
    ed2.setEditable(false, false);

    const outcome2 = await p2;
    expect(outcome2.status).toBe("cancelled");
    expect(onUpdate2).toHaveBeenCalledTimes(0);
    expect(ed2.getJSON()).toEqual(initialJson2);
    expect(portal2.querySelector("[data-ye-large-paste-progress]")).toBeNull();
  });

  it("MaxLengthGuard 超限拦截返回 rejected 且绝不残留半截内容；低于阈值的小文档不拦截走原有同步粘贴", async () => {
    let resolveSettled!: (outcome: LargePasteOutcome) => void;
    const p = new Promise<LargePasteOutcome>((r) => {
      resolveSettled = r;
    });

    const { editor: ed } = mountEditorHost({
      content: "<p>短文</p>",
      threshold: 512,
      maxLength: 30,
      onSettled: resolveSettled,
    });
    const initialJson = ed.getJSON();

    // 低于阈值：直接放行不拦截
    const smallEv = createClipboardPasteEvent({ html: "<p>小段</p>", plainText: "小段" });
    expect(dispatchDomPaste(ed, smallEv)).toBe(false);
    expect(smallEv.defaultPrevented).toBe(false);

    // 超阈值但超出 MaxLengthGuard 限额：后台解析完提交时被拦截返回 rejected，文档零脏写
    const bigEv = createClipboardPasteEvent({ html: buildLargeOfficeHtml(20) });
    expect(dispatchDomPaste(ed, bigEv)).toBe(true);
    const outcome = await p;
    expect(outcome.status).toBe("rejected");
    expect(ed.getJSON()).toEqual(initialJson);
  });

  it("进度浮层严格使用 variables.css 真实 --ye-* Token；单根多层包装正确展开分片；连按 Ctrl+V 零浮层重叠", async () => {
    const outcomes: LargePasteOutcome[] = [];
    let resolveLast!: (o: LargePasteOutcome) => void;
    const lastDone = new Promise<LargePasteOutcome>((r) => {
      resolveLast = r;
    });

    const { editor: ed, portal } = mountEditorHost({
      content: "<p>基线</p>",
      threshold: 512,
      minChunkDelayMs: 25,
      onSettled: (o) => {
        outcomes.push(o);
        if (outcomes.length === 2) resolveLast(o);
      },
    });

    // 单根多层嵌套包装：<div class="page"><section><article>40 个段落</article></section></div>
    const wrappedHtml = `<div class="page"><section><article>${Array.from(
      { length: 40 },
      (_, i) => `<p>单根多层包装第 ${i + 1} 段正文文本内容</p>`,
    ).join("")}</article></section></div>`;

    expect(dispatchDomPaste(ed, createClipboardPasteEvent({ html: wrappedHtml }))).toBe(true);
    const overlayEl = portal.querySelector<HTMLElement>("[data-ye-large-paste-progress]");
    expect(overlayEl).not.toBeNull();
    const cssDump = overlayEl!.outerHTML;
    expect(cssDump).toContain("--ye-z-toast");
    expect(cssDump).toContain("--ye-bubble-bg");
    expect(cssDump).toContain("--ye-text");
    expect(cssDump).toContain("--ye-border");
    expect(cssDump).toContain("--ye-bg-secondary");
    expect(cssDump).toContain("--ye-primary");
    expect(cssDump).not.toContain("--ye-z-notification");
    expect(cssDump).not.toContain("--ye-bg-elevated");
    expect(cssDump).not.toContain("--ye-primary-color");

    // 紧接着发起第二次超长粘贴：旧浮层立即销毁，portal 内始终仅存 1 个进度浮层
    expect(dispatchDomPaste(ed, createClipboardPasteEvent({ html: wrappedHtml }))).toBe(true);
    expect(portal.querySelectorAll("[data-ye-large-paste-progress]")).toHaveLength(1);

    const lastOutcome = await lastDone;
    expect(outcomes.some((o) => o.status === "cancelled")).toBe(true);
    expect(lastOutcome.status).toBe("committed");
    expect(lastOutcome.chunksProcessed).toBeGreaterThanOrEqual(2);
    expect(portal.querySelectorAll("[data-ye-large-paste-progress]")).toHaveLength(0);
  });

  it("精准放行 Shift 纯文本粘贴、非 Office 图片文件、大段 Markdown，且兼容大 Excel 与代码块纯 HTML 粘贴", async () => {
    const { editor: ed } = mountEditorHost({
      content: "<p>路由基线</p>",
      threshold: 256,
      withMarkdownPaste: true,
    });

    // 1. Cmd/Ctrl+Shift+V 纯文本快捷粘贴：剪贴板含超大 HTML 但纯文本很短 -> 严禁按富文本 HTML 拦截
    const keyEvent = new KeyboardEvent("keydown", {
      key: "v",
      code: "KeyV",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
    });
    ed.view.someProp("handleKeyDown", (fn) => fn(ed.view, keyEvent));
    const shiftPasteEv = createClipboardPasteEvent({
      html: `<p>${"富文本内容".repeat(200)}</p>`,
      plainText: "短纯文本",
    });
    expect(dispatchDomPaste(ed, shiftPasteEv)).toBe(false);

    // 2. 非 Office 剪贴板含图片文件 + 超长 Base64 HTML -> 放行给 PasteImage 上传管线
    const imgFile = new File([new Uint8Array([1, 2, 3])], "clip.png", { type: "image/png" });
    const imgPasteEv = createClipboardPasteEvent({
      html: `<img src="data:image/png;base64,${"A".repeat(1000)}" />`,
      plainText: "",
      files: [imgFile],
    });
    expect(dispatchDomPaste(ed, imgPasteEv)).toBe(false);

    // 3. 大段高置信度纯文本 Markdown -> 放行给 MarkdownPaste
    const largeMd = [
      "# 大纲标题",
      "",
      "- 列表项一",
      "- **粗体强调** 与 `inlineCode`",
      "",
      "```ts",
      "export const demo = 1;",
      "```",
      "",
      Array.from({ length: 20 }, (_, i) => `> 引用第 ${i + 1} 行内容说明`).join("\n"),
    ].join("\n");
    expect(dispatchDomPaste(ed, createClipboardPasteEvent({ plainText: largeMd }))).toBe(false);

    // 4. 超大 Excel 表格保留背景色样式并原子提交
    let resolveExcel!: (o: LargePasteOutcome) => void;
    const excelDone = new Promise<LargePasteOutcome>((r) => {
      resolveExcel = r;
    });
    ed.destroy();
    document.body.innerHTML = "";

    const { editor: excelEd } = mountEditorHost({
      content: "<p>Excel基线</p>",
      threshold: 256,
      onSettled: resolveExcel,
    });
    const excelHtml = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style>.xl1{background:#fde047;text-align:center;}</style></head><body><table><tr><td class="xl1">${"财务数据单元格".repeat(40)}</td></tr></table></body></html>`;
    expect(dispatchDomPaste(excelEd, createClipboardPasteEvent({ html: excelHtml }))).toBe(true);
    const excelOutcome = await excelDone;
    expect(excelOutcome.status).toBe("committed");
    expect(excelEd.getHTML()).toContain("财务数据单元格");
    expect(excelEd.getHTML()).toMatch(/#fde047|rgb\(253,\s*224,\s*71\)/i);

    // 5. 代码块内仅含 text/html（无 text/plain）不静默丢失内容
    let resolveCode!: (o: LargePasteOutcome) => void;
    const codeDone = new Promise<LargePasteOutcome>((r) => {
      resolveCode = r;
    });
    excelEd.destroy();
    document.body.innerHTML = "";

    const { editor: codeEd } = mountEditorHost({
      content: "<pre><code>init</code></pre>",
      threshold: 128,
      onSettled: resolveCode,
    });
    codeEd.commands.setTextSelection(2);
    const htmlOnlyForCode = `<pre><code>${"const line = 1234567890;\n".repeat(20)}</code></pre>`;
    expect(dispatchDomPaste(codeEd, createClipboardPasteEvent({ html: htmlOnlyForCode }))).toBe(
      true,
    );
    const codeOutcome = await codeDone;
    expect(codeOutcome.status).toBe("committed");
    expect(codeEd.getText()).toContain("const line = 1234567890;");
  });
});
