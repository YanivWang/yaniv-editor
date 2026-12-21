import { expect, test } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  readEditorHtml,
  setDemoSelect,
} from "./helpers";

test.describe("双向 Markdown 引擎与多源剪贴板路由 (Chromium E2E)", () => {
  test("VS Code 高亮包装壳 Markdown 粘贴自动转换 + 单次 Undo 原子回退，真实语义富文本 HTML 与 codeBlock 内粘贴严格保真", async ({
    page,
  }) => {
    const diag = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await setDemoSelect(page, "方案", "Notion");
    await expectEditorReady(page);

    const proseMirror = page.locator(".ProseMirror").first();

    // 1. 先清空并输入基准文字
    await proseMirror.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("前置保留文本");

    // 2. 在浏览器内派发携带 VS Code 语法高亮包装壳 text/html + Markdown text/plain 的真实 ClipboardEvent
    await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData(
        "text/plain",
        [
          "## Markdown 自动识别标题",
          "",
          "- [x] 已完成事项",
          "- [ ] 待办事项",
          "",
          "> [!NOTE]",
          "> GitHub Alert 自动还原为 Callout",
        ].join("\n"),
      );
      dt.setData(
        "text/html",
        `<meta charset="utf-8"><div style="color:#d4d4d4;background:#1e1e1e"><div><span>## Markdown 自动识别标题</span></div><div><span>- [x] 已完成事项</span></div></div>`,
      );
      const pasteEvent = new ClipboardEvent("paste", {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      pm.dispatchEvent(pasteEvent);
    });

    await expect(proseMirror.locator("h2", { hasText: "Markdown 自动识别标题" })).toBeVisible();
    await expect(proseMirror.locator('ul[data-type="taskList"]')).toBeVisible();
    await expect(proseMirror.locator('[data-type="callout"]')).toBeVisible();

    // 3. 单次 Cmd/Ctrl + Z 必须 100% 撤回整次 Markdown 粘贴，且保留前置输入文字
    await page.keyboard.press("ControlOrMeta+z");
    await expect(proseMirror.locator("h2", { hasText: "Markdown 自动识别标题" })).toHaveCount(0);
    await expect(proseMirror.locator('ul[data-type="taskList"]')).toHaveCount(0);
    await expect(proseMirror).toContainText("前置保留文本");

    // 4. 换到新空行后派发真实网页渲染后的语义富文本 HTML（含 <h3> + <strong>），验证保留原生 HTML 而不被 plainText 覆盖
    await page.keyboard.press("Enter");
    await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData("text/plain", "普通无星号文本标题\n条目一");
      dt.setData(
        "text/html",
        "<h3>网页框选语义标题</h3><ul><li><strong>加粗富文本条目</strong></li></ul>",
      );
      const pasteEvent = new ClipboardEvent("paste", {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      pm.dispatchEvent(pasteEvent);
    });

    await expect(proseMirror.locator("h3", { hasText: "网页框选语义标题" })).toBeVisible();
    await expect(proseMirror.locator("strong", { hasText: "加粗富文本条目" })).toBeVisible();

    // 5. 在 codeBlock 代码块内粘贴 Markdown 源码：必须 100% 保持纯文本源码不转富文本块
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("```");
    await page.keyboard.press("Space");
    await expect(proseMirror.locator("pre code")).toBeVisible();

    await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData("text/plain", "# Raw Heading Inside Code\n- [x] keep raw");
      const pasteEvent = new ClipboardEvent("paste", {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      pm.dispatchEvent(pasteEvent);
    });

    const htmlAfterCodePaste = await readEditorHtml(page);
    expect(htmlAfterCodePaste).toContain("# Raw Heading Inside Code");
    await expect(proseMirror.locator("h1", { hasText: "Raw Heading Inside Code" })).toHaveCount(0);

    assertNoRuntimeErrors(diag);
  });
});
