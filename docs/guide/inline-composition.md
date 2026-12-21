# Inline 按需拼装

Inline Editor 没有 preset 层，默认工具栏聚焦紧凑评论/表单输入：

```ts
{
  undoRedo: true,
  textFormat: true,
  link: true,
}
```

精细控制时传入 `toolbar`（支持按需分包的 `emoji`、`mention`、`image`、`codeBlock`）：

```vue
<YanivInlineEditor
  v-model:content="html"
  mode="edit"
  :toolbar="{
    undoRedo: true,
    textFormat: true,
    emoji: true,
    mention: true,
    image: true,
    link: true,
    list: true,
  }"
/>
```

`toolbar` 配置同时驱动扩展注册（例如 `toolbar.image !== true` 时不加载也不注册图片扩展；`emoji` 为 `ui-only`，仅驱动按钮显隐而不注册空扩展）。

如需在深度集成中自行调用 `buildExtensions("inline", ctx)`：

```ts
import { ref } from "vue";
import { buildExtensions, resolveInlineGates, CAPABILITIES } from "@yanivjs/yaniv-editor/inline";
import { loadLocale } from "@yanivjs/yaniv-editor";

const toolbar = { undoRedo: true, textFormat: true, link: true, mention: true, image: true };
const gates = resolveInlineGates(toolbar, CAPABILITIES);

const extensions = await buildExtensions("inline", {
  gates,
  // 已解析的整份 locale 消息对象（静态快照，非 Ref）
  locale: await loadLocale("zh-CN"),
  // 必须是 Readonly<Ref<boolean>>：常驻只读事务守卫动态读它的 .value
  isEditable: ref(true),
  blockMenuHost,
  upload: { image: () => uploadToOss, video: () => undefined },
  galleryImages: () => [],
  // 开启 mention gate 时由 MentionExtension 动态读取
  mentionItems: () => [{ id: "u-1", label: "Ada", type: "user" }],
  officePaste: { onPasteFromOfficeWithImages: () => undefined },
  outline: { scrollParent: () => null, bindScrollParent: () => {} },
  aiConfig: () => undefined,
  // 动态 getter（更新免重建）
  placeholder: () => "写点什么…",
  maxLength: () => 500,
  extraExtensions: [],
});
```

`BuildExtensionsCtx` 完整类型见 `src/capabilities/types.ts`。要点：

- `locale` 是**已解析的消息对象**，不是语言代码字符串；
- `isEditable` 必须是 `Readonly<Ref<boolean>>`，由常驻 `ReadonlyTransactionGuard` 及递归子扩展守卫读取；
- `placeholder`、`maxLength`、`mentionItems`、`upload`、`hostEditorProps` 均采用动态 getter，属性更新无需重建编辑器实例；
- `extraExtensions` 支持传入 `AnyExtension` 或稳定描述符 `{ key, revision?, create }`。
