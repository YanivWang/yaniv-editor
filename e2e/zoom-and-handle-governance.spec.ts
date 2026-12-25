import { expect, test, type Page } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  readEditorHtml,
  setDemoSelect,
} from "./helpers";

const SAMPLE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAA8CAIAAAAiz+n/AAAAaklEQVR42u3QQQ0AAAgEoEtnMDMZ0BbOBxsJSPVwIApEi0a0aNEWRItGtGjRFkSLRrRo0YgWjWjRohEtGtGiRSNaNKJFi0a0aESLFo1o0YgWLRrRohEtWjSiRSNatGhEi0a0aNGIFo3oXxYZTcHo/SoS2wAAAABJRU5ErkJggg==";

/**
 * 通过底栏缩放按钮将编辑器调整到目标缩放百分比，并等待 `.document-pages` CSS 缩放过渡完成。
 */
async function setZoomPercent(page: Page, targetPercent: number): Promise<void> {
  const zoomBar = page.locator(".zoom-controls").first();
  await expect(zoomBar).toBeVisible();

  const readCurrent = async () => {
    const text = (await zoomBar.locator(".zoom-level").textContent()) ?? "100%";
    return Number.parseInt(text.replace("%", "").trim(), 10);
  };

  const minusBtn = zoomBar.locator("button").filter({ hasText: "-" }).first();
  const plusBtn = zoomBar.locator("button").filter({ hasText: "+" }).first();

  let guard = 0;
  while ((await readCurrent()) !== targetPercent && guard < 25) {
    const cur = await readCurrent();
    if (cur > targetPercent) {
      await minusBtn.click();
    } else {
      await plusBtn.click();
    }
    guard += 1;
  }

  await expect(zoomBar.locator(".zoom-level")).toHaveText(`${targetPercent}%`);
  // 等待 .document-pages 的 transform 过渡（0.2s ease）彻底稳定
  await page.waitForTimeout(260);
}

async function setFeatureOverride(
  page: Page,
  featureLabel: string,
  optionTitle: string,
): Promise<void> {
  const item = page.locator(".demo-overrides__item").filter({
    has: page.locator(".demo-overrides__label", { hasText: featureLabel }),
  });
  await item.getByRole("combobox").click();
  const listbox = page.locator('[role="listbox"]:visible').last();
  await listbox.locator(`[role="option"][title="${optionTitle}"]`).click();
  await expect(page.locator('[role="listbox"]:visible')).toHaveCount(0);
}

async function setEditorHtmlInPage(page: Page, html: string): Promise<void> {
  const ok = await page.evaluate((nextHtml) => {
    const app = (
      document.querySelector("#app") as unknown as { __vue_app__: { _instance: unknown } }
    ).__vue_app__;
    const seen = new Set();
    const stack = [app._instance];
    while (stack.length) {
      const inst = stack.pop() as {
        setupState?: Record<string, unknown>;
        subTree?: unknown;
      } | null;
      if (!inst || seen.has(inst)) continue;
      seen.add(inst);
      const state = inst.setupState ?? {};
      for (const key of Object.keys(state)) {
        const raw = state[key] as { value?: unknown } | unknown;
        const value = raw && typeof raw === "object" && "value" in raw ? raw.value : raw;
        if (
          value &&
          typeof value === "object" &&
          "state" in value &&
          "view" in value &&
          typeof (value as { getHTML?: unknown }).getHTML === "function"
        ) {
          (
            value as {
              commands: { setContent: (content: string) => boolean };
            }
          ).commands.setContent(nextHtml);
          return true;
        }
      }
      const walk = (vnode: unknown) => {
        if (!vnode || typeof vnode !== "object") return;
        const v = vnode as { component?: unknown; children?: unknown };
        if (v.component) stack.push(v.component);
        if (Array.isArray(v.children)) v.children.forEach(walk);
        else if (v.children && typeof v.children === "object") {
          Object.values(v.children as Record<string, unknown>).forEach(
            (c) => Array.isArray(c) && c.forEach(walk),
          );
        }
      };
      walk(inst.subTree);
    }
    return false;
  }, html);
  expect(ok, "应在页面中找到活跃 tiptap Editor 实例并完成 setContent").toBe(true);
}

/**
 * 在真实 Chromium DOM 上对拖拽手柄及原生动态块菜单执行 WAI-ARIA / axe 同级规则扫描：
 * - nested-interactive: 禁止 `<button>` 嵌套 `<button>` 或交互 role 嵌套
 * - aria-required-children: `[role="menu"]` 仅允许 `menuitem` / `separator` / `none` / `presentation`
 * - button-name / menuitem-name: 所有可见或可聚焦交互控件均具备非空可访问名称
 * - aria-hidden-focus: `aria-hidden="true"` 容器不得包含 `tabindex >= 0` 或当前焦点元素
 */
async function runNativeMenuA11yAudit(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const violations: string[] = [];

    const computeName = (el: Element): string => {
      const ariaLabel = el.getAttribute("aria-label")?.trim();
      if (ariaLabel) return ariaLabel;
      const text = el.textContent?.trim();
      if (text) return text;
      const title = el.getAttribute("title")?.trim();
      return title ?? "";
    };

    for (const ctrl of document.querySelectorAll(".drag-handle, .drag-handle-plus")) {
      if (ctrl.getAttribute("aria-hidden") === "true") {
        const tabIdx = Number.parseInt(ctrl.getAttribute("tabindex") ?? "0", 10);
        if (tabIdx >= 0) {
          violations.push(`aria-hidden-focus: ${ctrl.className} 处于隐藏态但 tabindex=${tabIdx}`);
        }
        if (document.activeElement === ctrl) {
          violations.push(`aria-hidden-focus: ${ctrl.className} 处于 aria-hidden 但仍持有焦点`);
        }
      }
      if (!computeName(ctrl)) {
        violations.push(`button-name: ${ctrl.className} 缺少可访问名称`);
      }
    }

    for (const menu of document.querySelectorAll(
      '.drag-handle-menu[role="menu"], .drag-handle-menu [role="menu"]',
    )) {
      for (const btn of menu.querySelectorAll("button")) {
        if (btn.querySelector("button, a[href], input, [tabindex='0']")) {
          violations.push(
            `nested-interactive: menuitem(${btn.dataset.itemId ?? ""}) 内部存在嵌套交互元素`,
          );
        }
        if (!computeName(btn)) {
          violations.push(`menuitem-name: menuitem(${btn.dataset.itemId ?? ""}) 缺少可访问名称`);
        }
        if (!btn.hasAttribute("tabindex")) {
          violations.push(
            `focusable-role: menuitem(${btn.dataset.itemId ?? ""}) 缺少显式 tabindex`,
          );
        }
      }

      const collectOwnedAccessibilityChildren = (container: Element): Element[] => {
        const result: Element[] = [];
        for (const child of Array.from(container.children)) {
          const style = window.getComputedStyle(child);
          if (style.display === "none" || style.visibility === "hidden") continue;
          if (child.getAttribute("aria-hidden") === "true") continue;
          const role = child.getAttribute("role");
          if (role === "none" || role === "presentation") {
            // WAI-ARIA 1.2：role="none"/"presentation" 语义透明，必须递归穿透其可见子元素，防止漏检 menu > none > menu
            result.push(...collectOwnedAccessibilityChildren(child));
          } else {
            result.push(child);
          }
        }
        return result;
      };

      for (const ownedChild of collectOwnedAccessibilityChildren(menu)) {
        const role = ownedChild.getAttribute("role");
        if (
          !role ||
          !["menuitem", "menuitemcheckbox", "menuitemradio", "group", "separator"].includes(role)
        ) {
          violations.push(
            `aria-required-children: [role="menu"] 无障碍直系子元素含非法角色 <${ownedChild.tagName.toLowerCase()} role="${role ?? ""}">`,
          );
        }
      }
    }

    return violations;
  });
}

test.describe("v0.5.0 阶段 1B：50%–200% 缩放几何、分页观测与手柄无障碍治理", () => {
  test("G2：50% / 150% / 200% 缩放下中下部块的拖拽手柄与 + 号精准对齐且左留白正常命中", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    // 200% 缩放下 A4 页面视觉宽度达 1588px（另加左侧留白与 Demo 侧栏），使用桌面宽屏视口避免左留白被侧栏裁切遮挡
    await page.setViewportSize({ width: 2200, height: 1080 });
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    // 保持具备底栏缩放条的方案，通过 features 覆盖开启「拖拽块」以同时拥有 ZoomBar 与 DragHandle
    await setFeatureOverride(page, "拖拽块", "强制开");
    await expectEditorReady(page);
    await setEditorHtmlInPage(
      page,
      "<p>第一段基线内容</p><p>第二段过渡内容</p><p>第三段中下部缩放对齐探测目标块</p><p>第四段底部参照块</p>",
    );

    for (const zoom of [50, 150, 200]) {
      await setZoomPercent(page, zoom);

      // 选择第 3 个顶层块（具备显著非零局部 Y 坐标，若未做缩放逆变换在 150%/200% 下会偏移上百像素）
      const targetBlock = page.locator(".ProseMirror > *").nth(2);
      await targetBlock.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(80);

      const blockBox = await targetBlock.boundingBox();
      expect(blockBox, `zoom=${zoom}% 目标块应有有效视觉包围盒`).not.toBeNull();

      // 按缩放比例移入左侧留白 gutter
      const scale = zoom / 100;
      const probeX = blockBox!.x - Math.max(8, Math.round(14 * scale));
      const probeY = blockBox!.y + blockBox!.height / 2;
      await page.mouse.move(probeX, probeY);

      const handle = page.locator(".drag-handle.is-visible").first();
      const plus = page.locator(".drag-handle-plus.is-visible").first();
      await expect(handle, `zoom=${zoom}% 应命中并展示拖拽手柄`).toBeVisible({ timeout: 5000 });
      await expect(plus, `zoom=${zoom}% 应同步展示 + 号按钮`).toBeVisible({ timeout: 5000 });

      const handleBox = await handle.boundingBox();
      const plusBox = await plus.boundingBox();
      expect(handleBox && plusBox).toBeTruthy();

      // 水平 X 轴几何关系：plus 位于 handle 左侧，handle 位于正文块左侧留白且绝不侵入正文文字区，间距随缩放系数成正比
      expect(
        plusBox!.x + plusBox!.width,
        `zoom=${zoom}% + 号应位于六点手柄左侧`,
      ).toBeLessThanOrEqual(handleBox!.x + 2);
      expect(
        handleBox!.x + handleBox!.width,
        `zoom=${zoom}% 六点手柄应位于正文块左边界外侧留白`,
      ).toBeLessThanOrEqual(blockBox!.x + 2);
      const expectedHorizontalOffset = 30 * scale;
      expect(
        Math.abs(blockBox!.x - handleBox!.x - expectedHorizontalOffset),
        `zoom=${zoom}% 手柄水平偏移应按缩放比例成正比（期望 ~${expectedHorizontalOffset}px）`,
      ).toBeLessThanOrEqual(8);

      const blockCenterY = blockBox!.y + blockBox!.height / 2;
      const handleCenterY = handleBox!.y + handleBox!.height / 2;
      // 手柄中心与目标块视觉垂直中心误差严格收敛在 <= 8px 以内
      expect(
        Math.abs(handleCenterY - blockCenterY),
        `zoom=${zoom}% 下手柄垂直中心(${handleCenterY})应精确贴合目标块垂直中心(${blockCenterY})`,
      ).toBeLessThanOrEqual(8);
    }

    assertNoRuntimeErrors(errors, "zoom drag handle alignment");
  });

  test("G2：150% 与 50% 缩放下图片 Pointer Events 拖拽缩放按逆比例写入文档布局宽度", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    // 150% 缩放下 transform: scale 不扩展布局 scrollHeight，将图片置于文档中上部确保缩放后仍完全位于可视区
    await setEditorHtmlInPage(
      page,
      `<p>缩放图片基线</p><img src="${SAMPLE_PNG}"><p>缩放图片尾段</p>`,
    );
    const image = page.locator('.ProseMirror img[src^="data:image/png"]').last();
    await expect(image).toBeVisible();

    // 1. 150% 缩放下：向右拖动视觉 150px，文档布局像素增量应约为 150 / 1.5 = +100px（而非 +150px）
    await setZoomPercent(page, 150);
    await image.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await image.click();

    const handle = page.locator(".ProseMirror .resize-handle").last();
    await expect(handle).toBeVisible();

    const baseLayoutWidth150 = await image.evaluate((el) => (el as HTMLElement).offsetWidth);
    await handle.hover();
    const grip150 = await handle.boundingBox();
    expect(grip150).not.toBeNull();

    await page.mouse.down();
    await page.mouse.move(grip150!.x + 150, grip150!.y + 10, { steps: 10 });
    await page.mouse.up();

    const htmlAfter150 = await readEditorHtml(page);
    const docWidth150 = Number(/<img[^>]*style="[^"]*width:\s*(\d+)px/.exec(htmlAfter150)?.[1]);
    expect(docWidth150).toBeGreaterThan(0);
    const delta150 = docWidth150 - baseLayoutWidth150;
    expect(
      delta150,
      `150% 缩放拖动视觉 150px，布局增量应接近 100px（实测 ${delta150}px）`,
    ).toBeGreaterThanOrEqual(80);
    expect(delta150).toBeLessThanOrEqual(120);

    // 2. 50% 缩放下：向右拖动视觉 60px，文档布局像素增量应约为 60 / 0.5 = +120px（而非 +60px）
    await setZoomPercent(page, 50);
    await image.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await image.click();
    await expect(handle).toBeVisible();

    await handle.hover();
    const grip50 = await handle.boundingBox();
    expect(grip50).not.toBeNull();

    await page.mouse.down();
    await page.mouse.move(grip50!.x + 60, grip50!.y + 5, { steps: 10 });
    await page.mouse.up();

    const htmlAfter50 = await readEditorHtml(page);
    const docWidth50 = Number(/<img[^>]*style="[^"]*width:\s*(\d+)px/.exec(htmlAfter50)?.[1]);
    const delta50 = docWidth50 - docWidth150;
    expect(
      delta50,
      `50% 缩放拖动视觉 60px，布局增量应接近 120px（实测 ${delta50}px）`,
    ).toBeGreaterThanOrEqual(95);
    expect(delta50).toBeLessThanOrEqual(145);

    assertNoRuntimeErrors(errors, "zoom image pointer resize");
  });

  test("G2：CodeBlockLanguageBadge 在缩放切换过渡结束及上方内容撑高后精准贴合代码块左上角", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    await setEditorHtmlInPage(
      page,
      '<p><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="spacer" /></p><pre><code class="language-typescript">const answer = 42;\nconsole.log(answer);</code></pre>',
    );

    const pre = page.locator(".ProseMirror pre").first();
    await expect(pre).toBeVisible();
    await pre.click();

    const badge = page.locator(".code-block-language-badge").first();
    await expect(badge).toBeVisible();

    // 切换到 150% 缩放，验证过渡结束后角标依然紧贴 <pre> 左上角内侧
    await setZoomPercent(page, 150);
    await pre.click();
    await page.waitForTimeout(80);

    const preBox150 = await pre.boundingBox();
    const badgeBox150 = await badge.boundingBox();
    expect(preBox150 && badgeBox150).toBeTruthy();
    expect(Math.abs(badgeBox150!.x - preBox150!.x)).toBeLessThanOrEqual(36);
    expect(Math.abs(badgeBox150!.y - preBox150!.y)).toBeLessThanOrEqual(32);

    // 模拟代码块上方异步媒体加载完成后撑高（SAMPLE_PNG 60px 在 150% 缩放下真实撑高约 90px，单页未满 A4 min-height 时靠 load 捕获重定位）
    await page.evaluate((pngSrc) => {
      const img = document.querySelector(".ProseMirror img") as HTMLImageElement | null;
      if (img) {
        img.style.display = "block";
        img.src = pngSrc;
      }
    }, SAMPLE_PNG);
    await page.waitForTimeout(160);

    const preBoxPushed = await pre.boundingBox();
    const badgeBoxPushed = await badge.boundingBox();
    expect(preBoxPushed!.y).toBeGreaterThan(preBox150!.y + 70);
    expect(Math.abs(badgeBoxPushed!.y - preBoxPushed!.y)).toBeLessThanOrEqual(32);

    assertNoRuntimeErrors(errors, "code block language badge zoom & resize");
  });

  test("H2：ResizeObserver 页码估算在长文档撑高后更新，且在 50%–150% 缩放切换时保持页数恒定", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    const readPages = async (): Promise<number> => {
      const text = (await page.locator(".zoom-controls .page-info").first().textContent()) ?? "";
      const match = /(\d+)/.exec(text);
      return match ? Number(match[1]) : 0;
    };

    // 注入约 90 个段落撑出多页 A4 高度
    const longHtml = Array.from(
      { length: 90 },
      (_, idx) => `<p>第 ${idx + 1} 段用于验证 ResizeObserver 分页估算稳定性与缩放恒定性。</p>`,
    ).join("");
    await setEditorHtmlInPage(page, longHtml);

    await expect
      .poll(readPages, { message: "长文档写入后 ResizeObserver 应把页数更新至 >= 3 页" })
      .toBeGreaterThanOrEqual(3);
    const pagesAt100 = await readPages();

    await setZoomPercent(page, 150);
    expect(await readPages(), "150% transform: scale() 不得改变文档估算页数").toBe(pagesAt100);

    await setZoomPercent(page, 50);
    expect(await readPages(), "50% transform: scale() 不得改变文档估算页数").toBe(pagesAt100);

    assertNoRuntimeErrors(errors, "pagination resize observer & zoom invariance");
  });

  test("G3：DragHandle 隐藏态退出 Tab 序、原生动态块菜单完整键盘漫游转换块类型并通过无障碍审计", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await setDemoSelect(page, "方案", "Notion");
    await expectEditorReady(page);

    // 1. 鼠标移到角落使手柄处于隐藏态，断言隐藏态不参与 Tab 顺序且通过无障碍扫描
    await page.mouse.move(5, 5);
    await expect(page.locator(".drag-handle.is-visible")).toHaveCount(0);
    expect(await runNativeMenuA11yAudit(page)).toEqual([]);

    const hiddenHandle = page.locator(".drag-handle").first();
    await expect(hiddenHandle).toHaveAttribute("aria-hidden", "true");
    await expect(hiddenHandle).toHaveAttribute("tabindex", "-1");
    expect(await hiddenHandle.evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");

    // 2. 悬停第 2 个块（段落）激活手柄，聚焦手柄并用键盘 Enter 打开块菜单
    const target = page.locator(".ProseMirror > *").nth(1);
    expect(await target.evaluate((el) => el.tagName)).toBe("P");
    const box = await target.boundingBox();
    expect(box).not.toBeNull();

    await page.mouse.move(box!.x - 12, box!.y + box!.height / 2);
    const handle = page.locator(".drag-handle.is-visible").first();
    await expect(handle).toBeVisible();
    await expect(handle).not.toHaveAttribute("aria-hidden");
    await expect(handle).toHaveAttribute("tabindex", "0");

    await handle.focus();
    await page.keyboard.press("Enter");

    const menu = page.locator(".drag-handle-menu.is-visible");
    await expect(menu).toBeVisible();
    await expect(handle).toHaveAttribute("aria-expanded", "true");

    // 菜单开启后首项获得焦点，运行主菜单态无障碍审计
    await expect(menu.locator('[data-item-id="duplicate"]')).toBeFocused();
    expect(await runNativeMenuA11yAudit(page)).toEqual([]);

    // 3. 方向键漫游：duplicate -> delete -> turnInto -> ArrowRight 展开子菜单 -> ArrowLeft 收起 -> 再展开选 heading2
    await page.keyboard.press("ArrowDown");
    await expect(menu.locator('[data-item-id="delete"]')).toBeFocused();

    await page.keyboard.press("ArrowDown");
    const turnIntoTrigger = menu.locator('[data-item-id="turnInto"]');
    await expect(turnIntoTrigger).toBeFocused();
    await expect(turnIntoTrigger).toHaveAttribute("aria-expanded", "false");

    await page.keyboard.press("ArrowRight");
    await expect(turnIntoTrigger).toHaveAttribute("aria-expanded", "true");
    await expect(menu.locator('[data-item-id="paragraph"]')).toBeFocused();
    // 子菜单展开态无障碍审计
    expect(await runNativeMenuA11yAudit(page)).toEqual([]);

    await page.keyboard.press("ArrowLeft");
    await expect(turnIntoTrigger).toBeFocused();
    await expect(turnIntoTrigger).toHaveAttribute("aria-expanded", "false");

    await page.keyboard.press("ArrowRight");
    await expect(menu.locator('[data-item-id="paragraph"]')).toBeFocused();
    // paragraph -> heading1 -> heading2
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(menu.locator('[data-item-id="heading2"]')).toBeFocused();

    await page.keyboard.press("Enter");

    // 4. 菜单关闭，目标段落被精确转换为 H2
    await expect(page.locator(".drag-handle-menu.is-visible")).toHaveCount(0);
    expect(
      await page
        .locator(".ProseMirror > *")
        .nth(1)
        .evaluate((el) => el.tagName),
    ).toBe("H2");

    assertNoRuntimeErrors(errors, "drag handle native menu keyboard & a11y");
  });
});
