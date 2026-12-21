# 集成 Props

除 `preset` / `features` 外，以下集成类 Props 均通过运行时动态 getter 消费，**修改时不会触发 Session 重建**。

## 受控图片与视频上传

```vue
<YanivEditor
  :upload-image="async (file) => (await uploadToOss(file)).url"
  :max-image-size-bytes="5 * 1024 * 1024"
  :upload-video="async (file) => (await uploadToOss(file)).url"
/>
```

- **全入口统一图片上传管线**：从 `v0.4.0` 起，工具栏文件选择、拖拽上传、斜杠命令插图以及**剪贴板直接粘贴图片（`PasteImage`）**全部收口至同一条批量有序上传管线 `executeImageBatchUploadWorkflow`（自动校验图片 MIME 类型、拦截 `image/svg+xml`、检查 `maxImageSizeBytes` 默认 10 MB、绑定当前会话 `generation` 并在事务期间实时映射插入位置）。
- **未传 `uploadImage` / `uploadVideo` 时的本地预览回退**：回退生成 `URL.createObjectURL(file)` 的 **`blob:` 对象 URL**（会话卸载时自动回收），并弹出“未配置上传处理器”提示。`blob:` URL 刷新页面即失效，**严禁持久化入库**（静态展示 `<YanivContentView>` 亦默认拒绝 `blob:` URL）。

## `@` 提及候选项（`mentionItems`）

在 Full Editor（开启 `slashCommand` 能力，如 `preset="notion"`）或 Inline Editor（开启 `toolbar.mention: true`）中，输入 `@` 会弹出当前聚焦实例专属的建议菜单：

```vue
<YanivEditor
  preset="notion"
  :mention-items="[
    { id: 'u-1', label: 'Ada', href: '/people/ada', type: 'user' },
    { id: 'p-1', label: '发布计划', href: '/pages/release', type: 'page' },
  ]"
/>
```

- **无内置假数据回退**：未传 `mentionItems` 或传入空数组 `[]` 时，统一显示本地化的“无匹配结果”，不会注入任何演示假数据。
- **实例级键盘隔离与服务端复核**：同页挂载多个编辑框时，方向键 / `Enter` / `Esc` 严格只由当前聚焦且可编辑的编辑器实例消费；入库前后端必须复核当前用户对被提及 `id` 的权限。

## 受控内容同步（`v-model:content` & `contentFormat`）

### Full Editor 受控与非受控

- **非受控初始值**：仅传 `:initial-content="initDoc"` + `@update="onJsonUpdate"`。
- **受控双向绑定（`v-model:content`）**：支持 `contentFormat="json"`（默认）或 `contentFormat="html"`（实例创建后固定不变）：

```vue
<!-- 受控 JSON 模式 -->
<YanivEditor v-model:content="docJson" content-format="json" />

<!-- 受控 HTML 模式（支持 content = "" 一键清空为空段落） -->
<YanivEditor v-model:content="docHtml" content-format="html" />
```

- **`doc.eq` 语义短路**：外部回传内容先解析为当前 Schema 下的 `targetDoc`，若与当前文档语义等价（`areDocsSemanticallyEqual`），直接零事务返回——**不派发事务、光标不跳动、不清空 Undo 历史**；仅当外部传入真正不同的新文档时才通过 `EXTERNAL_CONTENT_META` 替换文档并重置旧历史，且在中文 IME 输入合成期（`composing`）自动缓冲外部更新避免打断拼写。
- **按需惰性 `@update-html`**：仅在宿主显式监听 `@update-html` 或 `contentFormat="html"` 时才序列化 HTML，避免长文档编辑时无谓的 DOM 序列化开销。

### Inline Editor 受控同步

`<YanivInlineEditor v-model:content="replyHtml" />` 固定采用 HTML 字符串协议，同样具备 `doc.eq` 语义短路、`content = ""` 清空与 IME 合成期缓冲保护。

## 动态占位符（`placeholder`）与字素簇限长（`maxLength`）

```vue
<YanivInlineEditor
  v-model:content="replyHtml"
  :placeholder="dynamicPlaceholder"
  :max-length="500"
  @max-length-exceed="
    ({ current, maxLength, attempted }) => console.warn(current, maxLength, attempted)
  "
/>
```

- **`placeholder`**：普通段落提示文案（传 `""` 显式关闭占位提示），运行期动态更新**零 Session 重建**。
- **`maxLength`**：基于 `Intl.Segmenter` 可见字素簇（grapheme，多码点家庭 Emoji `👨‍👩‍👧‍👦` 精确计为 `1`）统计，**零自动静默裁剪**：加载超长历史旧文档时完整保留原文，允许用户删减文字或修改纯块属性/对齐格式，仅拦截会导致字素数继续超限的新增输入并触发 `@max-length-exceed`。前后端可从主包直接复用纯函数 `countGraphemes(text)`。

## 安全 `editorProps` 与稳定 `extraExtensions`

- **`editorProps: SafeHostEditorProps`**：深合并保留编辑器核心布局类名（`.inline-prose` 等），宿主 DOM 事件钩子排在内置只读与粘贴安全守卫之后执行，且支持运行期动态增删事件处理器而**不触发 Session 重建**。
- **`extraExtensions`**：除直接传入 `AnyExtension[]` 外，推荐传入稳定扩展描述符 `{ key, revision?, create }`，既避免父组件重渲染产生新数组引用导致无限重建，又能在配置变更（递增 `revision`）时精确触发重建；所有附加扩展及其 `addExtensions()` 递归子树均自动接入重名冲突检测与预览态只读事务守卫。

## 图库、模板、AI 托管、大纲与 Z-Index

- **图库与模板**：`:gallery-images="images"`、`:custom-templates="templates"`（见 [模板与图库](../features/templates-gallery.md)）。
- **AI 托管**：`:ai-config="{ provider: 'openai', storageMode: 'proxy', endpoint: '/api/ai' }"`（见 [AI 配置 API](../api/ai-config.md)）。
- **大纲初始展开**：`:default-outline-expanded="true"`（默认收起，见 [大纲目录](../features/outline.md)）。
- **浮层基准层级**：`:z-index-base="1500"`（默认 `1000`，浮层严格挂载于实例内 `.yaniv-editor__overlay-portal`，绝不逃逸 `document.body`，见 [Z-Index 与浮层挂载](./z-index.md)）。

## Expose 实例方法

```ts
const editorRef = ref<InstanceType<typeof YanivEditor>>();

editorRef.value?.getEditor(); // Tiptap Editor | null
editorRef.value?.getJSON(); // JSONContent | null
editorRef.value?.getHTML(); // string
editorRef.value?.getText(); // string
editorRef.value?.getCharacterCount(); // number（与 maxLength 同源的字素簇计数）
```
