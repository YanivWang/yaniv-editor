import fs from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { assertNoRuntimeErrors, attachPageDiagnostics, expectEditorReady } from "./helpers";

interface WordFixture {
  html: string;
  rtf: string;
  plainText: string;
}

function loadWordFixture(name: string): WordFixture {
  const filePath = path.resolve(
    process.cwd(),
    "src/extensions/office-paste/__fixtures__",
    `${name}.json`,
  );
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as WordFixture;
}

test.describe("4.1 节桌面 Word HTML+RTF 保守图片恢复与单步原子撤销 (Chromium E2E)", () => {
  test("真实 Word 多图（PNG+JPEG+PNG）与同图去重粘贴：解码渲染 naturalWidth > 0、0 弹窗干扰、单步 Undo/Redo 原子回退", async ({
    page,
  }) => {
    const diag = attachPageDiagnostics(page);
    const multiFixture = loadWordFixture("word-macos-multi-images");
    const dupFixture = loadWordFixture("word-macos-duplicate-image");

    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    const proseMirror = page.locator(".ProseMirror").first();
    await proseMirror.locator("h1").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("RTF粘贴前置基准");
    await page.keyboard.press("Enter");

    // 1) 粘贴真实桌面 Word 多图样本（PNG + JPEG + PNG）
    await page.evaluate((payload) => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData("text/html", payload.html);
      dt.setData("text/rtf", payload.rtf);
      dt.setData("text/plain", payload.plainText);
      pm.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    }, multiFixture);

    const realImgs = proseMirror.locator("img:not(.ProseMirror-separator)");
    await expect(realImgs).toHaveCount(3, { timeout: 10_000 });
    await expect(proseMirror).toContainText("多图混排样本");

    // 真实 Chromium 解码验证：3 张图全部完整加载且 naturalWidth > 0、均走安全 blob: 预览而非 base64 data:
    const multiImgInfo = await realImgs.evaluateAll((els) =>
      els.map((el) => {
        const img = el as HTMLImageElement;
        return {
          src: img.getAttribute("src") ?? "",
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
        };
      }),
    );
    expect(multiImgInfo).toHaveLength(3);
    for (const info of multiImgInfo) {
      expect(info.src.startsWith("blob:")).toBe(true);
      expect(info.complete).toBe(true);
      expect(info.naturalWidth).toBeGreaterThan(0);
      expect(info.naturalHeight).toBeGreaterThan(0);
    }
    // 全部图片均成功恢复，不弹出降级提示框
    await expect(page.locator(".ye-dialog-positioner")).toHaveCount(0);

    // 1 次 Undo 原子撤回全部 3 图与标题，保留前置段落；1 次 Redo 完整重做
    await page.keyboard.press("ControlOrMeta+z");
    await expect(realImgs).toHaveCount(0);
    await expect(proseMirror).toContainText("RTF粘贴前置基准");

    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(realImgs).toHaveCount(3);

    // 2) 清空后粘贴同图重复样本：验证去重后两处共享完全相同的 blob URL
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.evaluate((payload) => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData("text/html", payload.html);
      dt.setData("text/rtf", payload.rtf);
      dt.setData("text/plain", payload.plainText);
      pm.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    }, dupFixture);

    await expect(realImgs).toHaveCount(2, { timeout: 10_000 });
    const dupSrcs = await realImgs.evaluateAll((els) => els.map((el) => el.getAttribute("src")));
    expect(dupSrcs[0]).toBeTruthy();
    expect(dupSrcs[0]).toBe(dupSrcs[1]);

    assertNoRuntimeErrors(diag);
  });

  test("真实 Word 页眉+表格隐藏影子 与 PNG+WMF 矢量图：表格内精确还原、WMF 严格就地占位并弹出温和提示", async ({
    page,
  }) => {
    const diag = attachPageDiagnostics(page);
    const headerTableFixture = loadWordFixture("word-macos-header-and-table");
    const vectorFixture = loadWordFixture("word-macos-png-and-wmf-vector");

    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    const proseMirror = page.locator(".ProseMirror").first();
    await proseMirror.locator("h1").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");

    // 1) 页眉 + 表格内图样本（排除 headerr 与 display:none 隐藏影子，精确呈现 2 图且表格内 1 图）
    await page.evaluate((payload) => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData("text/html", payload.html);
      dt.setData("text/rtf", payload.rtf);
      dt.setData("text/plain", payload.plainText);
      pm.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    }, headerTableFixture);

    const realImgs = proseMirror.locator("img:not(.ProseMirror-separator)");
    await expect(realImgs).toHaveCount(2, { timeout: 10_000 });
    await expect(proseMirror.locator("table img:not(.ProseMirror-separator)")).toHaveCount(1);
    const tableImgNatural = await proseMirror
      .locator("table img:not(.ProseMirror-separator)")
      .first()
      .evaluate((el) => (el as HTMLImageElement).naturalWidth);
    expect(tableImgNatural).toBeGreaterThan(0);

    // 2) 清空后粘贴 PNG + 真实 WMF 矢量图样本：1 张 PNG 真实渲染，1 张 WMF 降级占位并弹出提示框
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.evaluate((payload) => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData("text/html", payload.html);
      dt.setData("text/rtf", payload.rtf);
      dt.setData("text/plain", payload.plainText);
      pm.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    }, vectorFixture);

    await expect(realImgs).toHaveCount(1, { timeout: 10_000 });
    await expect(proseMirror).toContainText("[图片将由文档 HTML 带入]");
    await expect(page.locator(".ye-dialog-positioner")).toBeVisible();

    // 关闭提示弹窗后继续验证样本 5（listpicture 图片项目符号 + 正文图撞 shplid1025）
    await page.locator(".ye-dialog-positioner button", { hasText: "确定" }).click();
    await expect(page.locator(".ye-dialog-positioner")).toHaveCount(0);

    const listPicFixture = loadWordFixture("word-macos-listpicture-and-body");
    await proseMirror.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.evaluate((payload) => {
      const pm = document.querySelector(".ProseMirror")!;
      const dt = new DataTransfer();
      dt.setData("text/html", payload.html);
      dt.setData("text/rtf", payload.rtf);
      dt.setData("text/plain", payload.plainText);
      pm.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    }, listPicFixture);

    await expect(realImgs).toHaveCount(2, { timeout: 10_000 });
    await expect(proseMirror.locator("ul li")).toHaveCount(2);
    await expect(proseMirror).toContainText("图片项目符号一");
    await expect(page.locator(".ye-dialog-positioner")).toHaveCount(0);

    assertNoRuntimeErrors(diag);
  });
});
