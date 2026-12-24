import { expect, test } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  readEditorHtml,
} from "./helpers";

test.describe("超长粘贴前置拦截、时间片解析与单步原子 Undo/Redo (Chromium E2E)", () => {
  test(">90K 字符 Office 富文本粘贴（含跨行合并表格与嵌套列表）：前置拦截挂进度浮层、不阻塞主线程、1 次 Undo 全量撤回、1 次 Redo 全量重做", async ({
    page,
  }) => {
    const diag = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    const proseMirror = page.locator(".ProseMirror").first();
    await proseMirror.locator("h1").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("超长粘贴前置保留段落");
    await page.keyboard.press("Enter");
    await expect(proseMirror).toContainText("超长粘贴前置保留段落");
    await expect(proseMirror).not.toContainText("Yaniv Editor — Full");

    // 构造 >90,000 字符（远超 64KB = 65,536 字符默认阈值）的 Office HTML（1200 段 + 跨行/跨列合并表格 + 嵌套列表）
    const { syncMs, htmlLength, sawProgressOverlay } = await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror")!;
      const bodyParts: string[] = [];
      for (let i = 1; i <= 1200; i += 1) {
        bodyParts.push(
          `<p class="MsoNormal">第 ${i} 段超长文档正文内容 —— 企业级富文本编辑器大文档时间片粘贴压力测试与单步撤销验收样本数据。</p>`,
        );
      }
      bodyParts.push(
        '<table><tbody><tr><th rowspan="2">合并表头甲</th><th colspan="2">合并表头乙丙</th></tr><tr><td>子格乙2</td><td>子格丙2</td></tr></tbody></table>',
      );
      bodyParts.push(
        "<ul><li>顶层列表项A<ul><li>嵌套列表子项A-1</li><li>嵌套列表子项A-2</li></ul></li><li>顶层列表项B</li></ul>",
      );
      const hugeOfficeHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><body><div class="WordSection1">${bodyParts.join("")}</div></body></html>`;

      const dt = new DataTransfer();
      dt.setData("text/html", hugeOfficeHtml);
      dt.setData("text/plain", "huge office paste fallback");

      const t0 = performance.now();
      const ev = new ClipboardEvent("paste", {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      pm.dispatchEvent(ev);
      const elapsed = performance.now() - t0;
      const portal = document.querySelector(".yaniv-editor__overlay-portal");
      return {
        syncMs: elapsed,
        htmlLength: hugeOfficeHtml.length,
        sawProgressOverlay: Boolean(portal?.querySelector("[data-ye-large-paste-progress]")),
      };
    });

    // 确认确实命中 >64K 字符前置拦截且同步耗时毫秒级
    expect(htmlLength).toBeGreaterThan(64 * 1024);
    expect(sawProgressOverlay).toBe(true);
    expect(syncMs).toBeLessThan(200);

    // 等待后台时间片完成并唯一事务落盘
    await expect(proseMirror.locator("p", { hasText: "第 1200 段超长文档正文内容" })).toBeVisible({
      timeout: 20_000,
    });
    const htmlAfterPaste = await readEditorHtml(page);
    expect(htmlAfterPaste).toContain("超长粘贴前置保留段落");
    expect(htmlAfterPaste).toContain("第 1 段超长文档正文内容");
    expect(htmlAfterPaste).toContain("第 1200 段超长文档正文内容");
    expect(htmlAfterPaste).toContain('rowspan="2"');
    expect(htmlAfterPaste).toContain('colspan="2"');
    expect(htmlAfterPaste).toContain("嵌套列表子项A-1");
    expect(htmlAfterPaste).toContain("嵌套列表子项A-2");

    // 进度浮层完成后已自动卸载
    await expect(page.locator("[data-ye-large-paste-progress]")).toHaveCount(0);

    // 1 次 Undo：100% 原子撤回整篇 1200 段 + 跨行合并表格 + 嵌套列表，且保留前置段落
    await page.keyboard.press("ControlOrMeta+z");
    await expect(proseMirror.locator("p", { hasText: "第 1 段超长文档正文内容" })).toHaveCount(0);
    await expect(proseMirror.locator("p", { hasText: "第 1200 段超长文档正文内容" })).toHaveCount(
      0,
    );
    await expect(proseMirror.locator('th[rowspan="2"]')).toHaveCount(0);
    await expect(proseMirror.locator("li", { hasText: "嵌套列表子项A-2" })).toHaveCount(0);
    await expect(proseMirror).toContainText("超长粘贴前置保留段落");

    // 1 次 Redo：100% 完整重做整篇 1200 段 + 跨行合并表格 + 嵌套列表
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(proseMirror.locator("p", { hasText: "第 1200 段超长文档正文内容" })).toBeVisible();
    await expect(proseMirror.locator('th[rowspan="2"]')).toBeVisible();
    await expect(proseMirror.locator("ul ul li", { hasText: "嵌套列表子项A-2" })).toBeVisible();

    assertNoRuntimeErrors(diag);
  });

  test("超长粘贴在解析中途点击进度浮层「取消」按钮：浮层位于 overlayPortal 内且文档 0 脏数据残留", async ({
    page,
  }) => {
    const diag = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    const proseMirror = page.locator(".ProseMirror").first();
    await proseMirror.locator("h1").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("取消前干净文档");

    // 构造足够大（>180K 字符 / 2500 段）的 HTML 确保跨多个时间片，立即捕获并点击取消按钮
    const clickedCancel = await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror")!;
      const parts: string[] = [];
      for (let i = 1; i <= 2500; i += 1) {
        parts.push(
          `<p>大文档取消测试段落 ${i}：这是一段用于确保后台时间片跨越多帧以测试中途取消功能的长段落文本。</p>`,
        );
      }
      const dt = new DataTransfer();
      dt.setData("text/html", `<div>${parts.join("")}</div>`);
      dt.setData("text/plain", "cancel test");
      pm.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
        }),
      );

      // 进度浮层在同步拦截后立即挂入 .yaniv-editor__overlay-portal
      const portal = document.querySelector(".yaniv-editor__overlay-portal");
      const progressEl = portal?.querySelector("[data-ye-large-paste-progress]");
      const cancelBtn = portal?.querySelector<HTMLButtonElement>("[data-ye-large-paste-cancel]");
      if (progressEl && cancelBtn) {
        cancelBtn.click();
        return true;
      }
      return false;
    });

    expect(clickedCancel).toBe(true);
    await expect(page.locator("[data-ye-large-paste-progress]")).toHaveCount(0);
    // 等待足够时间确保后台不会延迟补写脏数据
    await page.waitForTimeout(300);
    await expect(proseMirror).toContainText("取消前干净文档");
    await expect(proseMirror.locator("p", { hasText: "大文档取消测试段落" })).toHaveCount(0);

    assertNoRuntimeErrors(diag);
  });
});
