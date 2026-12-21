# Inline 工具栏

Inline Editor 通过 `toolbar: InlineToolbarConfig` 同时控制工具栏按钮显隐与按需扩展注册。

## 默认配置

```ts
{ undoRedo: true, textFormat: true, link: true }
```

## 全部开关（含按需分包的评论扩展）

| 键            | 注册的扩展 / 行为                                             | 说明                                                        |
| ------------- | ------------------------------------------------------------- | ----------------------------------------------------------- |
| `undoRedo`    | StarterKit `undoRedo`                                         | 撤销 / 重做                                                 |
| `heading`     | StarterKit `heading`（levels 1–6）                            | 标题级别                                                    |
| `textFormat`  | StarterKit `bold` / `italic` / `strike` + `Underline`         | 粗体、斜体、下划线、删除线                                  |
| `list`        | StarterKit `bulletList` / `orderedList` + TaskList/TaskItem   | 有序 / 无序 / 任务列表                                      |
| `align`       | TextAlign（heading + paragraph）                              | 文本对齐                                                    |
| `link`        | Link 扩展 + 链接气泡（`showLinkBubble`）                      | 插入与编辑链接                                              |
| `clearFormat` | —（仅按钮，复用 `inline-starter`）                            | 清除格式                                                    |
| `font`        | TextStyle + FontFamily + FontSize                             | 字体族与字号                                                |
| `codeBlock`   | `codeBlockLowlight`（异步按需加载）                           | 语法高亮代码块                                              |
| `emoji`       | **`ui-only`**（零空扩展注册，异步加载二维键盘无障碍表情面板） | 插入 Unicode / ZWJ 组合表情（单步撤销）                     |
| `image`       | `ResizableImage` + `PasteImage` + `showImageToolbar`（异步）  | 选图/拖拽/粘贴统一走 `uploadImage` 受控上传与对齐           |
| `mention`     | `MentionExtension` + `showMentionMenu`（异步）                | `@` 提及建议菜单与工具栏快捷触发按钮（需传 `mentionItems`） |

**规则**：

- `toolbar.x !== true` 时，对应按钮隐藏且扩展不会进入首屏静态闭包与运行时 Schema（例如未开启 `emoji`/`image`/`mention`/`codeBlock` 的最小 `<YanivInlineEditor />` 不会加载对应重型积木）。
- `emoji` 在 Registry 中标记为 `kind: "ui-only"`：即使只传 `:toolbar="{ emoji: true }"`，`showInlineToolbar` 也会正确置为 `true`，且不会向 ProseMirror 塞入无意义的空扩展。
- `placeholder` 与 `maxLength` 均为常驻轻量动态扩展，运行期修改**零 Session 重建**。

## 社区评论框示例

```vue
<YanivInlineEditor
  v-model:content="html"
  mode="edit"
  appearance="shadcn"
  color-mode="auto"
  placeholder="写下你的评论（支持 @ 提及、表情与贴图）…"
  :max-length="500"
  :mention-items="members"
  :upload-image="uploadToOss"
  :toolbar="{
    undoRedo: true,
    textFormat: true,
    emoji: true,
    mention: true,
    image: true,
    link: true,
    codeBlock: true,
  }"
/>
```

## 自定义插槽与预览态

- 使用 `#toolbar` 插槽可自定义工具栏布局，见 [Inline 按需拼装](./inline-composition.md)。
- `mode="preview"` 时，`InlineChromePolicy` 将 `showInlineToolbar`、`showLinkBubble`、`showImageToolbar`、`showMentionMenu`、`showCharacterCount` 统一收敛为 `false`。
- 注意：`<YanivInlineEditor>` 的 `toolbar` 同时决定编辑态 Schema；若需在列表流中只读渲染带图片、提及、代码块与公式的已发布评论，请使用零内核 `<YanivContentView>`（见 [零内核展示与便携导出](./static-content.md)）。
