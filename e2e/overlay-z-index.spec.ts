import { expect, test } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  readBubbleZIndex,
  selectEditorText,
  setDemoSelect,
} from "./helpers";

test.describe("Overlay portal & z-index", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
  });

  test("overlay portal lives inside editor root", async ({ page }) => {
    const portal = page.locator(".yaniv-editor .yaniv-editor__overlay-portal");
    await expect(portal).toHaveCount(1);
  });

  test("bubble-menu z-index token resolves to base + 10", async ({ page }) => {
    const zIndex = await readBubbleZIndex(page);
    expect(zIndex).toBe(1010);
  });

  test("text selection shows floating menu without z-index errors", async ({ page }) => {
    const errors = attachPageDiagnostics(page);

    await selectEditorText(page, "AI 悬浮菜单");

    const floatingMenu = page.locator(".yaniv-editor__overlay-portal .floating-menu");
    await expect(floatingMenu).toBeVisible({ timeout: 10_000 });

    assertNoRuntimeErrors(errors, "floating menu");
  });

  test("link bubble menu appears when selecting a link", async ({ page }) => {
    const errors = attachPageDiagnostics(page);

    const link = page.locator(".ProseMirror a[href='https://example.com']");
    await expect(link).toBeVisible();
    await link.selectText();
    await page.waitForTimeout(350);

    const linkBubble = page.locator(".yaniv-editor__overlay-portal .link-bubble-menu");
    await expect(linkBubble).toBeVisible({ timeout: 10_000 });
    await expect(linkBubble.locator(".link-url-text")).toContainText("example.com");

    assertNoRuntimeErrors(errors, "link bubble menu");
  });

  test("toolbar dropdown mounts inside overlay portal and obeys 5-state focus restoration", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);

    // 先在编辑器最后一个段落聚焦
    const lastParagraph = page.locator(".ProseMirror > p").last();
    await lastParagraph.click();

    const trigger = page.locator(".yaniv-editor .ye-dropdown-btn").first();
    await trigger.click();

    const dropdown = page
      .locator('.yaniv-editor__overlay-portal [role="menu"].ye-dropdown-content')
      .first();
    await expect(dropdown).toBeVisible({ timeout: 10_000 });

    // 验证零 document.body 直接浮层逃逸
    const bodyDirectMenus = await page.evaluate(
      () => [...document.body.children].filter((el) => el.matches('[role="menu"]')).length,
    );
    expect(bodyDirectMenus).toBe(0);

    // 状态 A：点击菜单项执行命令后关闭，焦点归还给编辑器正文 .ProseMirror
    await dropdown.locator('[role="menuitem"]').nth(2).click();
    await expect(dropdown).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest(".ProseMirror"))))
      .toBe(true);

    // 状态 B：再次打开下拉并按 Escape 取消关闭，焦点归还给触发器按钮
    await trigger.click();
    await expect(dropdown).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dropdown).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.classList.contains("ye-dropdown-btn") ?? false),
      )
      .toBe(true);

    assertNoRuntimeErrors(errors, "toolbar dropdown & focus restore");
  });

  test("editor modal mounts inside overlay portal with aria-modal=true and zero body escape", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);

    const galleryBtn = page
      .locator(
        [
          '.yaniv-editor .ye-toolbar-button:has([data-icon="appstore"])',
          '.yaniv-editor .ye-toolbar-button[aria-label*="图库"]',
          '.yaniv-editor .ye-toolbar-button[aria-label*="Gallery"]',
        ].join(", "),
      )
      .first();

    await expect(galleryBtn).toBeVisible({ timeout: 15_000 });
    await galleryBtn.click();

    const modal = page
      .locator('.yaniv-editor__overlay-portal .yaniv-editor-modal [role="dialog"]')
      .first();
    await expect(modal).toBeVisible({ timeout: 10_000 });
    await expect(modal).toHaveAttribute("aria-modal", "true");

    // 确认 document.body 直接子级无任何 dialog 逃逸
    const bodyDirectDialogs = await page.evaluate(
      () => [...document.body.children].filter((el) => el.querySelector('[role="dialog"]')).length,
    );
    // 只有 #app 树内部（.yaniv-editor__overlay-portal）包含 dialog，document.body 下不能有独立 portal div
    expect(bodyDirectDialogs).toBe(1);
    const appHasDialog = await page.evaluate(
      () => document.querySelector('#app .yaniv-editor__overlay-portal [role="dialog"]') !== null,
    );
    expect(appHasDialog).toBe(true);

    assertNoRuntimeErrors(errors, "editor modal");
  });

  test("appearance='shadcn' bridges both css-color (v4) and hsl-channels (v3) in Chromium", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);

    await setDemoSelect(page, "外观", "Shadcn");
    const editorRoot = page.locator(".yaniv-editor").first();
    await expect(editorRoot).toHaveClass(/appearance-shadcn/);
    await expect(editorRoot).toHaveAttribute("data-shadcn-color-format", "css-color");

    // 验证宿主注入的 --primary: #7c3aed 被桥接为编辑器 --ye-primary 并反映在真实计算样式上
    const v4PrimaryColor = await editorRoot.evaluate((root) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--ye-primary)";
      root.appendChild(probe);
      const color = getComputedStyle(probe).color;
      root.removeChild(probe);
      return color;
    });
    expect(v4PrimaryColor).toBe("rgb(124, 58, 237)");

    // 切换为 Shadcn v3 裸通道 hsl-channels (--primary: 262 83% 58%)
    await setDemoSelect(page, "Shadcn 色值", "hsl-channels (v3)");
    await expect(editorRoot).toHaveAttribute("data-shadcn-color-format", "hsl-channels");
    const v3PrimaryColor = await editorRoot.evaluate((root) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--ye-primary)";
      root.appendChild(probe);
      const color = getComputedStyle(probe).color;
      root.removeChild(probe);
      return color;
    });
    // hsl(262 83% 58%) ≈ rgb(124, 59, 237)，绝不能退回默认蓝 rgb(51, 112, 255)
    expect(v3PrimaryColor).not.toBe("rgb(51, 112, 255)");
    expect(v3PrimaryColor).toMatch(/^rgb\(12\d,\s*5\d,\s*23\d\)$/);

    // 切换为暗色 + hsl-channels：验证 --ye-primary-foreground 合法解析（非裸通道失效）且背景为深色
    await setDemoSelect(page, "颜色", "暗色");
    await expect(editorRoot).toHaveAttribute("data-color-mode", "dark");
    const v3DarkProbe = await editorRoot.evaluate((root) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--ye-primary-foreground)";
      probe.style.backgroundColor = "var(--ye-bg)";
      root.appendChild(probe);
      const style = getComputedStyle(probe);
      const res = { fg: style.color, bg: style.backgroundColor };
      root.removeChild(probe);
      return res;
    });
    expect(v3DarkProbe.bg).not.toBe("rgb(255, 255, 255)");
    expect(v3DarkProbe.fg).toMatch(/^rgb\(9,\s*9,\s*1\d\)$/);

    // 模拟浅色宿主（移除祖先 .dark 并注入浅色 --background: #ffffff），编辑器显式 dark 必须自动开启 explicit-override 防染白
    await page.evaluate(() => {
      const host = document.querySelector(".demo-main");
      if (host instanceof HTMLElement) {
        host.classList.remove("dark");
        host.style.setProperty("--background", "#ffffff");
      }
    });
    await expect(editorRoot).toHaveAttribute("data-shadcn-explicit-override", "true");
    const isolatedDarkBg = await editorRoot.evaluate(
      (root) => getComputedStyle(root).backgroundColor,
    );
    expect(isolatedDarkBg).toBe("rgb(9, 9, 11)");

    assertNoRuntimeErrors(errors, "shadcn appearance dual formats");
  });

  test("YeSelect inside YeDialog (AiSettingsModal) renders above modal backdrop and is clickable", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);

    // 在无 Key 默认环境下显式开启 AI feature 覆盖，使顶栏渲染 AiMenuButton
    await page.getByRole("combobox", { name: "AI", exact: true }).click();
    await page.locator('[role="listbox"]:visible [role="option"][title="强制开"]').click();
    await expectEditorReady(page);

    const aiTrigger = page.locator('.yaniv-editor .ye-dropdown-btn[aria-label*="AI"]').first();
    await expect(aiTrigger).toBeVisible({ timeout: 15_000 });
    await aiTrigger.click();

    const aiSettingsItem = page
      .locator('.yaniv-editor__overlay-portal [role="menuitem"]', {
        hasText: /AI 设置|AI Settings/,
      })
      .first();
    await expect(aiSettingsItem).toBeVisible();
    await aiSettingsItem.click();

    const dialog = page
      .locator('.yaniv-editor__overlay-portal [role="dialog"].ai-settings-modal')
      .first();
    await expect(dialog).toBeVisible();

    // 点击模态框内部的第一个 YeSelect（AI 提供商）并真实点击一个选项（若 z-index 低于 modal 则会被拦截报错）
    const providerTrigger = dialog.getByRole("combobox").first();
    await providerTrigger.click();

    const listbox = page.locator(
      '.yaniv-editor__overlay-portal [role="listbox"].ye-select-content',
    );
    await expect(listbox).toBeVisible();

    const secondOption = listbox.locator('[role="option"]').nth(1);
    const secondOptionTitle = await secondOption.getAttribute("title");
    await secondOption.click();

    await expect(listbox).toHaveCount(0);
    if (secondOptionTitle) {
      await expect(providerTrigger).toContainText(secondOptionTitle);
    }

    assertNoRuntimeErrors(errors, "YeSelect inside YeDialog z-index order");
  });

  test("host coexistence: toast avoids top global bar, footer stays single-line at 768px, and 375px adapts doc padding", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);

    // 1) 桌面 1280px 下正文水平内边距保持 72px，且 toast host 位于视口下半区避开宿主顶部全局 Toast
    await page.setViewportSize({ width: 1280, height: 800 });
    const desktopMetrics = await page.evaluate(() => {
      const pm = document.querySelector(".yaniv-editor .ProseMirror");
      const portal = document.querySelector(".yaniv-editor__overlay-portal");
      const host = document.createElement("div");
      host.className = "ye-overlay-toast-host";
      const toast = document.createElement("div");
      toast.className = "ye-overlay-toast ye-overlay-toast--error";
      toast.textContent = "测试提示";
      host.appendChild(toast);
      portal?.appendChild(host);
      const rect = host.getBoundingClientRect();
      host.remove();
      return {
        paddingLeft: pm ? parseFloat(getComputedStyle(pm).paddingLeft) : 0,
        toastTop: rect.top,
        viewportHeight: window.innerHeight,
      };
    });
    expect(desktopMetrics.paddingLeft).toBe(72);
    expect(desktopMetrics.toastTop).toBeGreaterThan(desktopMetrics.viewportHeight / 2);

    // 2) 768px 平板窄屏下底栏页数与字数保持单行不折行
    await page.setViewportSize({ width: 768, height: 900 });
    const footerHeights = await page.evaluate(() => {
      const pageInfo = document.querySelector(".yaniv-editor .page-info");
      const charCount = document.querySelector(".yaniv-editor .char-count");
      return {
        pageInfoHeight: pageInfo ? pageInfo.getBoundingClientRect().height : 0,
        charCountHeight: charCount ? charCount.getBoundingClientRect().height : 0,
      };
    });
    expect(footerHeights.pageInfoHeight).toBeGreaterThan(0);
    expect(footerHeights.pageInfoHeight).toBeLessThanOrEqual(26);
    expect(footerHeights.charCountHeight).toBeGreaterThan(0);
    expect(footerHeights.charCountHeight).toBeLessThanOrEqual(26);

    // 3) 375px 手机窄屏下正文左右内边距自动收敛（避免 72px*2 挤占近半屏幕）
    await page.setViewportSize({ width: 375, height: 812 });
    const mobilePaddingLeft = await page.evaluate(() => {
      const pm = document.querySelector(".yaniv-editor .ProseMirror");
      return pm ? parseFloat(getComputedStyle(pm).paddingLeft) : 0;
    });
    expect(mobilePaddingLeft).toBeGreaterThanOrEqual(16);
    expect(mobilePaddingLeft).toBeLessThanOrEqual(32);

    assertNoRuntimeErrors(errors, "host coexistence responsive & toast");
  });
});
