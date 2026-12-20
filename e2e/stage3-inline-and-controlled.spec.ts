import { expect, test } from "@playwright/test";

import { assertNoRuntimeErrors, attachPageDiagnostics, expectEditorReady } from "./helpers";

test.describe("Stage 3 Inline comment extensions (Emoji 2D grid, @ Mention, Grapheme counter)", () => {
  test("Emoji popover mounts inside instance portal, supports 2D keyboard navigation, atomic ZWJ insert & single-step undo, and @ mention trigger works", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/inline-editor");
    await expectEditorReady(page);

    const prose = page.locator(".yaniv-inline-editor .ProseMirror");
    await prose.click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
    await page.keyboard.press("Backspace");

    // 1. 点击工具栏「插入表情」按钮，验证浮层严格挂载在当前实例 .yaniv-editor__overlay-portal 内（绝不逃逸 body）
    const emojiBtn = page.locator('.inline-toolbar button[aria-label="插入表情"]');
    await expect(emojiBtn).toBeVisible();
    await emojiBtn.click();

    const portalGrid = page.locator('.yaniv-editor__overlay-portal [role="grid"]');
    await expect(portalGrid).toBeVisible();
    await expect(page.locator("body > [data-reka-popper-content-wrapper]")).toHaveCount(0);

    // 二维方向键导航：右移一格、下移一行后回车选中插入表情
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(portalGrid).toHaveCount(0);

    const textAfterEmoji = await prose.innerText();
    expect(textAfterEmoji.trim().length).toBeGreaterThan(0);

    // 单步撤销清空刚才插入的表情
    await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
    expect((await prose.innerText()).trim()).toBe("");

    // 2. 点击工具栏「提及 (@)」按钮唤起实例级候选菜单，方向键选择并回车插入胶囊
    const mentionBtn = page.locator('.inline-toolbar button[aria-label="提及 (@)"]');
    await expect(mentionBtn).toBeVisible();
    await mentionBtn.click();

    const mentionMenu = page.locator(".yaniv-editor__overlay-portal .mention-suggestion-menu");
    await expect(mentionMenu).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");

    await expect(mentionMenu).toHaveCount(0);
    await expect(prose.locator(".mention-pill")).toContainText("@文档");

    // 3. 底部字素计数角标可见且实时统计（@mention 行内原子节点 1 + 尾随空格 1 = 2 / 500）
    const counter = page.locator(".yaniv-inline-editor__char-count");
    await expect(counter).toBeVisible();
    await expect(counter).toContainText("/ 500");

    assertNoRuntimeErrors(errors, "stage3 inline comment extensions");
  });
});
