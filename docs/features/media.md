# 媒体

图片与视频是独立能力，分别由 `features.image` 和 `features.video` 控制。

## 启用

```vue
<YanivEditor preset="full" />
<YanivEditor preset="basic" :features="{ video: true }" />
<YanivEditor preset="full" :features="{ image: true, video: false }" />
```

## 上传

未传 `uploadImage` / `uploadVideo` 时，本地上传回退为 **`blob:` 对象 URL**（`URL.createObjectURL(file)`），并提示未配置上传处理器。
该地址刷新即失效，只适合本地预览，不可入库：

```vue
<YanivEditor
  preset="full"
  :upload-image="async (file) => uploadToServer(file)"
  :upload-video="async (file) => uploadToServer(file)"
/>
```

上传回调变化**不会**触发 session 重建；扩展在事件触发时通过 getter 读取最新引用。

## 图片

- **块级原子节点**：`ResizableImage` 采用标准块级原子节点（`inline: false, group: "block", atom: true`），避免图片右侧出现等高长光标；选中后呈现清晰外框与拖拽缩放手柄，按 `Enter` 在图片正下方插入新空段，文末无空段时可通过零 AST 污染的虚拟尾随点击区直接点击续写。
- **插入与选中**：支持 full 顶栏 / notion 的 `/` 或拖拽手柄旁的 + 号块菜单（浮动菜单无插图入口）。空行插图后自动进入节点选中态并唤起工具栏，不再将光标静默掉入下一行开头。
- **删除落点**：选中图片按 `Backspace` 或点工具栏删除按钮时，移除图片并将光标退回同一父容器内上一块末尾（避免跳入下方表格首格）；按 `Delete` 落到下一块开头；若为父容器或表格单元格唯一子节点则原地留空段。
- **选中后**：图片上下文条（`ImageToolbar`）— 左 / 居中 / 右对齐（单步可撤销且保持选中态）、预览（Modal）、删除。
- **缩放**：拖拽缩放由 `ResizableImage`（`enableResize: true`）的节点手柄提供，不在上下文条里。
- **粘贴**：`PasteImage` 扩展随 `image` gate 一起注册，剪贴板粘贴图片与工具栏选图、拖拽上传共享同一条受控 `uploadImage` 批量有序上传管线（不再直塞 Base64 DataURL；同时自动拒绝 `image/svg+xml` 并校验 `maxImageSizeBytes`）。

## 视频

- **插入与统一块级交互**：支持 full 顶栏 / notion 块菜单；与图片共用同一套块级媒体插删选区逻辑——插入后自动选中，选中态按 `Enter` 在下方新建空段，`Backspace` / `Delete` / 工具栏删除按方向精确落点。
- **选中后**：视频上下文条（`VideoToolbar`）— 预览播放（Modal）、删除。
- 预览模式（`mode="preview"`）下视频仍可播放。

::: tip 媒体上下文条已接入 i18n
`ImageToolbar` / `VideoToolbar` 的按钮文案走 `useEditorT()`，随 `locale` 切换。
:::

## 无障碍：视频字幕

`VideoToolbar` 的预览与正文中的 `<video>` **不会**自动生成 `<track>` 字幕轨道——编辑器
无从获知上传资源是否有字幕，而挂一个空轨道对屏幕阅读器反而是噪音。

字幕属于内容侧责任：请在 `uploadVideo` 返回的资源上自行提供 WebVTT，并在你的播放场景中挂载。

```ts
const uploadVideo = async (file: File) => {
  const { videoUrl } = await api.upload(file);
  // 字幕与视频一同返回，由宿主页面在自己的播放器上挂 <track>
  return videoUrl;
};
```

## 图库

full preset 顶栏「图库」从当前文档收集图片，或通过 `galleryImages` 注入外部列表。详见 [模板与图库](./templates-gallery.md)。

## 相关

- [功能对照表](./feature-matrix.md)
- [集成 Props](../guide/integration-props.md)
