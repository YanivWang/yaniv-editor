import { expect, test } from "@playwright/test";

import {
  assertNoRuntimeErrors,
  attachPageDiagnostics,
  expectEditorReady,
  insertImageAtEnd,
  readEditorHtml,
} from "./helpers";

/**
 * 图片拖拽改尺寸 —— 只能在真实浏览器里验的那一部分。
 *
 * `resizableImage.ts` 的这段逻辑全靠 `clientX/Y`、`offsetWidth`、`naturalWidth`：
 * jsdom 里它们要么不存在要么恒为 0，做不出有意义的断言。
 * 而在第 17 棒之前它**既没有单测也没有 E2E**（`vitest.config.ts` 的注释一度写着
 * 「验收在 Playwright」，实际上并没有这条用例）——本文件把这个空白补上。
 *
 * 断言分两层，缺一不可：
 * ① 页面上图片真的变大了（拖拽过程写的是内联 style）；
 * ② **尺寸写进了文档**（`getHTML()` 里有 width/height 属性）。只验 ① 的话，
 *    「写回文档」那一步整个坏掉也照样绿——用户当场看着是对的，一保存就丢。
 */
const SAMPLE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAA8CAIAAAAiz+n/AAAAaklEQVR42u3QQQ0AAAgEoEtnMDMZ0BbOBxsJSPVwIApEi0a0aNEWRItGtGjRFkSLRrRo0YgWjWjRohEtGtGiRSNaNKJFi0a0aESLFo1o0YgWLRrRohEtWjSiRSNatGhEi0a0aNGIFo3oXxYZTcHo/SoS2wAAAABJRU5ErkJggg==";

test.describe("图片拖拽改尺寸", () => {
  test("拖右下角手柄放大图片，并把尺寸写进文档", async ({ page }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    await insertImageAtEnd(page, SAMPLE_PNG);
    const image = page.locator('.ProseMirror img[src^="data:image/png"]');
    await expect(image).toBeVisible();

    // 选中图片，右下角手柄才可见
    await image.click();
    const handle = page.locator(".ProseMirror .resize-handle").last();
    await expect(handle).toBeVisible();

    // demo 底部有一条固定的缩放工具条：图片落在它下面时手柄会被整个盖住，
    // 鼠标事件会打在工具条上，而现象只是「拖了没反应」。先把图片滚到视口中间。
    await image.evaluate((el) => el.scrollIntoView({ block: "center" }));

    const before = await image.boundingBox();
    // 用 hover() 而不是自己算坐标：它带 actionability 检查，被遮住会直接报错而不是静默失败
    await handle.hover();
    const grip = await handle.boundingBox();
    expect(before && grip).toBeTruthy();

    await page.mouse.down();
    // 等比缩放取 |dx| 与 |dy| 中较大的那个，这里让 dx 说了算
    await page.mouse.move(grip!.x + 160, grip!.y + 20, { steps: 12 });
    await page.mouse.up();

    const after = await image.boundingBox();
    expect(after!.width, "拖完图片要真的变宽").toBeGreaterThan(before!.width + 50);

    /**
     * 尺寸在文档里是**内联 style**而不是 `width` 属性——`ResizableImage.renderHTML`
     * 有意这么做（见该文件 `createSizeAttribute` 的注释：只解析属性会让每次 HTML
     * 往返丢尺寸，所以写 style、解析时两条都读）。断言要贴着这个契约走。
     */
    const html = await readEditorHtml(page);
    const width = /<img[^>]*style="[^"]*width:\s*(\d+)px/.exec(html)?.[1];
    expect(width, `尺寸要写进文档，实际 HTML 尾部：${html.slice(-160)}`).toBeTruthy();
    expect(Number(width)).toBeGreaterThan(before!.width + 50);

    assertNoRuntimeErrors(errors, "image resize");
  });

  test("只点一下手柄不拖动，文档一个字都不变", async ({ page }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    await insertImageAtEnd(page, SAMPLE_PNG);
    const image = page.locator('.ProseMirror img[src^="data:image/png"]');
    await image.click();
    await image.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const handle = page.locator(".ProseMirror .resize-handle").last();
    await expect(handle).toBeVisible();

    const before = await readEditorHtml(page);
    await handle.click();
    const after = await readEditorHtml(page);

    /**
     * 只点不拖时 `img.style.height` 还是 `auto`，算不出合法尺寸——此时**不能写文档**：
     * 写了既会脏一次文档、多一步撤销，也会把当前渲染宽度钉死成属性
     * （`handleMouseUp` 里那条 `finalWidth === null` 早退就是挡这个的）。
     *
     * ⚠️ 只断言「没有 NaN」挡不住这条：去掉早退后写进去的是 `width: 120px`，
     * 干干净净、一点也不像 bug——变异验证当场证明了这一点，所以这里比对整份 HTML。
     */
    expect(after, "点一下手柄不该改动文档").toBe(before);
    await expect(image).toBeVisible();

    // ⚠️ 断言范围要收到 `<img>` 标签内：整篇 HTML 带着 base64 图片数据，
    // 而这段 base64 里恰好含有 `NaN`（`…RSNaNKJ…`），整篇找子串会被它误伤。
    const imgTag = /<img\b[^>]*>/.exec(after)?.[0];
    expect(imgTag, "文档里应当有这张图").toBeTruthy();
    expect(imgTag!).not.toMatch(/width:\s*(NaN|auto)/);

    assertNoRuntimeErrors(errors, "image resize click only");
  });

  test("块级图片独立成块（不包在 p 内）、不污染文末 HTML，点击图片下方空白自动落新段落光标并可输入", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    await insertImageAtEnd(page, SAMPLE_PNG);
    const wrapper = page.locator(".ProseMirror > .resizable-image-wrapper").last();
    await expect(wrapper).toBeVisible();
    await wrapper.evaluate((el) => el.scrollIntoView({ block: "center" }));

    // 1) 图片是顶层块级节点（非 <p><img></p>），且未点击下方前文末零多余 <p></p>
    const htmlBeforeClick = await readEditorHtml(page);
    expect(htmlBeforeClick.trimEnd()).toMatch(/<img\b[^>]*>$/);

    // 2) 虚拟尾随点击区已挂载在图片正下方，且为非编辑态装饰（不进入文档内容）
    const trailing = page.locator(".ProseMirror > .ye-trailing-block");
    await expect(trailing).toBeVisible();

    // 3) 点击图片下方空白区域（模拟用户在图片下边空白处点击继续打字）
    const imgBox = await wrapper.boundingBox();
    expect(imgBox).not.toBeNull();
    await page.mouse.click(imgBox!.x + 24, imgBox!.y + imgBox!.height + 24);
    await page.keyboard.type("图片下方的正文");

    const htmlAfterType = await readEditorHtml(page);
    expect(htmlAfterType).toMatch(/<img\b[^>]*><p>图片下方的正文<\/p>$/);

    // 4) 选中图片后按 Enter 同样在图片正下方插入新段落（不会误插到图片上面）
    const image = wrapper.locator("img");
    await image.click();
    await expect(wrapper).toHaveClass(/ProseMirror-selectednode/);
    await page.keyboard.press("Enter");
    await page.keyboard.type("回车新段落");

    const htmlAfterEnter = await readEditorHtml(page);
    expect(htmlAfterEnter).toMatch(/<img\b[^>]*><p>回车新段落<\/p><p>图片下方的正文<\/p>$/);

    assertNoRuntimeErrors(errors, "block image trailing click & enter");
  });

  test("在有内容标题上方的空行插入图片后：图片自动高亮选中且工具栏可用，按 Enter 在图与标题间新起段落不误改标题", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);

    // 1) 在文档首个标题（Yaniv Editor — Full）上方插入一个空行并将光标放入空行
    const firstHeading = page.locator(".ProseMirror h1").first();
    await expect(firstHeading).toBeVisible();
    const originalTitle = (await firstHeading.textContent())?.trim() ?? "";
    expect(originalTitle.length).toBeGreaterThan(0);

    await readEditorHtml(page);
    await page.evaluate(() => {
      const ed = (window as unknown as { __yanivE2eEditor: Record<string, any> }).__yanivE2eEditor;
      ed.chain().focus().insertContentAt(0, { type: "paragraph" }).setTextSelection(1).run();
    });

    // 2) 通过顶部工具栏「图片 -> 本地上传」真实上传 PNG 文件（与用户截图场景完全一致）
    const imageDropdownBtn = page
      .locator('.yaniv-editor button[title*="图片"], .yaniv-editor button[aria-label*="图片"]')
      .first();
    await imageDropdownBtn.click();
    const localUploadItem = page.locator('[role="menuitem"]', { hasText: /本地|Local/i }).first();
    await localUploadItem.click();

    const fileInput = page.locator('[role="dialog"] input[type="file"]').first();
    await expect(fileInput).toBeAttached();
    const pngBase64 = SAMPLE_PNG.replace(/^data:image\/png;base64,/, "");
    await fileInput.setInputFiles({
      name: "banner.png",
      mimeType: "image/png",
      buffer: Buffer.from(pngBase64, "base64"),
    });

    // 3) 弹窗关闭，图片自动处于 NodeSelection 选中态（蓝框 + 缩放手柄 + 图片气泡菜单），且无多余空行
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    const firstWrapper = page.locator(".ProseMirror > .resizable-image-wrapper").first();
    await expect(firstWrapper).toBeVisible();
    await expect(firstWrapper).toHaveClass(/ProseMirror-selectednode/);
    await expect(page.locator(".image-bubble-menu")).toBeVisible();

    const htmlAfterInsert = await readEditorHtml(page);
    expect(htmlAfterInsert).toMatch(/^<img\b[^>]*><h1\b/);

    // 4) 紧接着直接按 Enter 并输入文字：落在图片正下方新段落中，绝不污染下方原有标题
    await page.keyboard.press("Enter");
    await page.keyboard.type("图片下方新段落");

    const htmlAfterEnter = await readEditorHtml(page);
    expect(htmlAfterEnter).toMatch(/^<img\b[^>]*><p>图片下方新段落<\/p><h1\b/);
    await expect(page.locator(".ProseMirror h1").first()).toHaveText(originalTitle);

    assertNoRuntimeErrors(errors, "image insert auto-select above heading");
  });

  test("在「表格示例」标题与下方表格之间的空行插图后按 Backspace 删除：光标退回上一行末尾而非跳进表格第一格", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await readEditorHtml(page);

    // 1) 在首个 table 正上方插入空段落并将光标定位到该空段落，再插入图片（模拟：标题后回车建空行 -> 插图）
    const inserted = await page.evaluate((src) => {
      const ed = (window as unknown as { __yanivE2eEditor: Record<string, any> }).__yanivE2eEditor;
      let tablePos = -1;
      ed.state.doc.forEach((node: { type: { name: string } }, offset: number) => {
        if (tablePos === -1 && node.type.name === "table") {
          tablePos = offset;
        }
      });
      if (tablePos <= 0) return false;
      ed.chain().focus().insertContentAt(tablePos, { type: "paragraph" }).run();
      ed.chain()
        .focus()
        .setTextSelection(tablePos + 1)
        .setImage({ src })
        .run();
      return true;
    }, SAMPLE_PNG);
    expect(inserted).toBe(true);

    const selectedWrapper = page.locator(
      ".ProseMirror > .resizable-image-wrapper.ProseMirror-selectednode",
    );
    await expect(selectedWrapper).toBeVisible();

    const firstCell = page.locator(".ProseMirror table th, .ProseMirror table td").first();
    const originalFirstCellText = (await firstCell.textContent())?.trim() ?? "";

    // 2) 按 Backspace 删除选中的图片，接着输入标记文本验证光标落在上一行末尾而非下方表格首格
    await page.keyboard.press("Backspace");
    await expect(selectedWrapper).toHaveCount(0);
    await page.keyboard.type("（已退回）");

    // 表格第一格内容必须毫发无损，标记文本落在表格上方标题末尾
    await expect(firstCell).toHaveText(originalFirstCellText);
    const prevBlockText = await page.evaluate(() => {
      const ed = (window as unknown as { __yanivE2eEditor: Record<string, any> }).__yanivE2eEditor;
      return ed.state.selection.$from.parent.textContent;
    });
    expect(prevBlockText).toContain("（已退回）");

    assertNoRuntimeErrors(errors, "image backspace before table stays on previous block");
  });

  test("在「表格示例」标题与下方表格之间的空行插入视频后：自动选中并弹出工具栏，Backspace 删除退回上一行末尾", async ({
    page,
  }) => {
    const errors = attachPageDiagnostics(page);
    await page.goto("/#/full-editor");
    await expectEditorReady(page);
    await readEditorHtml(page);

    const inserted = await page.evaluate(() => {
      const ed = (window as unknown as { __yanivE2eEditor: Record<string, any> }).__yanivE2eEditor;
      let tablePos = -1;
      ed.state.doc.forEach((node: { type: { name: string } }, offset: number) => {
        if (tablePos === -1 && node.type.name === "table") {
          tablePos = offset;
        }
      });
      if (tablePos <= 0) return false;
      ed.chain().focus().insertContentAt(tablePos, { type: "paragraph" }).run();
      ed.chain()
        .focus()
        .setTextSelection(tablePos + 1)
        .setVideo({ src: "data:video/mp4;base64," })
        .run();
      return true;
    });
    expect(inserted).toBe(true);

    const selectedVideo = page.locator(".ProseMirror > .video-wrapper.ProseMirror-selectednode");
    await expect(selectedVideo).toBeVisible();
    await expect(page.locator(".video-bubble-menu")).toBeVisible();

    const firstCell = page.locator(".ProseMirror table th, .ProseMirror table td").first();
    const originalFirstCellText = (await firstCell.textContent())?.trim() ?? "";

    await page.keyboard.press("Backspace");
    await expect(selectedVideo).toHaveCount(0);
    await page.keyboard.type("（视频已退回）");

    await expect(firstCell).toHaveText(originalFirstCellText);
    const prevBlockText = await page.evaluate(() => {
      const ed = (window as unknown as { __yanivE2eEditor: Record<string, any> }).__yanivE2eEditor;
      return ed.state.selection.$from.parent.textContent;
    });
    expect(prevBlockText).toContain("（视频已退回）");

    assertNoRuntimeErrors(errors, "video auto-select and backspace before table");
  });
});
