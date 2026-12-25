import { expect, test, type Page } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  setDemoSelect,
} from "./helpers";

/** 通过编辑器实例构造可滚动长文档并注入目标内容 */
async function setupScrollableContent(page: Page, html: string) {
  await page.evaluate((contentHtml) => {
    const app = (document.querySelector("#app") as { __vue_app__?: any })?.__vue_app__;
    const seen = new Set();
    const stack = [app?._instance];
    let editor: any = null;
    while (stack.length && !editor) {
      const inst = stack.pop();
      if (!inst || seen.has(inst)) continue;
      seen.add(inst);
      const state = inst.setupState || {};
      for (const key of Object.keys(state)) {
        const raw = state[key];
        const value = raw && typeof raw === "object" && "value" in raw ? raw.value : raw;
        if (value && value.state && value.view && typeof value.getHTML === "function") {
          editor = value;
          break;
        }
      }
      const walk = (vnode: any) => {
        if (!vnode || typeof vnode !== "object") return;
        if (vnode.component) stack.push(vnode.component);
        if (Array.isArray(vnode.children)) vnode.children.forEach(walk);
        else if (vnode.children && typeof vnode.children === "object") {
          Object.values(vnode.children).forEach((c) => Array.isArray(c) && c.forEach(walk));
        }
      };
      walk(inst.subTree);
    }
    if (!editor) throw new Error("Failed to locate YanivEditor instance");
    (window as unknown as { __scrollE2eEditor: any }).__scrollE2eEditor = editor;
    editor.commands.setContent(contentHtml);
  }, html);
}

async function scrollDocContainerTo(page: Page, scrollTop: number) {
  await page.evaluate((top) => {
    const container = document.querySelector(".yaniv-editor .document-container");
    if (!(container instanceof HTMLElement)) {
      throw new Error("Missing .document-container");
    }
    container.scrollTop = top;
    container.dispatchEvent(new Event("scroll", { bubbles: false }));
  }, scrollTop);
  await page.waitForTimeout(120);
}

const FILLER_PARAGRAPHS = Array.from(
  { length: 22 },
  (_, idx) => `<p>滚动占位段落 ${idx + 1}：用于撑开文档高度以便验证浮层随内容区平滑滚动。</p>`,
).join("");

test.describe("Overlay scroll-follow & clip boundary governance", () => {
  test("video bubble menu follows .document-container scroll, hides out of clip, and reappears on scroll back", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await page.waitForTimeout(200);

    const html = [
      FILLER_PARAGRAPHS,
      '<video src="https://example.com/demo.mp4" width="480" height="240" controls="true"></video>',
      FILLER_PARAGRAPHS,
    ].join("");
    await setupScrollableContent(page, html);

    // 滚动到视频居中可见并选中视频
    const videoWrapper = page.locator(".ProseMirror .video-wrapper").first();
    await videoWrapper.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await videoWrapper.click();

    const videoMenu = page.locator(".yaniv-editor__overlay-portal .video-bubble-menu");
    await expect(videoMenu).toBeVisible({ timeout: 10_000 });

    const initial = await page.evaluate(() => {
      const container = document.querySelector(".yaniv-editor .document-container") as HTMLElement;
      const video = document.querySelector(".ProseMirror .video-wrapper") as HTMLElement;
      const menu = document.querySelector(
        ".yaniv-editor__overlay-portal .video-bubble-menu",
      ) as HTMLElement;
      return {
        scrollTop: container.scrollTop,
        containerTop: container.getBoundingClientRect().top,
        videoTop: video.getBoundingClientRect().top,
        menuTop: menu.getBoundingClientRect().top,
        menuBottom: menu.getBoundingClientRect().bottom,
      };
    });

    // 初始菜单应在视频上方且位于文档可视区内（不盖住顶栏工具栏）
    expect(initial.menuTop).toBeGreaterThanOrEqual(initial.containerTop);

    // 1) 向下滚动 140px：视频向上移动 140px，菜单必须与视频同步上移（绝不悬空停在原地）
    await scrollDocContainerTo(page, initial.scrollTop + 140);

    const afterSmallScroll = await page.evaluate(() => {
      const container = document.querySelector(".yaniv-editor .document-container") as HTMLElement;
      const video = document.querySelector(".ProseMirror .video-wrapper") as HTMLElement;
      const menu = document.querySelector(
        ".yaniv-editor__overlay-portal .video-bubble-menu",
      ) as HTMLElement;
      return {
        containerTop: container.getBoundingClientRect().top,
        containerBottom: container.getBoundingClientRect().bottom,
        videoTop: video.getBoundingClientRect().top,
        menuTop: menu.getBoundingClientRect().top,
        menuBottom: menu.getBoundingClientRect().bottom,
        visibility: getComputedStyle(menu).visibility,
      };
    });

    expect(afterSmallScroll.visibility).toBe("visible");
    const videoDelta = afterSmallScroll.videoTop - initial.videoTop;
    expect(Math.abs(videoDelta)).toBeGreaterThan(100);
    // 菜单须严格随视频移动（贴顶栏钳制或翻转时仍在文档裁剪区内），绝不悬空在原位
    const expectedFollowTop = Math.max(afterSmallScroll.containerTop, initial.menuTop + videoDelta);
    expect(Math.abs(afterSmallScroll.menuTop - initial.menuTop)).toBeGreaterThan(50);
    expect(afterSmallScroll.menuTop).toBeGreaterThanOrEqual(afterSmallScroll.containerTop - 1);
    expect(afterSmallScroll.menuBottom).toBeLessThanOrEqual(afterSmallScroll.containerBottom + 1);
    if (afterSmallScroll.menuBottom <= afterSmallScroll.videoTop + 2) {
      expect(Math.abs(afterSmallScroll.menuTop - expectedFollowTop)).toBeLessThanOrEqual(16);
    }

    // 2) 继续向下滚动直到视频完全滚出 .document-container 上边界：菜单必须自动隐藏
    await scrollDocContainerTo(page, initial.scrollTop + 950);

    await expect
      .poll(() =>
        page.evaluate(() => {
          const menu = document.querySelector(
            ".yaniv-editor__overlay-portal .video-bubble-menu",
          ) as HTMLElement | null;
          return menu ? getComputedStyle(menu).visibility : "detached";
        }),
      )
      .toBe("hidden");

    // 3) 滚回视频可视位置：菜单自动恢复可见并重新贴近视频
    await scrollDocContainerTo(page, initial.scrollTop);

    await expect
      .poll(() =>
        page.evaluate(() => {
          const menu = document.querySelector(
            ".yaniv-editor__overlay-portal .video-bubble-menu",
          ) as HTMLElement | null;
          return menu ? getComputedStyle(menu).visibility : "detached";
        }),
      )
      .toBe("visible");

    const restoredMenuTop = await videoMenu.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(restoredMenuTop - initial.menuTop)).toBeLessThanOrEqual(4);

    assertNoRuntimeErrors(errors, "video bubble menu scroll follow");
  });

  test("text floating menu follows scroll, stays within clip boundary, and hides when selection leaves viewport", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await page.waitForTimeout(200);

    const html = [
      FILLER_PARAGRAPHS,
      "<p>目标选中文本用于测试浮动工具栏滚动跟随能力</p>",
      FILLER_PARAGRAPHS,
    ].join("");
    await setupScrollableContent(page, html);

    const targetPara = page
      .locator(".ProseMirror p", { hasText: "目标选中文本用于测试浮动工具栏滚动跟随能力" })
      .first();
    await targetPara.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await targetPara.selectText();

    const floatingMenu = page.locator(".yaniv-editor__overlay-portal .floating-menu");
    await expect(floatingMenu).toBeVisible({ timeout: 10_000 });

    const before = await page.evaluate(() => {
      const container = document.querySelector(".yaniv-editor .document-container") as HTMLElement;
      const menu = document.querySelector(
        ".yaniv-editor__overlay-portal .floating-menu",
      ) as HTMLElement;
      return {
        scrollTop: container.scrollTop,
        containerTop: container.getBoundingClientRect().top,
        menuTop: menu.getBoundingClientRect().top,
      };
    });

    // 向下滚动 120px，文本上移 120px，浮动工具栏同步上移
    await scrollDocContainerTo(page, before.scrollTop + 120);

    const moved = await page.evaluate(() => {
      const container = document.querySelector(".yaniv-editor .document-container") as HTMLElement;
      const menu = document.querySelector(
        ".yaniv-editor__overlay-portal .floating-menu",
      ) as HTMLElement;
      return {
        containerTop: container.getBoundingClientRect().top,
        menuTop: menu.getBoundingClientRect().top,
        visibility: getComputedStyle(menu).visibility,
      };
    });

    expect(moved.visibility).toBe("visible");
    expect(Math.abs(moved.menuTop - (before.menuTop - 120))).toBeLessThanOrEqual(4);
    expect(moved.menuTop).toBeGreaterThanOrEqual(moved.containerTop - 1);

    // 滚出可视区后自动隐藏
    await scrollDocContainerTo(page, before.scrollTop + 900);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const menu = document.querySelector(
            ".yaniv-editor__overlay-portal .floating-menu",
          ) as HTMLElement | null;
          return menu ? getComputedStyle(menu).visibility : "detached";
        }),
      )
      .toBe("hidden");

    // 滚回后自动恢复可见并回到原相对位置
    await scrollDocContainerTo(page, before.scrollTop);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const menu = document.querySelector(
            ".yaniv-editor__overlay-portal .floating-menu",
          ) as HTMLElement | null;
          return menu ? getComputedStyle(menu).visibility : "detached";
        }),
      )
      .toBe("visible");
    const restoredTop = await floatingMenu.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(restoredTop - before.menuTop)).toBeLessThanOrEqual(4);

    assertNoRuntimeErrors(errors, "text floating menu scroll follow");
  });

  test("async LinkBubbleMenu follows scroll, hides out of clip, and reappears on scroll back", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await page.waitForTimeout(200);

    const html = [
      FILLER_PARAGRAPHS,
      '<p>请查看 <a href="https://example.com/docs">示例文档链接</a> 滚动跟随效果</p>',
      FILLER_PARAGRAPHS,
    ].join("");
    await setupScrollableContent(page, html);

    const targetLink = page.locator(".ProseMirror a", { hasText: "示例文档链接" }).first();
    await targetLink.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await targetLink.selectText();

    const linkMenu = page.locator(".yaniv-editor__overlay-portal .link-bubble-menu");
    await expect(linkMenu).toBeVisible({ timeout: 10_000 });

    const before = await page.evaluate(() => {
      const container = document.querySelector(".yaniv-editor .document-container") as HTMLElement;
      const menu = document.querySelector(
        ".yaniv-editor__overlay-portal .link-bubble-menu",
      ) as HTMLElement;
      return {
        scrollTop: container.scrollTop,
        containerTop: container.getBoundingClientRect().top,
        menuTop: menu.getBoundingClientRect().top,
      };
    });

    await scrollDocContainerTo(page, before.scrollTop + 100);
    const movedTop = await linkMenu.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(movedTop - (before.menuTop - 100))).toBeLessThanOrEqual(4);
    expect(movedTop).toBeGreaterThanOrEqual(before.containerTop - 1);

    await scrollDocContainerTo(page, before.scrollTop + 900);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const menu = document.querySelector(
            ".yaniv-editor__overlay-portal .link-bubble-menu",
          ) as HTMLElement | null;
          return menu ? getComputedStyle(menu).visibility : "detached";
        }),
      )
      .toBe("hidden");

    await scrollDocContainerTo(page, before.scrollTop);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const menu = document.querySelector(
            ".yaniv-editor__overlay-portal .link-bubble-menu",
          ) as HTMLElement | null;
          return menu ? getComputedStyle(menu).visibility : "detached";
        }),
      )
      .toBe("visible");

    assertNoRuntimeErrors(errors, "async link bubble menu scroll follow");
  });

  test("slash BlockPickerMenu follows .document-container scroll and closes when anchor scrolls out", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await setDemoSelect(page, "方案", "Notion");
    await expectEditorReady(page);
    await page.waitForTimeout(200);

    const html = [FILLER_PARAGRAPHS, "<p></p>", FILLER_PARAGRAPHS].join("");
    await setupScrollableContent(page, html);

    // 聚焦中间空段落并输入 / 打开斜杠命令菜单
    const middlePara = page.locator(".ProseMirror > p").nth(22);
    await middlePara.scrollIntoViewIfNeeded();
    await middlePara.click();
    await page.keyboard.type("/");

    const picker = page.locator(".yaniv-editor__overlay-portal .block-picker-menu");
    await expect(picker).toBeVisible({ timeout: 10_000 });

    const before = await page.evaluate(() => {
      const container = document.querySelector(".yaniv-editor .document-container") as HTMLElement;
      const menu = document.querySelector(
        ".yaniv-editor__overlay-portal .block-picker-menu",
      ) as HTMLElement;
      return {
        scrollTop: container.scrollTop,
        menuTop: menu.getBoundingClientRect().top,
      };
    });

    // 向下微滚 80px，斜杠菜单随锚点同步移动
    await scrollDocContainerTo(page, before.scrollTop + 80);
    const afterMicroScroll = await picker.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(afterMicroScroll - before.menuTop)).toBeGreaterThan(20);

    // 滚出可视区后自动关闭
    await scrollDocContainerTo(page, before.scrollTop + 950);
    await expect(picker).toHaveCount(0);

    assertNoRuntimeErrors(errors, "slash block picker scroll follow");
  });

  test("ImageToolbar stays open after align click, FindReplaceDialog anchors inside .document-container, and TableToolbar uses single-row compact bar", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await page.waitForTimeout(200);

    const pngDataUri =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const html = [
      "<p>顶部段落用于测试查找替换面板定位</p>",
      `<p><img src="${pngDataUri}" alt="示例图" width="320" height="180" /></p>`,
      "<table><tbody><tr><th>列1</th><th>列2</th></tr><tr><td>A1</td><td>B1</td></tr></tbody></table>",
    ].join("");
    await setupScrollableContent(page, html);

    // 1) 图片点击「居中对齐」后保持选中态，气泡不闪退且 active 态亮起
    const img = page.locator(".ProseMirror img:not(.ProseMirror-separator)").first();
    await img.click();
    const imgMenu = page.locator(".yaniv-editor__overlay-portal .image-bubble-menu");
    await expect(imgMenu).toBeVisible({ timeout: 10_000 });
    const alignCenterBtn = imgMenu.locator(".image-menu-btn").nth(1);
    await alignCenterBtn.click();
    await page.waitForTimeout(150);
    await expect(imgMenu).toBeVisible();
    await expect(alignCenterBtn).toHaveClass(/active/);

    // 2) 查找与替换弹窗停在 .document-container 右上角内侧，不压顶栏且不超出容器右界
    await page.locator(".ProseMirror p").first().click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
    const findDialog = page.locator('.yaniv-editor__overlay-portal [role="dialog"]').first();
    await expect(findDialog).toBeVisible({ timeout: 10_000 });
    const findBounds = await page.evaluate(() => {
      const container = document.querySelector(".yaniv-editor .document-container") as HTMLElement;
      const dialog = document.querySelector(
        '.yaniv-editor__overlay-portal [role="dialog"]',
      ) as HTMLElement;
      const cr = container.getBoundingClientRect();
      const dr = dialog.getBoundingClientRect();
      return {
        containerTop: cr.top,
        containerRight: cr.right,
        dialogTop: dr.top,
        dialogRight: dr.right,
      };
    });
    expect(findBounds.dialogTop).toBeGreaterThanOrEqual(findBounds.containerTop);
    expect(findBounds.dialogRight).toBeLessThanOrEqual(findBounds.containerRight + 1);
    await page.keyboard.press("Escape");

    // 3) 表格气泡工具栏渲染为单行紧凑胶囊（高度 <= 56px，不再是 112px 三行大方盒）
    const cell1 = page.locator(".ProseMirror table tr").nth(1).locator("td").nth(0);
    const cell2 = page.locator(".ProseMirror table tr").nth(1).locator("td").nth(1);
    const b1 = (await cell1.boundingBox())!;
    const b2 = (await cell2.boundingBox())!;
    await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2);
    await page.mouse.down();
    await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2, { steps: 8 });
    await page.mouse.up();
    const tableMenu = page.locator(".yaniv-editor__overlay-portal .table-bubble-menu");
    await expect(tableMenu).toBeVisible({ timeout: 10_000 });
    const tableMenuBox = (await tableMenu.boundingBox())!;
    expect(tableMenuBox.height).toBeLessThanOrEqual(56);

    assertNoRuntimeErrors(errors, "image align keep-open, find dialog anchor & compact table bar");
  });
});
