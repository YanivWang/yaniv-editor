import { beforeAll, describe, expect, it } from "vitest";

import { resetKatexPeerCacheForTest } from "@/utils/optionalPeer";

import { ensureKatexPeerLoaded, renderMath, renderMathAsync } from "./renderMath";

describe("renderMath", () => {
  beforeAll(async () => {
    await ensureKatexPeerLoaded();
  });

  it("空公式返回占位文案且不报错", () => {
    const result = renderMath("   ", false, undefined, "空公式");
    expect(result.error).toBeNull();
    expect(result.html).toContain("空公式");
  });

  it("合法公式渲染出 KaTeX 结构", () => {
    const result = renderMath("x^2", false, undefined, "空公式");
    expect(result.error).toBeNull();
    expect(result.html).toContain("katex");
  });

  /** 缺省 throwOnError:false 时 KaTeX 自己就地渲染错误，不抛错 */
  it("缺省配置下非法公式不抛错", () => {
    const result = renderMath("\\unknowncmd", false, undefined, "空公式");
    expect(result.error).toBeNull();
  });

  it("先失败后成功时，错误不会粘住", () => {
    const opts = { throwOnError: true };
    const bad = renderMath("\\unknowncmd", false, opts, "空公式");
    expect(bad.error).toBeTruthy();

    const good = renderMath("x^2", false, opts, "空公式");
    expect(good.error).toBeNull();
    expect(good.html).toContain("katex");
  });

  /** KaTeX 的报错文案里带用户输入，而该 HTML 会进 v-html */
  it("错误 HTML 里的用户输入被转义", () => {
    const result = renderMath("\\q<img src=x onerror=alert(1)>", false, { throwOnError: true }, "");
    expect(result.error).toBeTruthy();
    expect(result.html).not.toContain("<img");
    expect(result.html).toContain("&lt;img");
  });

  it("非字符串 latex 按空公式处理，不抛异常", () => {
    const result = renderMath(123, false, undefined, "空公式");
    expect(result.error).toBeNull();
    expect(result.html).toContain("空公式");
  });

  it("占位文案本身也被转义", () => {
    const result = renderMath("", false, undefined, "<b>x</b>");
    expect(result.html).not.toContain("<b>");
  });

  it("未安装 katex（传入 null）时优雅降级为安全转义源码，绝不输出未转义标签", () => {
    const result = renderMath("x^2 + <img src=x onerror=alert(1)>", false, undefined, "空", null);
    expect(result.error).toBeNull();
    expect(result.html).toBe(
      '<code class="math-fallback">x^2 + &lt;img src=x onerror=alert(1)&gt;</code>',
    );
  });

  it("即使外部 options 误传 trust: true，仍强制锁定 trust: false 拒绝渲染危险超链接标签", async () => {
    resetKatexPeerCacheForTest();
    const res = await renderMathAsync(
      "\\href{javascript:alert(1)}{click}",
      false,
      { trust: true },
      "空",
    );
    expect(res.html).not.toContain("<a ");
    expect(res.html).not.toContain("href=");
  });
});
