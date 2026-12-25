import { expect, test } from "@playwright/test";

import { expectEditorReady, focusEditorEnd, setDemoSelect } from "./helpers";

async function openSlashMenu(page: Parameters<typeof focusEditorEnd>[0]) {
  await focusEditorEnd(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await expect(page.locator(".block-picker-menu")).toBeVisible();
}

async function createTrailingEmptyParagraph(page: Parameters<typeof focusEditorEnd>[0]) {
  const trailing = page.locator(".ye-trailing-block").first();
  await expect(trailing).toBeVisible();
  await trailing.click();
}

test.describe("Notion preset + appearance", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/#/full-editor");
    await expect(page.locator(".demo-controls")).toBeVisible();
    await expectEditorReady(page);

    await setDemoSelect(page, "方案", "Notion");
    await setDemoSelect(page, "外观", "Notion");

    // preset / appearance 切换会重建 session；等可见下拉收起且编辑器就绪
    await expect(page.locator('[role="listbox"]:visible')).toHaveCount(0);
    await expect(page.locator(".yaniv-editor")).toHaveClass(/appearance-notion/);
    await expect(page.locator(".document-toolbar")).toHaveCount(0);
    await expectEditorReady(page);
  });

  test("slash menu lists Notion block group", async ({ page }) => {
    await openSlashMenu(page);
    await expect(page.locator(".block-picker-group-title", { hasText: "Notion 块" })).toBeVisible();
    for (const title of ["折叠列表", "标注", "分栏", "嵌入/书签", "页面链接"]) {
      await expect(page.locator(".block-picker-item-title", { hasText: title })).toBeVisible();
    }
  });

  test("insert callout block with Notion styling", async ({ page }) => {
    await openSlashMenu(page);
    await page.locator(".block-picker-item-title", { hasText: "标注" }).click();
    const callout = page.locator(".callout-block").last();
    await expect(callout).toBeVisible();
    await expect(callout).toHaveAttribute("data-color", "default");
    await expect(callout.locator(".callout-block__icon")).toHaveText("💡");
    await expect(callout).toHaveCSS("display", "flex");
  });

  test("empty toggle block shows placeholder", async ({ page }) => {
    await openSlashMenu(page);
    await page.locator(".block-picker-item-title", { hasText: "折叠列表" }).click();
    const toggle = page.locator(".toggle-block").last();
    await expect(toggle).toHaveClass(/is-empty/);
    await expect(toggle).toHaveAttribute("data-placeholder", /唤起命令/);
    await expect(toggle).toHaveCSS("position", "relative");
  });

  test("column layout renders two columns", async ({ page }) => {
    await openSlashMenu(page);
    await page.locator(".block-picker-item-title", { hasText: "分栏" }).click();
    const layout = page.locator(".column-layout").last();
    await expect(layout).toBeVisible();
    await expect(layout.locator(".column-block")).toHaveCount(2);
    const first = layout.locator(".column-block").first();
    const second = layout.locator(".column-block").nth(1);
    const firstBox = await first.boundingBox();
    const secondBox = await second.boundingBox();
    expect(firstBox).not.toBeNull();
    expect(secondBox).not.toBeNull();
    expect(secondBox!.x).toBeGreaterThan(firstBox!.x);
  });

  test("@ mention suggestion menu", async ({ page }) => {
    await focusEditorEnd(page);
    await page.keyboard.press("Enter");
    await page.keyboard.type("@");
    await expect(page.locator(".mention-suggestion-menu")).toBeVisible();
    await expect(
      page.locator(".mention-suggestion-menu__label", { hasText: "文档" }),
    ).toBeVisible();
  });

  test("markdown > creates callout when schema available", async ({ page }) => {
    await focusEditorEnd(page);
    await page.keyboard.press("Enter");
    await page.keyboard.type("> ");
    await expect(page.locator(".callout-block").last()).toBeVisible();
  });

  test("slash /callout and /折叠 press Enter insert cleanly without double placeholder", async ({
    page,
  }) => {
    await createTrailingEmptyParagraph(page);
    await page.keyboard.type("/callout");
    await expect(page.locator(".block-picker-menu")).toBeVisible();
    await page.keyboard.press("Enter");

    const callout = page.locator(".callout-block").last();
    await expect(callout).toBeVisible();
    await expect(callout).toHaveClass(/is-empty/);
    await expect(callout.locator("p.is-empty")).toHaveCount(0);

    await page.keyboard.type("标注内容");
    await createTrailingEmptyParagraph(page);
    await page.keyboard.type("/折叠");
    await expect(page.locator(".block-picker-menu")).toBeVisible();
    await page.keyboard.press("Enter");

    const toggle = page.locator(".toggle-block").last();
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveClass(/is-empty/);
    await expect(toggle.locator("p.is-empty")).toHaveCount(0);
  });

  test("callout interactive icon & color picker updates attrs cleanly", async ({ page }) => {
    await createTrailingEmptyParagraph(page);
    await page.keyboard.type("/callout");
    await expect(page.locator(".block-picker-menu")).toBeVisible();
    await page.keyboard.press("Enter");

    const callout = page.locator(".callout-block").last();
    await expect(callout).toBeVisible();

    // 点击左侧图标切换为 🚀
    await callout.locator(".callout-block__icon").click();
    const picker = page.locator(".yaniv-editor__overlay-portal .callout-picker");
    await expect(picker).toBeVisible();
    await picker.locator(".callout-picker__icon-btn", { hasText: "🚀" }).click();
    await expect(picker).toHaveCount(0);
    await expect(callout).toHaveAttribute("data-icon", "🚀");
    await expect(callout.locator(".callout-block__icon")).toHaveText("🚀");

    // 悬停 Callout 点击右上角调色板按钮切换为蓝色，并保留已选 🚀 图标
    await callout.hover();
    await callout.locator(".callout-block__palette-btn").click();
    await expect(picker).toBeVisible();
    await picker.locator('.callout-picker__color-btn[aria-label="蓝色"]').click();
    await expect(picker).toHaveCount(0);
    await expect(callout).toHaveAttribute("data-color", "blue");
    await expect(callout).toHaveAttribute("data-icon", "🚀");
  });
});

test.describe("Compact toolbar overflow, Inline groups, and Demo dark shell", () => {
  test("768px toolbar stays single-line with More overflow tray, and Demo shell syncs dark mode", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    // 768px 窄屏顶栏保持单行高度且出现「更多工具」按钮
    const toolbar = page.locator(".document-toolbar").first();
    await expect(toolbar).toHaveClass(/is-compact/);
    const toolbarBox = await toolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.height).toBeLessThanOrEqual(52);

    const moreBtn = toolbar.locator('button[aria-label="更多工具"]');
    await expect(moreBtn).toBeVisible();
    await moreBtn.click();

    const tray = page.locator(".yaniv-editor__overlay-portal .toolbar-overflow-tray");
    await expect(tray).toBeVisible();
    expect(await tray.locator(".tool-row").count()).toBeGreaterThan(0);

    // 按 Escape 关闭托盘
    await page.keyboard.press("Escape");
    await expect(tray).toBeHidden();

    // 切换颜色为暗色：Demo 外框同步 data-demo-theme="dark"
    await page.setViewportSize({ width: 1280, height: 800 });
    await setDemoSelect(page, "颜色", "暗色");
    await expect(page.locator(".demo-app")).toHaveAttribute("data-demo-theme", "dark");
    await expect(page.locator(".yaniv-editor")).toHaveAttribute("data-color-mode", "dark");

    // Inline 编辑器按逻辑分组渲染且联动暗色外框
    await page.goto("/#/inline-editor");
    await expect(page.locator(".inline-toolbar")).toBeVisible();
    expect(await page.locator(".inline-toolbar__group").count()).toBe(5);
  });
});

test.describe("Full editor Link Enter & single-click bubble", () => {
  test("Link modal Enter confirms without deleting selection or splitting paragraph, and single-click opens bubble without navigating", async ({
    page,
  }) => {
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    await createTrailingEmptyParagraph(page);
    await page.keyboard.type("hello world");
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("Shift+ArrowLeft");
    }

    const pCountBefore = await page.locator(".ProseMirror > p").count();
    await page.getByRole("toolbar").getByRole("button", { name: "链接" }).click();
    const urlInput = page.locator('[role="dialog"] input');
    await expect(urlInput).toBeFocused();
    await urlInput.fill("https://example.com");
    await page.keyboard.press("Enter");

    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    expect(await page.locator(".ProseMirror > p").count()).toBe(pCountBefore);

    const link = page.locator(".ProseMirror a", { hasText: "world" }).last();
    await expect(link).toBeVisible();

    // 确认后光标折叠至链接末尾且不粘连蓝色 mark
    await page.keyboard.type(" plain");
    const lastP = page.locator(".ProseMirror > p").last();
    await expect(lastP).toContainText("hello world plain");
    await expect(link).toHaveText("world");

    // 编辑态单击链接不跳转并直接唤起 LinkBubbleMenu
    await link.click();
    expect(page.url()).toContain("#/full-editor");
    const bubble = page.locator(".yaniv-editor__overlay-portal .link-bubble-menu");
    await expect(bubble).toBeVisible();
    await bubble.getByRole("button", { name: "移除链接" }).click();
    await expect(page.locator(".ProseMirror a", { hasText: "world" })).toHaveCount(0);
    await expect(lastP).toContainText("hello world plain");
  });
});
