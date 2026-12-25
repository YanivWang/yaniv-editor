import { expect, test } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  readBubbleZIndex,
  readEditorHtml,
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

  test("all editor dialogs never auto-focus the close button with a focus-visible ring", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);

    async function assertDialogFocus(expected: "container" | "input") {
      const dialog = page
        .locator('.yaniv-editor__overlay-portal [role="dialog"].ye-dialog-content')
        .first();
      await expect(dialog).toBeVisible();

      if (expected === "container") {
        await expect
          .poll(() =>
            page.evaluate(() => {
              const d = document.querySelector(
                '.yaniv-editor__overlay-portal [role="dialog"].ye-dialog-content',
              );
              const closeBtn = d?.querySelector<HTMLElement>(".ye-dialog-close");
              if (!d || !closeBtn) return null;
              return {
                activeIsDialog: document.activeElement === d,
                closeFocused: document.activeElement === closeBtn || closeBtn.matches(":focus"),
                closeFocusVisible: closeBtn.matches(":focus-visible"),
                closeOutlineStyle: getComputedStyle(closeBtn).outlineStyle,
              };
            }),
          )
          .toEqual({
            activeIsDialog: true,
            closeFocused: false,
            closeFocusVisible: false,
            closeOutlineStyle: "none",
          });
      } else {
        await expect
          .poll(() =>
            page.evaluate(() => {
              const d = document.querySelector(
                '.yaniv-editor__overlay-portal [role="dialog"].ye-dialog-content',
              );
              const closeBtn = d?.querySelector<HTMLElement>(".ye-dialog-close");
              const input = d?.querySelector<HTMLInputElement>("input.ye-input");
              if (!d || !closeBtn || !input) return null;
              return {
                activeIsInput: document.activeElement === input,
                closeFocused: document.activeElement === closeBtn || closeBtn.matches(":focus"),
                closeFocusVisible: closeBtn.matches(":focus-visible"),
                closeOutlineStyle: getComputedStyle(closeBtn).outlineStyle,
              };
            }),
          )
          .toEqual({
            activeIsInput: true,
            closeFocused: false,
            closeFocusVisible: false,
            closeOutlineStyle: "none",
          });
      }

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }

    // 先把焦点放在编辑器正文（模拟用户正在编辑时点击各类顶栏按钮/菜单）
    const lastParagraph = page.locator(".ProseMirror > p").last();
    await lastParagraph.click();

    const imageTrigger = page
      .locator(
        [
          '.yaniv-editor .ye-dropdown-btn[aria-label*="图片"]',
          '.yaniv-editor .ye-dropdown-btn[aria-label*="Image"]',
        ].join(", "),
      )
      .first();
    await expect(imageTrigger).toBeVisible({ timeout: 15_000 });

    // 1) 本地上传图片（非输入弹窗 -> 容器首焦）
    await imageTrigger.click();
    await page
      .locator('.yaniv-editor__overlay-portal [role="menuitem"]', {
        hasText: /本地上传|Local Upload/,
      })
      .first()
      .click();
    await assertDialogFocus("container");
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest(".ProseMirror"))))
      .toBe(true);

    // 2) 网络上传图片（输入弹窗 -> 输入框首焦）
    await imageTrigger.click();
    await page
      .locator('.yaniv-editor__overlay-portal [role="menuitem"]', {
        hasText: /网络上传|Web URL|From URL/,
      })
      .first()
      .click();
    await assertDialogFocus("input");

    // 3) 上传视频（非输入弹窗 -> 容器首焦）
    await page
      .locator(
        [
          '.yaniv-editor .ye-toolbar-button[aria-label*="视频"]',
          '.yaniv-editor .ye-toolbar-button[aria-label*="Video"]',
        ].join(", "),
      )
      .first()
      .click();
    await assertDialogFocus("container");

    // 4) 插入链接（输入弹窗 -> 输入框首焦）
    await page
      .locator(
        [
          '.yaniv-editor .ye-toolbar-button[aria-label*="链接"]',
          '.yaniv-editor .ye-toolbar-button[aria-label*="Link"]',
        ].join(", "),
      )
      .first()
      .click();
    await assertDialogFocus("input");

    // 5) 插入模板（非输入弹窗 -> 容器首焦）
    await page
      .locator(
        [
          '.yaniv-editor .ye-toolbar-button[aria-label*="模板"]',
          '.yaniv-editor .ye-toolbar-button[aria-label*="Template"]',
        ].join(", "),
      )
      .first()
      .click();
    await assertDialogFocus("container");

    // 6) 图库（非输入弹窗 -> 容器首焦）
    await page
      .locator(
        [
          '.yaniv-editor .ye-toolbar-button[aria-label*="图库"]',
          '.yaniv-editor .ye-toolbar-button[aria-label*="Gallery"]',
        ].join(", "),
      )
      .first()
      .click();
    await assertDialogFocus("container");

    // 7) 导入 Word（非输入弹窗 -> 容器首焦）与导出 Word（输入弹窗 -> 输入框首焦）
    const wordTrigger = page.locator('.yaniv-editor .ye-dropdown-btn[aria-label*="Word"]').first();
    await wordTrigger.click();
    await page
      .locator('.yaniv-editor__overlay-portal [role="menuitem"]', {
        hasText: /导入 Word|Import Word/,
      })
      .first()
      .click();
    await assertDialogFocus("container");

    await wordTrigger.click();
    await page
      .locator('.yaniv-editor__overlay-portal [role="menuitem"]', {
        hasText: /导出 Word|Export Word/,
      })
      .first()
      .click();
    await assertDialogFocus("input");

    // 8) 查找替换（非模态输入弹窗 -> 查找输入框首焦）
    await page
      .locator(
        [
          '.yaniv-editor .ye-toolbar-button[aria-label*="查找"]',
          '.yaniv-editor .ye-toolbar-button[aria-label*="Find"]',
        ].join(", "),
      )
      .first()
      .click();
    await assertDialogFocus("input");

    // 9) 链接气泡 -> 编辑链接（输入弹窗 -> 输入框首焦）
    const link = page.locator(".ProseMirror a[href='https://example.com']");
    await link.selectText();
    await page.waitForTimeout(350);
    const editLinkBtn = page
      .locator(".yaniv-editor__overlay-portal .link-bubble-menu .link-action-btn")
      .first();
    await expect(editLinkBtn).toBeVisible();
    await editLinkBtn.click();
    await assertDialogFocus("input");

    assertNoRuntimeErrors(errors, "all editor dialogs initial focus");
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

    await expect
      .poll(() =>
        page.evaluate(() => {
          const d = document.querySelector(
            '.yaniv-editor__overlay-portal [role="dialog"].ai-settings-modal',
          );
          const closeBtn = d?.querySelector<HTMLElement>(".ye-dialog-close");
          if (!d || !closeBtn) return null;
          return {
            activeIsDialog: document.activeElement === d,
            closeFocused: document.activeElement === closeBtn || closeBtn.matches(":focus"),
            closeFocusVisible: closeBtn.matches(":focus-visible"),
            closeOutlineStyle: getComputedStyle(closeBtn).outlineStyle,
          };
        }),
      )
      .toEqual({
        activeIsDialog: true,
        closeFocused: false,
        closeFocusVisible: false,
        closeOutlineStyle: "none",
      });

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

  test("table multi-cell drag keeps native ::selection and caret transparent under ProseMirror-hideselection", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await readEditorHtml(page);

    // 插入一张 4x5 空表格，模拟跨行纵向拖选单元格时中间经过多个空单元格的场景
    await page.evaluate(() => {
      const ed = (window as unknown as { __yanivE2eEditor: Record<string, any> }).__yanivE2eEditor;
      ed.chain().focus("end").insertTable({ rows: 4, cols: 5, withHeaderRow: true }).run();
    });

    const table = page.locator(".ProseMirror table").last();
    await expect(table).toBeVisible();
    await table.evaluate((el) => el.scrollIntoView({ block: "center" }));

    const startCell = table.locator("tr").nth(1).locator("td, th").nth(2);
    const endCell = table.locator("tr").nth(2).locator("td, th").nth(2);
    const bypassedCell = table.locator("tr").nth(1).locator("td, th").nth(3);

    const startBox = await startCell.boundingBox();
    const endBox = await endCell.boundingBox();
    expect(startBox && endBox).toBeTruthy();

    // 先点击起始单元格使光标停留在起始格内（复现 Chrome mouseDown.delaySelUpdate() 延迟加 ProseMirror-hideselection 的真实路径），
    // 再按住鼠标左键不松，从 (row 2, col 3) 纵向拖到 (row 3, col 3)
    await startCell.click();
    await page.mouse.move(startBox!.x + startBox!.width / 2, startBox!.y + startBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(endBox!.x + endBox!.width / 2, endBox!.y + endBox!.height / 2, {
      steps: 8,
    });

    const duringDrag = await page.evaluate(() => {
      const pm = document.querySelector(".yaniv-editor .ProseMirror");
      const lastTable = pm?.querySelectorAll("table");
      const targetTable = lastTable?.[lastTable.length - 1];
      const bypassedP = targetTable
        ?.querySelectorAll("tr")[1]
        ?.querySelectorAll("td, th")[3]
        ?.querySelector("p");
      return {
        selectedCells: targetTable?.querySelectorAll(".selectedCell").length ?? 0,
        tableCaretColor: targetTable ? getComputedStyle(targetTable).caretColor : "",
        bypassedSelectionBg: bypassedP
          ? getComputedStyle(bypassedP, "::selection").backgroundColor
          : "",
      };
    });

    expect(duringDrag.selectedCells).toBe(2);
    expect(duringDrag.tableCaretColor).toBe("rgba(0, 0, 0, 0)");
    expect(duringDrag.bypassedSelectionBg).toBe("rgba(0, 0, 0, 0)");

    await page.mouse.up();

    // 松手后二维 CellSelection 仍处于 hideselection 态且中间空单元格无原生选区色
    const afterDrag = await bypassedCell.locator("p").evaluate((p) => {
      const pm = document.querySelector(".yaniv-editor .ProseMirror");
      return {
        hasHideSelection: pm?.classList.contains("ProseMirror-hideselection") ?? false,
        caretColor: pm ? getComputedStyle(pm).caretColor : "",
        selectionBg: getComputedStyle(p, "::selection").backgroundColor,
      };
    });
    expect(afterDrag.hasHideSelection).toBe(true);
    expect(afterDrag.caretColor).toBe("rgba(0, 0, 0, 0)");
    expect(afterDrag.selectionBg).toBe("rgba(0, 0, 0, 0)");

    // 对照：切回普通文本后，品牌选区色依然正常生效
    const normalP = page.locator(".ProseMirror > p").first();
    await normalP.scrollIntoViewIfNeeded();
    await normalP.click();
    await expect(page.locator(".yaniv-editor .ProseMirror")).not.toHaveClass(
      /ProseMirror-hideselection/,
    );
    const normalSelectionBg = await normalP.evaluate(
      (p) => getComputedStyle(p, "::selection").backgroundColor,
    );
    expect(normalSelectionBg).not.toBe("rgba(0, 0, 0, 0)");

    assertNoRuntimeErrors(errors, "table multi-cell drag hideselection");
  });
});
