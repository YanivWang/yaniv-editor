# 常见问题

## Full、Inline 还是 Static ContentView？

- **文档 / CMS / 知识库长文编辑** → `YanivEditor`（`@yanivjs/yaniv-editor`）
- **评论 / 社区回帖 / 表单紧凑富文本输入** → `YanivInlineEditor`（`@yanivjs/yaniv-editor/inline`）
- **前台详情页 / SSR 页面 / 单页百条静态富文本评论流** → `YanivContentView`（`@yanivjs/yaniv-editor/content`，**0 编辑器内核字节**）

## 还需要安装或全局注册 Ant Design Vue 吗？

**完全不需要。** 自 `v0.4.0` 起，Yaniv Editor 已 **100% 移除 `ant-design-vue` 与 `@ant-design/icons-vue` 依赖**，内部 UI 原语基于标准 `reka-ui` 与单文件纯 SVG 图标构建。无论宿主使用的是 Shadcn Vue、Element Plus、Naive UI、Ant Design Vue 还是纯手写 Tailwind CSS，都零冲突开箱即用。

## 如何直接复用宿主的 Shadcn / Tailwind 主题色？

传入 `appearance="shadcn" color-mode="auto"` 即可（Tailwind v4 默认 `shadcnColorFormat="css-color"`；若宿主使用 Tailwind v3 裸 HSL 通道变量，加 `shadcn-color-format="hsl-channels"`）。详见 [外观与颜色](./guide/appearance.md)。

## 如何启用全部 Full 能力？

```vue
<YanivEditor preset="full" />
```

AI 需额外开启：

```vue
<YanivEditor preset="full" :features="{ ai: true }" :ai-config="aiConfig" />
```

## Notion 风格怎么配？

- **块编辑行为** → `preset="notion"`
- **视觉皮肤** → `appearance="notion"`

```vue
<YanivEditor preset="notion" appearance="notion" :ai-config="aiConfig" />
```

## 只读展示怎么选？

- 同一页面需在「编辑 ↔ 预览」间原地切换：`<YanivEditor mode="preview" :initial-content="html" />`（见 [预览模式](./guide/preview-mode.md)）。
- 纯阅读页、SSR 或百条评论列表：`<YanivContentView :content="html" />`（见 [零内核展示与便携导出](./guide/static-content.md)）。

## `basic` 没有表格/视频？

v0.1.0 起 `basic` 默认仅启用 **image**。按需叠加能力：

```vue
<YanivEditor preset="basic" :features="{ table: true, video: true }" />
```

## 上传走自己的 OSS？剪贴板粘贴图片也会走上传吗？

传 `uploadImage` / `uploadVideo`。自 `v0.4.0` 起，选图、拖拽、斜杠命令以及**剪贴板直接粘贴图片**均统一走 `uploadImage` 受控上传管线（不再直塞 Base64 DataURL）。详见 [集成 Props](./guide/integration-props.md)。

## 多语言？

`:locale="'zh-CN'"` 或 `'en-US'`，见 [国际化](./guide/i18n.md)。

## 浮层被宿主 Modal 挡住 / 如何配置 z-index？

默认 `zIndexBase` 为 `1000`，所有浮层均挂载在编辑器内 overlay portal。宿主全局 Modal 需盖住编辑器全部浮层时，z-index 应高于 `zIndexBase + 100`（默认 **1100**），或降低编辑器的 `zIndexBase`。详见 [Z-Index 与浮层](./guide/z-index.md)。

## 在哪看完整功能列表与架构规范？

- [功能对照表](./features/feature-matrix.md)
- [架构设计](./contributing/architecture.md) 与根目录 `ARCHITECTURE.md`
