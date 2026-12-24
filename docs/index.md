# Yaniv Editor 文档

Vue 3.5+ 与 Tiptap 3 企业级无头富文本编辑器与同构零内核静态展示组件库（当前 **v0.5.0**）。

基于标准 `reka-ui` 无头原语与内置单文件纯 SVG 图标构建，**零 `ant-design-vue` 依赖**，支持 `appearance="shadcn"` 宿主设计系统融合与 Node 22 / Nuxt 同构 SSR 静态渲染（详见 [快速开始](./guide/getting-started.md)）。

## 快速链接

| 我想…                    | 从这里开始                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| 5 分钟接入               | [快速开始](./guide/getting-started.md)                                                                  |
| 零内核静态展示与跨端导出 | [零内核展示与便携导出](./guide/static-content.md) + [YanivContentView API](./api/yaniv-content-view.md) |
| 选 preset / 开功能       | [功能对照表](./features/feature-matrix.md)                                                              |
| 查 Props                 | [YanivEditor API](./api/yaniv-editor.md) · [YanivInlineEditor API](./api/yaniv-inline-editor.md)        |
| 接入 Shadcn / 自定义主题 | [外观与颜色](./guide/appearance.md)                                                                     |
| Notion 块编辑            | [块编辑](./features/block-editing.md)                                                                   |
| 双向 Markdown 引擎       | [Markdown 双向引擎](./features/markdown.md) + [Markdown API](./api/markdown.md)                         |
| 接 AI                    | [AI 辅助](./features/ai.md) + [AI 配置](./api/ai-config.md)                                             |
| 浮层 / z-index           | [Z-Index 与浮层](./guide/z-index.md)                                                                    |
| 理解代码结构             | [架构设计](./contributing/architecture.md)                                                              |
| 本地体验                 | 运行 `pnpm dev` → [localhost:9527](http://localhost:9527)                                               |
| 在线 Demo                | [yanivwang.github.io/yaniv-editor/examples/](https://yanivwang.github.io/yaniv-editor/examples/)        |

## 组件与子包形态

| 形态               | 导入路径                         | 样式入口                            | 场景                                        |
| ------------------ | -------------------------------- | ----------------------------------- | ------------------------------------------- |
| Full Editor        | `@yanivjs/yaniv-editor`          | `@yanivjs/yaniv-editor/style.css`   | 文档、CMS、知识库、电商详情后台             |
| Inline Editor      | `@yanivjs/yaniv-editor/inline`   | `@yanivjs/yaniv-editor/inline.css`  | 评论、社区回帖、紧凑表单                    |
| Static ContentView | `@yanivjs/yaniv-editor/content`  | `@yanivjs/yaniv-editor/content.css` | 零编辑器内核 SSR/详情页/百条评论流静态展示  |
| Markdown Engine    | `@yanivjs/yaniv-editor/markdown` | 零样式依赖                          | 零 DOM 同构双向 MDAST 解析/序列化与智能粘贴 |
| AI                 | `@yanivjs/yaniv-editor/ai`       | 随 `style.css` 提供                 | 可选 AI 辅助写作扩展（去单例状态机）        |

## Full Editor 四维 API

```vue
<YanivEditor
  v-model:content="doc"
  mode="edit"
  preset="basic"
  appearance="shadcn"
  color-mode="auto"
  :features="{ table: true }"
/>
```

- `mode` — `edit | preview`
- `preset` — `basic | full | notion`
- `appearance` — `default | word | notion | shadcn | custom`
- `colorMode` — `light | dark | auto`
- `features` — 能力覆盖

## 文档结构

- **指南** — 接入、零内核静态展示与便携导出、外观、预览、国际化、集成、Z-Index 与浮层
- **功能** — 逐项能力说明与 preset 对照
- **API** — `YanivEditor`、`YanivInlineEditor`、`YanivContentView`、`FeatureConfig`、Composables
- **贡献** — 目录结构与架构设计

完整架构规范见仓库根目录 [`ARCHITECTURE.md`](https://github.com/YanivWang/yaniv-editor/blob/main/ARCHITECTURE.md)。
