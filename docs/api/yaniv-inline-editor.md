# YanivInlineEditor API

## 导入

```ts
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";
```

## Props

| Prop                   | 类型                                                      | 默认值                      | 说明                                                           |
| ---------------------- | --------------------------------------------------------- | --------------------------- | -------------------------------------------------------------- |
| `content`              | `string`                                                  | `undefined`                 | HTML 内容，支持 `v-model:content`（传 `""` 受控清空为空段落）  |
| `mode`                 | `"edit" \| "preview"`                                     | `"edit"`                    | 运行状态                                                       |
| `appearance`           | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`                 | 视觉外观主题                                                   |
| `shadcnColorFormat`    | `"css-color" \| "hsl-channels"`                           | `"css-color"`               | `appearance="shadcn"` 时宿主 CSS 变量颜色格式                  |
| `customAppearanceVars` | `Record<string, string>`                                  | —                           | `appearance="custom"` 时的实例级 `--ye-*` 视觉变量             |
| `colorMode`            | `"light" \| "dark" \| "auto"`                             | `"light"`                   | 颜色模式                                                       |
| `toolbar`              | `InlineToolbarConfig`                                     | 撤销/重做 + 文本格式 + 链接 | 工具栏与按需扩展开关（含 `emoji` / `mention` / `image`）       |
| `placeholder`          | `string`                                                  | —                           | 普通段落占位文案（`""` 禁用；动态变更**不触发** Session 重建） |
| `maxLength`            | `number`                                                  | —                           | `Intl.Segmenter` 可见字素簇上限（零静默裁剪，动态变更免重建）  |
| `showCharacterCount`   | `boolean`                                                 | 有 `maxLength` 时自动开启   | 是否在底部显示字素计数角标                                     |
| `uploadImage`          | `(file: File) => Promise<string>`                         | 回退 `blob:` 对象 URL       | `toolbar.image: true` 时的统一图片上传回调（选图/拖拽/粘贴）   |
| `maxImageSizeBytes`    | `number`                                                  | `10485760` (10 MB)          | 单张上传图片字节上限                                           |
| `mentionItems`         | `MentionItem[]`                                           | `undefined`                 | `toolbar.mention: true` 时的 `@` 候选项（`[]` 显示无匹配结果） |
| `extraExtensions`      | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`                        | 额外扩展或稳定描述符 `{ key, revision?, create }`              |
| `editorProps`          | `SafeHostEditorProps`                                     | —                           | 安全 ProseMirror `EditorProps` 子集（动态委托**免重建**）      |
| `locale`               | `string`                                                  | `"zh-CN"`                   | 语言代码                                                       |
| `zIndexBase`           | `number`                                                  | `1000`                      | 浮层 z-index 基准；不触发 session 重建                         |

::: tip 什么会触发 Session 重建？
仅 `toolbar` 启用的扩展集合、`locale` 与 `extraExtensions` 的稳定签名变更会更新 `sessionKey` 并走 `lastGoodSnapshot` 两阶段重建；`placeholder`、`maxLength`、`editorProps`、`mentionItems`、`uploadImage`、`appearance`、`colorMode`、`zIndexBase` 均为运行时动态更新，**零 Session 重建**。
:::

## Events

| 事件                | 载荷                           | 说明                                                          |
| ------------------- | ------------------------------ | ------------------------------------------------------------- |
| `update:content`    | `string`                       | 编辑器更新时派发 `editor.getHTML()`（配合 `v-model:content`） |
| `max-length-exceed` | `MaxLengthExceedPayload`       | 新增输入超出 `maxLength` 被拦截时派发                         |
| `content-error`     | `ContentSyncDiagnostic`        | 受控 `content` 非法时派发诊断                                 |
| `session-error`     | `EditorSessionErrorDiagnostic` | 扩展冲突、关闭 gate 威胁既有原子节点或初始化失败时派发诊断    |

## Slots

| 插槽      | 作用域                                                    | 说明                                           |
| --------- | --------------------------------------------------------- | ---------------------------------------------- |
| `toolbar` | `{ editor: Editor \| null, config: InlineToolbarConfig }` | 替换内置 `InlineToolbar`；不传时渲染内置工具栏 |

插槽仅在 `chromePolicy.showInlineToolbar === true` 时渲染（即 `mode="edit"` 且 `toolbar` 中至少有一个已登记能力开关为 `true`，包含 `ui-only` 的 `emoji`）。

## Expose

```ts
interface YanivInlineEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  getCharacterCount: () => number;
}
```

## 高级导出

为保护最小 `<YanivInlineEditor />` 首屏静态可达图体积，`/inline` 顶层导出基础工具组件与构建 API（按需评论积木 `emoji` / `image` / `mention` 由 `InlineToolbar` 内部按配置异步分包加载）：

```ts
import {
  InlineToolbar,
  UndoRedoButton,
  LinkButton,
  buildExtensions,
  resolveInlineGates,
  resolveShowInlineToolbar,
  CAPABILITIES,
  provideYanivEditor,
  useYanivEditor,
} from "@yanivjs/yaniv-editor/inline";
```

详见 [Inline 按需拼装](../guide/inline-composition.md)。
