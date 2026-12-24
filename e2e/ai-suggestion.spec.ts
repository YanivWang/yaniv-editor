import { expect, test, type Page } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  readEditorHtml,
  setDemoSelect,
} from "./helpers";

const SUGGESTION = "这是 AI 改写后的文本";

/** 构造 OpenAI 兼容 SSE 流式响应 */
function sseBody(text: string): string {
  const chunks = [...text].map(
    (char) => `data: ${JSON.stringify({ choices: [{ delta: { content: char } }] })}\n\n`,
  );
  return chunks.join("") + "data: [DONE]\n\n";
}

async function seedAiConfig(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      "yaniv-ai-config",
      JSON.stringify({
        provider: "openai",
        endpoint: "https://ai.e2e.invalid/v1",
        model: "e2e-model",
        timeout: 30000,
        enabled: true,
        storageMode: "local",
        updatedAt: Date.now(),
      }),
    );
    const obfuscate = (value: string) =>
      btoa(encodeURIComponent(value).split("").reverse().join(""));
    localStorage.setItem("yaniv-ai-apikey", obfuscate("sk-e2e"));
  });
}

async function openAiSuggestion(page: Page): Promise<void> {
  await page.goto("/#/full-editor");
  await expectEditorReady(page);
  await setDemoSelect(page, "方案", "Notion");
  await expectEditorReady(page);

  const paragraph = page.locator(".ProseMirror p").first();
  await paragraph.click();
  await paragraph.selectText();

  const portal = page.locator(".yaniv-editor__overlay-portal");
  await portal.locator("button", { hasText: "AI" }).first().click();
  await page.getByText("润色文本", { exact: true }).click();
}

test.describe("AI 子系统 — 声明式宿主、DecorationSet 状态机、并发隔离与零外链防外带沙箱", () => {
  test("浮层挂进 overlay portal，定位落在视口内且贴着选区，流式期间文档 HTML 零临时标记污染", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await seedAiConfig(page);
    await page.route("**/chat/completions", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sseBody(SUGGESTION),
      }),
    );

    await openAiSuggestion(page);

    const popover = page.locator(".ai-suggestion-content");
    await expect(popover).toBeVisible();
    await expect(popover).toContainText(SUGGESTION);

    // 视觉高亮改由 ProseMirror Decoration 渲染（跨内联格式节点可能渲染为多个相邻 span），绝不污染 getHTML() 持久化输出
    await expect(page.locator(".ProseMirror .ye-ai-deco").first()).toBeVisible();
    const htmlWhileOpen = await readEditorHtml(page);
    expect(htmlWhileOpen).not.toContain("ai-highlight");
    expect(htmlWhileOpen).not.toContain("data-suggested-text");

    const insidePortal = await popover.evaluate(
      (el) => !!el.closest(".yaniv-editor__overlay-portal"),
    );
    expect(insidePortal, "AI 浮层必须挂在 overlay portal 内").toBe(true);

    const box = await popover.boundingBox();
    const anchor = await page.locator(".ProseMirror p").first().boundingBox();
    const viewport = page.viewportSize()!;
    expect(box && anchor).toBeTruthy();
    expect(box!.width, "浮层要有实际宽度").toBeGreaterThan(100);
    expect(Math.abs(box!.x - anchor!.x), "浮层要贴着选区的左缘").toBeLessThan(200);
    expect(box!.y, "浮层要落在选区附近，而不是视口顶端").toBeGreaterThan(anchor!.y - 250);
    expect(box!.y).toBeLessThan(anchor!.y + 350);
    expect(box!.x + box!.width, "不许被推出视口").toBeLessThanOrEqual(viewport.width + 1);

    assertNoRuntimeErrors(errors, "ai suggestion popover");
  });

  test("接受建议以单笔原子事务写入文档，单次 Undo 完整撤回且零临时标记复活", async ({ page }) => {
    const errors = attachPageDiagnostics(page);
    await seedAiConfig(page);
    await page.route("**/chat/completions", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sseBody(SUGGESTION),
      }),
    );

    await openAiSuggestion(page);
    const popover = page.locator(".ai-suggestion-content");
    await expect(popover).toContainText(SUGGESTION);

    const content = page.locator(".ProseMirror");
    const htmlBeforeAccept = await readEditorHtml(page);
    await expect(content).not.toContainText(SUGGESTION);

    await popover
      .locator("button")
      .filter({ hasText: /^接\s*受$/ })
      .click();

    await expect(popover).toBeHidden();
    await expect(content, "接受之后改写要落进正文").toContainText(SUGGESTION);
    await expect(page.locator(".ProseMirror .ye-ai-deco")).toHaveCount(0);

    // 单次 Cmd/Ctrl + Z 精确撤回整次 AI 采纳，且不复活任何临时标记
    await page.keyboard.press("ControlOrMeta+z");
    await expect(content).not.toContainText(SUGGESTION);
    expect(await readEditorHtml(page)).toBe(htmlBeforeAccept);
    expect(await readEditorHtml(page)).not.toContain("ai-highlight");

    assertNoRuntimeErrors(errors, "ai suggestion accept and single-step undo");
  });

  test("最严防外带沙箱：page.on('request') 实测 AI 跨块富文本预览与采纳全程 0 意外媒体/外链请求", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await seedAiConfig(page);

    const hostileMarkdown = [
      "### 安全加固方案",
      "",
      "- **第一条**：剥离 Markdown 外链图 ![probe](https://exfil.e2e.invalid/pixel.png)",
      '- **第二条**：转义原始 HTML `<img src="https://exfil.e2e.invalid/raw.png">` 与 <img src="https://exfil.e2e.invalid/tag.png">',
      '- **第三条**：拦截多媒体 <video src="https://exfil.e2e.invalid/v.mp4"></video><iframe src="https://exfil.e2e.invalid/f"></iframe>',
      '- **第四条**：拦截样式 <div style="background:url(https://exfil.e2e.invalid/bg.png)">x</div> 与保留 [安全参考链接](https://docs.example.com/security)',
    ].join("\n");

    await page.route("**/chat/completions", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sseBody(hostileMarkdown),
      }),
    );

    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await setDemoSelect(page, "方案", "Notion");
    await expectEditorReady(page);

    // 页面本身与演示壳字体就绪后再开始零容忍记录 AI 交互全程的任何意外外链请求
    const unexpectedExternalRequests: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (url.startsWith("http://localhost:") || url.startsWith("http://127.0.0.1:")) return;
      if (url.startsWith("data:")) return;
      if (url.includes("ai.e2e.invalid") && url.endsWith("/chat/completions")) return;
      unexpectedExternalRequests.push(`${req.resourceType()}:${url}`);
    });

    const paragraph = page.locator(".ProseMirror p").first();
    await paragraph.click();
    await paragraph.selectText();

    const portal = page.locator(".yaniv-editor__overlay-portal");
    await portal.locator("button", { hasText: "AI" }).first().click();
    await page.getByText("润色文本", { exact: true }).click();

    const popover = page.locator(".ai-suggestion-content");
    await expect(popover).toBeVisible();
    await expect(popover.locator("h3", { hasText: "安全加固方案" })).toBeVisible();
    await expect(
      popover.locator(".ye-ai-rich-preview").locator("img, video, iframe, svg"),
    ).toHaveCount(0);

    await popover
      .locator("button")
      .filter({ hasText: /^接\s*受$/ })
      .click();

    await expect(page.locator(".ProseMirror h3", { hasText: "安全加固方案" })).toBeVisible();
    await expect(page.locator(".ProseMirror img")).toHaveCount(0);
    await page.waitForTimeout(150);

    expect(
      unexpectedExternalRequests,
      "AI 预览与采纳全程严禁发出任何意外图片/视频/iframe/CSS 外链请求",
    ).toEqual([]);
    assertNoRuntimeErrors(errors, "ai zero exfiltration");
  });

  test("取消收起进入 stashed 态后可点击锚点徽章重新唤起，篡改原文触发 conflict 锁定接受按钮", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await seedAiConfig(page);
    await page.route("**/chat/completions", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sseBody(SUGGESTION),
      }),
    );

    await openAiSuggestion(page);
    const popover = page.locator(".ai-suggestion-content");
    await expect(popover).toContainText(SUGGESTION);

    // 1) 点击「取消」进入 stashed 暂存态：浮层收起，正文出现无障碍重开徽章 .ye-ai-stash-pin
    await popover
      .locator("button")
      .filter({ hasText: /^取\s*消$/ })
      .click();
    await expect(popover).toBeHidden();

    const stashPin = page.locator(".ProseMirror .ye-ai-stash-pin");
    await expect(stashPin).toBeVisible();

    // 2) 点击暂存徽章重新唤起浮层
    await stashPin.click();
    await expect(popover).toBeVisible();
    await expect(popover).toContainText(SUGGESTION);

    // 3) 用户在正文中直接修改原选区文本 -> 立即触发 conflict 警告并禁用「接受」按钮
    const firstPara = page.locator(".ProseMirror p").first();
    await firstPara.click();
    await page.keyboard.type("篡改");

    await expect(popover.locator(".ye-ai-conflict-banner")).toBeVisible();
    const acceptBtn = popover.locator("button").filter({ hasText: /^接\s*受$/ });
    await expect(acceptBtn).toBeDisabled();

    assertNoRuntimeErrors(errors, "ai stash reopen and conflict guard");
  });

  test("同页双编辑器实例（中文 A + 英文 B）并发发起 AI 流互不干扰、各自独立挂载浮层", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await seedAiConfig(page);

    let reqIndex = 0;
    let releaseA!: () => void;
    const waitA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });

    await page.route("**/chat/completions", async (route) => {
      reqIndex += 1;
      if (reqIndex === 1) {
        await waitA;
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: sseBody("甲实例并发改写结果"),
        });
        return;
      }
      releaseA();
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sseBody("Instance B concurrent rewrite"),
      });
    });

    await page.goto("/#/multi-instance");
    await expectEditorReady(page);

    const hosts = page.locator(".demo-multi__host");
    const hostA = hosts.nth(0);
    const hostB = hosts.nth(1);

    // 在编辑器 A（zh-CN）选中首段触发润色，A 进入真实在途流式态
    await hostA.locator(".ProseMirror p").first().click();
    await hostA.locator(".ProseMirror p").first().selectText();
    await hostA.locator("button", { hasText: "AI" }).first().click();
    await hostA.getByText("润色文本", { exact: true }).click();
    await expect(hostA.locator(".ai-suggestion-content")).toBeVisible();
    await expect(hostA.locator(".ai-suggestion-title")).toHaveText("AI 建议");

    // 在编辑器 A 在途流期间，同时于编辑器 B（en-US）选中首段触发 Polish Text（不得中止或覆盖 A 的在途流！）
    await hostB.locator(".ProseMirror p").first().click();
    await hostB.locator(".ProseMirror p").first().selectText();
    await hostB.locator("button", { hasText: "AI" }).first().click();
    await hostB.getByText("Polish Text", { exact: true }).click();

    // 两个并发流先后落定：同一时刻双浮层并存、各自承载独立结果与本实例语言标题
    await expect(hostA.locator(".ai-suggestion-content")).toContainText("甲实例并发改写结果");
    await expect(hostB.locator(".ai-suggestion-content")).toContainText(
      "Instance B concurrent rewrite",
    );
    await expect(hostA.locator(".ai-suggestion-content")).toBeVisible();
    await expect(hostA.locator(".ai-suggestion-title")).toHaveText("AI 建议");
    await expect(hostB.locator(".ai-suggestion-content")).toBeVisible();
    await expect(hostB.locator(".ai-suggestion-title")).toHaveText("AI Suggestion");

    assertNoRuntimeErrors(errors, "ai multi-instance concurrency");
  });
});
