import { Extension } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createApp, ref } from "vue";

import { normalizeExtraExtensionsSignature } from "@/capabilities/extraExtensionsGuard";
import { CAPABILITIES } from "@/capabilities/registry";
import { resolveEnabledCapabilities } from "@/capabilities/resolveEnabledCapabilities";
import { computeSessionKey, stableJsonStringify } from "@/core/runtime/computeSessionKey";
import { resolveEditorProfile } from "@/core/runtime/resolveEditorProfile";
import { resolveInlineGates } from "@/core/runtime/resolveInlineGates";
import { useEditorRuntime } from "@/core/runtime/useEditorRuntime";

describe("sessionSignatureDeterminism 静态与行为护栏（闭环 B6）", () => {
  it("stableJsonStringify 对任意嵌套对象的不同属性键插入顺序输出逐字节相同的 JSON", () => {
    const objA = {
      b: 2,
      a: 1,
      nested: { z: [true, { y: "2", x: "1" }], m: "ok" },
    };
    const objB = {
      nested: { m: "ok", z: [true, { x: "1", y: "2" }] },
      a: 1,
      b: 2,
    };
    expect(stableJsonStringify(objA)).toBe(stableJsonStringify(objB));
  });

  it('彻底免疫分隔符碰撞：含 | , " \\n 的扩展 key / revision 产出严格不同的 sessionKey', () => {
    const profile = resolveEditorProfile({ preset: "basic" });

    const sig1 = normalizeExtraExtensionsSignature([
      { key: "extA|extB", revision: "1,2", create: () => [] },
    ]);
    const sig2 = normalizeExtraExtensionsSignature([
      { key: "extA", revision: "extB|1,2", create: () => [] },
    ]);
    const sig3 = normalizeExtraExtensionsSignature([
      { key: 'ext"quote\nline', revision: 1, create: () => [] },
    ]);

    const key1 = computeSessionKey(profile, "inline", "zh-CN", CAPABILITIES, {
      extraExtensions: sig1,
    });
    const key2 = computeSessionKey(profile, "inline", "zh-CN", CAPABILITIES, {
      extraExtensions: sig2,
    });
    const key3 = computeSessionKey(profile, "inline", "zh-CN", CAPABILITIES, {
      extraExtensions: sig3,
    });

    expect(key1).not.toBe(key2);
    expect(key1).not.toBe(key3);
    expect(() => JSON.parse(key1)).not.toThrow();
    expect(() => JSON.parse(key3)).not.toThrow();
  });

  it("单一真源对齐：computeSessionKey 序列化的 capIds 与 resolveEnabledCapabilities 100% 严格一致", () => {
    for (const preset of ["basic", "full", "notion"] as const) {
      const profile = resolveEditorProfile({ preset });
      const keyJson = JSON.parse(computeSessionKey(profile, "full", "zh-CN", CAPABILITIES)) as {
        capIds: string[];
      };
      const expectedIds = resolveEnabledCapabilities("full", profile.gates, CAPABILITIES).map(
        (c) => c.id,
      );
      expect(keyJson.capIds).toEqual(expectedIds);
    }

    const inlineGates = resolveInlineGates(
      { textFormat: true, emoji: true, mention: true, image: true, codeBlock: true },
      CAPABILITIES,
    );
    const inlineKeyJson = JSON.parse(
      computeSessionKey(
        { mode: "edit", preset: "basic", features: {} as never, gates: inlineGates },
        "inline",
        "en-US",
        CAPABILITIES,
      ),
    ) as { capIds: string[] };
    const expectedInlineIds = resolveEnabledCapabilities("inline", inlineGates, CAPABILITIES).map(
      (c) => c.id,
    );
    expect(inlineKeyJson.capIds).toEqual(expectedInlineIds);
    expect(inlineKeyJson.capIds).not.toContain("inline-emoji");
  });

  it("稳定描述符引用重建不抖动 sessionKey，revision 变更才精确触发新 sessionKey", () => {
    const rev = ref(1);
    const maxLen = ref<number | undefined>(200);
    // 模拟宿主每次渲染都生成全新的描述符数组对象引用
    const makeDescriptor = () => [
      {
        key: "custom-hashtag",
        revision: rev.value,
        create: () => Extension.create({ name: "customHashtag" }),
      },
    ];
    const extras = ref(makeDescriptor());

    let runtime!: ReturnType<typeof useEditorRuntime>;
    const app = createApp({
      setup() {
        runtime = useEditorRuntime({
          host: "inline",
          mode: ref("edit"),
          toolbar: ref({ textFormat: true }),
          locale: ref("zh-CN"),
          maxLength: maxLen,
          extraExtensions: extras,
        });
        return () => null;
      },
    });

    app.mount(document.createElement("div"));
    try {
      const k1 = runtime.sessionKey.value;

      // 1. 传入全新数组与新对象引用但 key/revision 不变 → sessionKey 保持恒等（零无限重建！）
      extras.value = makeDescriptor();
      expect(runtime.sessionKey.value).toBe(k1);

      // 2. 动态修改 maxLength → 不改变 sessionKey（免重建！）
      maxLen.value = 500;
      expect(runtime.sessionKey.value).toBe(k1);

      // 3. 递增描述符 revision → 精确产生新 sessionKey！
      rev.value = 2;
      extras.value = makeDescriptor();
      expect(runtime.sessionKey.value).not.toBe(k1);
    } finally {
      app.unmount();
    }
  });
});
