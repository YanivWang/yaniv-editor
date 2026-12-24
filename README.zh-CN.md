# Yaniv Editor

[English](./README.md) | 简体中文

基于 Vue 3.5+ 与 Tiptap 3 的企业级无头富文本编辑器、同构双向 Markdown 引擎与零内核静态展示组件库（**v0.5.1**）。

| 形态                | 引入路径                         | 样式入口                            | 适用场景                                               |
| ------------------- | -------------------------------- | ----------------------------------- | ------------------------------------------------------ |
| `YanivEditor`       | `@yanivjs/yaniv-editor`          | `@yanivjs/yaniv-editor/style.css`   | 文档、CMS、知识库、电商详情后台                        |
| `YanivInlineEditor` | `@yanivjs/yaniv-editor/inline`   | `@yanivjs/yaniv-editor/inline.css`  | 评论、社区回帖、表单紧凑富文本输入（零 Full 壳层代码） |
| `YanivContentView`  | `@yanivjs/yaniv-editor/content`  | `@yanivjs/yaniv-editor/content.css` | **零编辑器内核**同构 SSR/客户端静态详情展示与便携导出  |
| Markdown 引擎       | `@yanivjs/yaniv-editor/markdown` | —                                   | 零 DOM 同构双向 Markdown AST 编译与多源剪贴板路由      |
| AI（可选）          | `@yanivjs/yaniv-editor/ai`       | 随 `style.css` 提供                 | 实例级 AI 会话控制器、`YanivAiHost` 与写作扩展         |

完整 API 参考与使用指南见 [`docs/`](./docs/index.md)（[在线文档](https://yanivwang.github.io/yaniv-editor/) · 运行 `pnpm docs:dev` 启动本地文档站）。[在线 Demo](https://yanivwang.github.io/yaniv-editor/examples/)。破坏性变更与迁移说明：[`CHANGELOG.md`](./CHANGELOG.md)。架构设计：[`ARCHITECTURE.md`](./ARCHITECTURE.md)。

## 安装

`v0.4.0` 已彻底清退 `ant-design-vue`（UI 底座基于标准 `reka-ui` 无头原语与内置单文件纯 SVG 图标构建），并将所有内置叶子扩展打入库 `dependencies`（按 gate 动态分包加载）。宿主只需安装 `vue`（`^3.5.0`）与 4 个 Tiptap 单实例核心包：

```bash
pnpm add @yanivjs/yaniv-editor vue @tiptap/core @tiptap/vue-3 @tiptap/starter-kit @tiptap/pm
```

按需可选依赖（Optional Peers，仅在使用对应功能时安装，未安装不会阻塞宿主构建）：

- **数学公式（KaTeX）**：`pnpm add katex`（并在宿主入口引入 `import "katex/dist/katex.min.css"`）
- **Word `.docx` 导入**：`pnpm add mammoth`
- **Word `.docx` 导出**：`pnpm add docx file-saver`

### 入口速览

```ts
// 1. 完整编辑器（Full）
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";

// 2. 行内/评论编辑器（Inline）
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";

// 3. 同构零编辑器内核静态展示与便携 HTML 转换（Static Content）
import { YanivContentView, sanitizeYanivHtml, toPortableHtml } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";

// 4. 同构零 DOM 双向 Markdown 引擎与剪贴板路由
import {
  parseMarkdownToDoc,
  serializeDocToMarkdown,
  MarkdownPaste,
} from "@yanivjs/yaniv-editor/markdown";

// 5. AI 辅助扩展（可选 — 实例级会话控制器、DecorationSet 与声明式 YanivAiHost）
import {
  AiSessionExtension,
  AiSessionController,
  YanivAiHost,
  ContinueWritingExtension,
  AiMenuButton,
  useAiConfig,
} from "@yanivjs/yaniv-editor/ai";
```

## 快速上手

### 1. 完整编辑器（受控 JSON / HTML 或非受控初始内容）

`YanivEditor` 支持非受控 `:initial-content` + `@update`，也支持基于 `doc.eq` 语义短路（防光标跳变、支持 `""` 清空与中文 IME 缓冲）的受控 `v-model:content`（通过实例级固定的 `contentFormat="json" | "html"` 指定协议，默认 `"json"`）：

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";
import type { JSONContent } from "@tiptap/core";

const doc = ref<JSONContent>({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello Yaniv v0.5.0" }] }],
});
</script>

<template>
  <YanivEditor
    v-model:content="doc"
    content-format="json"
    mode="edit"
    preset="full"
    appearance="shadcn"
    color-mode="auto"
  />
</template>
```

### 2. 行内与评论编辑器（按需分包评论能力）

`YanivInlineEditor` 使用 `v-model:content`（HTML 字符串），支持按需开启 `emoji`、`mention`、`image`、`codeBlock` 及基于 `Intl.Segmenter` 字素簇的零静默裁剪 `maxLength`：

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";

const replyHtml = ref("<p></p>");
const members = [
  { id: "u-1", label: "Ada", type: "user" as const },
  { id: "u-2", label: "Grace", type: "user" as const },
];
</script>

<template>
  <YanivInlineEditor
    v-model:content="replyHtml"
    appearance="shadcn"
    color-mode="auto"
    placeholder="友善发言，支持 @提及、表情与贴图…"
    :max-length="500"
    :mention-items="members"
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
</template>
```

### 3. 零编辑器内核静态展示与跨端便携 HTML（SSR / 详情页 / 百条评论流）

`@yanivjs/yaniv-editor/content` 的运行时模块图、类型声明与 `content.css` **100% 零 `@tiptap/*` / `prosemirror-*` / `reka-ui` 引入**，内置纯数据同构 HAST 三阶段清洗与结构补齐（原生 `<details>` 折叠块、Callout 纵向正文容器、Embed 安全书签卡、受限 KaTeX 与 `lowlight` 高亮），支持 Node 22 无 `DOMParser` SSR `renderToString` 与客户端零告警水合：

```vue
<script setup lang="ts">
import { YanivContentView, toPortableHtml } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";

const articleHtml = '<div data-type="callout" data-icon="💡"><p>零编辑器内核渲染</p></div>';
// 导出带内联样式与损失诊断的跨端便携 HTML（供邮件 / RSS / 微信公众号 / 小程序富文本展示）
const { html: wechatHtml, warnings } = toPortableHtml(articleHtml, { target: "wechat-mp" });
</script>

<template>
  <YanivContentView :content="articleHtml" appearance="shadcn" color-mode="auto" />
</template>
```

## 完整编辑器 API（`YanivEditor`）

| 属性                     | 类型                                                      | 默认值             | 说明                                                                       |
| ------------------------ | --------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------- |
| `mode`                   | `"edit" \| "preview"`                                     | `"edit"`           | 编辑态 / 只读展示态                                                        |
| `preset`                 | `"basic" \| "full" \| "notion"`                           | `"basic"`          | 默认能力 + 布局组合                                                        |
| `appearance`             | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`        | 视觉皮肤                                                                   |
| `shadcnColorFormat`      | `"css-color" \| "hsl-channels"`                           | `"css-color"`      | `appearance="shadcn"` 时适配 Tailwind v4 完整色值或 v3 裸 HSL 通道         |
| `colorMode`              | `"light" \| "dark" \| "auto"`                             | `"light"`          | 配色模式（`"auto"` 优先跟随宿主 `.dark` / `[data-color-mode]` 再回退系统） |
| `features`               | `FeatureConfig`                                           | 跟随 preset        | 按需覆盖能力开关（`undefined` 继承 preset）                                |
| `initialContent`         | `string \| JSONContent`                                   | 内置占位段落       | 非受控初始内容（未传 `content` 时生效）                                    |
| `content`                | `JSONContent \| string`                                   | `undefined`        | 受控内容（`v-model:content`；`""` 清空为空段落）                           |
| `contentFormat`          | `"json" \| "html"`                                        | `"json"`           | 受控模式实例级固定格式                                                     |
| `placeholder`            | `string`                                                  | locale 默认占位    | 普通段落占位文案（`""` 禁用；动态更新免重建）                              |
| `maxLength`              | `number`                                                  | —                  | `Intl.Segmenter` 可见字素簇上限（零自动裁剪旧数据，动态更新免重建）        |
| `customAppearanceVars`   | `Record<string, string>`                                  | —                  | `appearance="custom"` 时的实例级视觉 `--ye-*` 变量                         |
| `zIndexBase`             | `number`                                                  | `1000`             | 浮层 z-index 基准（`--ye-z-base`）                                         |
| `uploadImage`            | `(file: File) => Promise<string>`                         | 回退 `blob:` URL   | 统一图片上传回调（覆盖选图、拖拽、剪贴板粘贴与斜杠命令）                   |
| `maxImageSizeBytes`      | `number`                                                  | `10485760` (10 MB) | 单张上传图片字节上限                                                       |
| `uploadVideo`            | `(file: File) => Promise<string>`                         | 回退 `blob:` URL   | 视频上传处理函数                                                           |
| `galleryImages`          | `GalleryImage[]`                                          | 当前文档中的图片   | 外部图库来源                                                               |
| `customTemplates`        | `TemplateItem[]`                                          | 内置模板           | 额外的文档模板                                                             |
| `mentionItems`           | `MentionItem[]`                                           | `undefined`        | `@` 提及候选项（未传或 `[]` 显示本地化“无匹配结果”，变更免重建）           |
| `extraExtensions`        | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`               | 附加扩展或稳定描述符 `{ key, revision?, create }`                          |
| `editorProps`            | `SafeHostEditorProps`                                     | —                  | 安全 ProseMirror `EditorProps` 子集（深合并类名，动态委托免重建）          |
| `locale`                 | `string`                                                  | `"zh-CN"`          | 语言代码（`zh-CN` \| `en-US`）                                             |
| `defaultOutlineExpanded` | `boolean`                                                 | `false`            | `outline` 能力开启时大纲面板是否初始展开                                   |
| `markdownPaste`          | `boolean \| MarkdownPasteConfig`                          | `true`             | 剪贴板高置信度 Markdown 自动识别与可选受权 `mentionResolver`（免重建）     |
| `aiConfig`               | `YanivEditorAiConfig`                                     | —                  | 宿主侧托管的 AI 配置                                                       |

**主要事件**：

- `@update(json: JSONContent)` — 文档变更时派发 ProseMirror JSON
- `@update:content(value: JSONContent | string)` — 配合 `v-model:content`，按 `contentFormat` 派发
- `@update-html(html: string)` — 仅在宿主显式监听该事件（或 `contentFormat === "html"`）时惰性序列化 HTML
- `@max-length-exceed(payload: MaxLengthExceedPayload)` — 用户新增输入超出 `maxLength` 被拦截时触发
- `@content-error(diagnostic: ContentSyncDiagnostic)` — 受控输入格式非法时触发可观测诊断
- `@session-error(diagnostic: EditorSessionErrorDiagnostic)` — 会话扩展冲突、内容不兼容或运行时错误诊断

## 行内编辑器 API（`YanivInlineEditor`）

| 属性                   | 类型                                                      | 默认值                     | 说明                                                       |
| ---------------------- | --------------------------------------------------------- | -------------------------- | ---------------------------------------------------------- |
| `content`              | `string`                                                  | `undefined`                | HTML 字符串；配合 `v-model:content`（`""` 受控清空）       |
| `mode`                 | `"edit" \| "preview"`                                     | `"edit"`                   | 编辑态 / 只读态                                            |
| `appearance`           | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`                | 视觉外观皮肤                                               |
| `shadcnColorFormat`    | `"css-color" \| "hsl-channels"`                           | `"css-color"`              | `appearance="shadcn"` 宿主颜色变量格式                     |
| `customAppearanceVars` | `Record<string, string>`                                  | —                          | `appearance="custom"` 实例级视觉 `--ye-*` 变量             |
| `colorMode`            | `"light" \| "dark" \| "auto"`                             | `"light"`                  | 配色模式                                                   |
| `toolbar`              | `InlineToolbarConfig`                                     | 撤销重做 + 文本格式 + 链接 | 工具栏与按需 Schema 开关（支持 `emoji`/`mention`/`image`） |
| `placeholder`          | `string`                                                  | —                          | 普通段落占位文案（动态更新免重建）                         |
| `maxLength`            | `number`                                                  | —                          | 可见字素簇上限（零自动裁剪，动态更新免重建）               |
| `showCharacterCount`   | `boolean`                                                 | 有 `maxLength` 时自动开启  | 是否显示底部字素计数角标                                   |
| `uploadImage`          | `(file: File) => Promise<string>`                         | 回退 `blob:` URL           | `toolbar.image: true` 时的统一图片上传回调                 |
| `maxImageSizeBytes`    | `number`                                                  | `10485760` (10 MB)         | 单张上传图片字节上限                                       |
| `mentionItems`         | `MentionItem[]`                                           | `undefined`                | `toolbar.mention: true` 时的 `@` 提及候选项                |
| `extraExtensions`      | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`                       | 附加扩展或 `{ key, revision?, create }` 稳定描述符         |
| `editorProps`          | `SafeHostEditorProps`                                     | —                          | 安全 ProseMirror `EditorProps` 子集（免重建）              |
| `locale`               | `string`                                                  | `"zh-CN"`                  | 语言代码                                                   |
| `zIndexBase`           | `number`                                                  | `1000`                     | 浮层 z-index 基准                                          |

## 组件实例方法（Expose）

`YanivEditor` 与 `YanivInlineEditor` 通过 `ref` 暴露统一的实例方法：

```ts
interface YanivEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  getCharacterCount: () => number; // 与 maxLength 同源的 Intl.Segmenter 可见字素簇计数
}
```

## 本地开发与验证

```bash
pnpm install
pnpm dev              # 示例站（含电商详情 & 社区 120 评压测样板）→ http://localhost:9527
pnpm docs:dev         # VitePress 文档站
pnpm run verify       # 类型检查 + 单元测试覆盖率 + ESLint + Stylelint + Prettier
pnpm run build:check  # 生产构建 + 全入口体积预算与 Node16/NodeNext/Bundler 严格 tsc 探针检验
pnpm run test:e2e     # Playwright 真实 Chromium 全套 E2E 测试
```

## 安全与无障碍

- **同构清洗与按 Sink 分级白名单**：静态展示子包采用三阶段隔离 HAST 清洗（剥离伪造 `.katex`/`.hljs`、阻断 SVG/MathML mXSS 与 DOM Clobbering）；全链路 URL 剥离控制字符、拒绝 `/\` 伪相对路径并按 `a[href]` / `img[src]` / `video[src]` / `iframe[src]` 分级校验；单属性 CSS 值通过严格文法与数值上限白名单过滤。
- **服务端二次复核责任**：前端 Schema 与清洗不能替代后端安全边界——入库前必须在服务端二次清洗 HTML/JSON、复核 `@mention` 被提及实体权限，并确保不将临时 `blob:` 预览 URL 持久化入库。详见 [`SECURITY.md`](./SECURITY.md)。
- **无障碍（WAI-ARIA）**：所有交互原语均基于 `reka-ui` 构建并满足五态焦点恢复状态机，模态框具备 `aria-modal="true"` 与本地化关闭标签，Emoji 面板支持二维键盘漫游，CI 中 `eslint-plugin-vuejs-accessibility` 零告警。

## 许可证

[MIT](./LICENSE)。保留上游 [benngaihk/Tiptap-UI-Kit](https://github.com/benngaihk/Tiptap-UI-Kit)（MIT）及内置图标几何路径所源自的 Lucide（ISC）/ Feather（MIT）版权声明，详见 [`NOTICE`](./NOTICE)。
