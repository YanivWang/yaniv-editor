import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import * as AllIcons from "./index";

const ICON_ENTRIES = Object.entries(AllIcons).filter(([name]) => name !== "createSvgIcon");

describe("src/shared/icons — 65 枚单文件无状态函数式 SVG 图标契约", () => {
  it("精确包含 65 枚独立单文件图标模块，且 NOTICE 含 Lucide/Feather 许可声明", () => {
    expect(ICON_ENTRIES).toHaveLength(65);

    const dir = join(process.cwd(), "src/shared/icons");
    const files = readdirSync(dir).filter(
      (f) =>
        f.endsWith(".ts") &&
        !f.endsWith(".test.ts") &&
        f !== "index.ts" &&
        f !== "createSvgIcon.ts",
    );
    expect(files).toHaveLength(65);

    for (const [name] of ICON_ENTRIES) {
      expect(existsSync(join(dir, `${name}.ts`))).toBe(true);
    }

    const notice = readFileSync(join(process.cwd(), "NOTICE"), "utf8");
    expect(notice).toContain("Lucide Icons");
    expect(notice).toContain("ISC License");
    expect(notice).toContain("Feather Icons");
  });

  it("所有 65 枚图标默认渲染 1em×1em 装饰性 SVG（aria-hidden='true'、focusable='false'）", () => {
    for (const [name, IconComp] of ICON_ENTRIES) {
      const wrapper = mount(IconComp as never, {
        attrs: { class: "custom-icon-cls" },
      });
      const svg = wrapper.find("svg");
      expect(svg.exists(), `${name} 应渲染 <svg>`).toBe(true);
      expect(svg.attributes("width")).toBe("1em");
      expect(svg.attributes("height")).toBe("1em");
      expect(svg.attributes("aria-hidden")).toBe("true");
      expect(svg.attributes("focusable")).toBe("false");
      expect(svg.classes()).toContain("ye-icon");
      expect(svg.classes()).toContain("custom-icon-cls");
      expect(svg.element.childElementCount, `${name} 至少含一个几何子节点`).toBeGreaterThan(0);

      if (name === "CheckCircleFilled") {
        expect(svg.attributes("fill")).toBe("currentColor");
      } else {
        expect(svg.attributes("stroke")).toBe("currentColor");
      }

      if (name === "LoadingOutlined") {
        expect(svg.classes()).toContain("ye-icon--spin");
      }
      wrapper.unmount();
    }
  });

  it("传入显式 aria-label 时切换为可访问 role='img' 并移除 aria-hidden", () => {
    const wrapper = mount(AllIcons.BoldOutlined, {
      attrs: { "aria-label": "加粗文本" },
    });
    const svg = wrapper.find("svg");
    expect(svg.attributes("role")).toBe("img");
    expect(svg.attributes("aria-label")).toBe("加粗文本");
    expect(svg.attributes("aria-hidden")).toBeUndefined();
    wrapper.unmount();
  });
});
