import { expect, test } from "@playwright/test";

import { assertNoRuntimeErrors, attachPageDiagnostics, expectEditorReady } from "./helpers";

test.describe("Stage 4 Enterprise Demos — 电商商详工作台 & 开发者社区 120 条复杂评论压测", () => {
  test("电商商品详情工作台：受控编辑实时同步零内核买家视图、wechat-mp 便携预览汇报损失诊断、受控清空无异常", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/ecommerce-detail");
    await expectEditorReady(page);

    // 全页严格只有左侧 CMS 1 个 ProseMirror 编辑器内核，右侧买家预览为零内核 .yaniv-prose
    await expect(page.locator(".ProseMirror")).toHaveCount(1);
    const staticPreview = page.getByTestId("ecom-static-preview");
    await expect(staticPreview.locator(".yaniv-prose")).toHaveCount(1);
    await expect(staticPreview.locator(".ProseMirror")).toHaveCount(0);

    // 验证买家端零内核视图完整补齐了规格表 .tableWrapper、Callout 纵向容器、原生 <details> Toggle 与 Embed 书签卡
    await expect(staticPreview.locator(".tableWrapper table")).toBeVisible();
    await expect(staticPreview.locator(".callout-block__body")).toBeVisible();
    const toggleDetails = staticPreview.locator("details.toggle-block");
    await expect(toggleDetails).toBeVisible();
    await expect(toggleDetails).toHaveJSProperty("open", true);
    await toggleDetails.locator("summary").click();
    await expect(toggleDetails).toHaveJSProperty("open", false);
    await expect(staticPreview.locator(".embed-block__bookmark")).toBeVisible();

    // 在左侧受控编辑器末尾追加新卖点文案 → 右侧零内核买家视图实时同步展现
    const editorDom = page.locator(".ProseMirror").first();
    await editorDom.click();
    await page.keyboard.press("End");
    await page.keyboard.type("【限时赠品】");
    await expect(staticPreview).toContainText("【限时赠品】");

    // 切换至 wechat-mp 便携 HTML 预览 Tab：如实显示损失诊断 warnings（如 toggle / embed 降级）且展开为基础标签
    await page.getByTestId("ecom-tab-wechat-mp").click();
    const warningPanel = page.getByTestId("ecom-portable-warnings");
    await expect(warningPanel).toBeVisible();
    await expect(warningPanel.locator("li").first()).toBeVisible();
    const portableBox = page.getByTestId("ecom-portable-rendered");
    await expect(portableBox.locator("details")).toHaveCount(0);
    await expect(portableBox).toContainText("AeroPulse Pro");

    // 点击受控清空 ("") → 编辑器与预览同步清空，随后点击恢复模板正常还原
    await page.getByTestId("ecom-tab-static").click();
    await page.getByTestId("ecom-clear-content").click();
    await expect(editorDom).toHaveText("");
    await expect(staticPreview.locator(".yaniv-prose")).toHaveText("");

    await page.getByTestId("ecom-reset-template").click();
    await expect(staticPreview).toContainText("AeroPulse Pro");

    assertNoRuntimeErrors(errors, "ecommerce-detail");
  });

  test("开发者社区主帖 + 120 条复杂评论压测：121 处零内核静态视图仅 1 个回帖内核、清洗恶意样本、原生折叠、发帖实时上屏与滚动稳定", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/forum-comments");
    await expectEditorReady(page);

    // 1. 核心架构不变量实证：1 篇主帖 + 120 条评论 = 121 个零内核 .yaniv-prose，全页严格只有 1 个回帖框 .ProseMirror！
    await expect(page.locator(".ProseMirror")).toHaveCount(1);
    await expect(page.locator(".forum-demo__comment-item")).toHaveCount(120);
    await expect(page.locator(".yaniv-prose")).toHaveCount(121);

    // 2. 复杂块增强与安全清洗实证：代码高亮、KaTeX 公式、原生 details 折叠展开、恶意样本 0 危险属性残留
    await expect(page.locator(".forum-demo__comment-item .hljs-keyword").first()).toBeVisible();
    await expect(page.locator(".forum-demo__comment-item .katex").first()).toBeVisible();

    const firstToggle = page
      .locator('.forum-demo__comment-item[data-comment-kind="toggle"] details.toggle-block')
      .first();
    await expect(firstToggle).toHaveJSProperty("open", false);
    await firstToggle.locator("summary").click();
    await expect(firstToggle).toHaveJSProperty("open", true);

    const adversarialItem = page
      .locator('.forum-demo__comment-item[data-comment-kind="adversarial"]')
      .first();
    await expect(adversarialItem).toContainText("未知自定义标签可读文本保留");
    const adversarialHtml = await adversarialItem.innerHTML();
    expect(adversarialHtml).not.toContain("javascript:");
    expect(adversarialHtml).not.toContain("onclick");
    expect(adversarialHtml).not.toContain("katex-html");

    // 3. 互动回帖上屏与受控清空：输入技术回帖 → 点击发布 → 楼层涨至 121，回帖框受控置 "" 清空
    const replyEditor = page.locator(".ProseMirror").first();
    await page.getByTestId("forum-clear-reply").click();
    await expect(replyEditor).toHaveText("");

    await replyEditor.click();
    await page.keyboard.type("E2E 压测回帖上屏验证通过！");
    await page.getByTestId("forum-submit-reply").click();

    await expect(page.locator(".forum-demo__comment-item")).toHaveCount(121);
    await expect(page.locator(".yaniv-prose")).toHaveCount(122);
    await expect(page.locator(".ProseMirror")).toHaveCount(1);
    await expect(page.locator(".forum-demo__comment-item").first()).toContainText(
      "E2E 压测回帖上屏验证通过！",
    );
    await expect(replyEditor).toHaveText("");

    // 4. 压测滚动与明暗主题切换稳定性验证
    const feedScroll = page.getByTestId("forum-feed-scroll");
    await feedScroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(page.locator(".forum-demo__comment-item").last()).toBeVisible();
    await page.getByTestId("forum-toggle-theme").click();
    await feedScroll.evaluate((el) => {
      el.scrollTop = 0;
    });

    assertNoRuntimeErrors(errors, "forum-comments-120-stress");
  });
});
