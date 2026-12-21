# 零内核静态展示与便携导出

在电商商品详情前台、知识库文章公开页、开发者社区百条富文本评论流等**纯阅读场景**中，若为每条内容实例化一个 ProseMirror/Tiptap 编辑器（`mode="preview"`），会引入编辑器内核包体积与大量运行时状态对象。

`v0.4.0` 新增 `@yanivjs/yaniv-editor/content` 与 `@yanivjs/yaniv-editor/content.css`，提供**100% 零编辑器内核、Node SSR 与浏览器同构一致**的静态展示组件 `<YanivContentView>` 与跨端便携导出函数 `toPortableHtml`。

## 核心契约与选型指南

| 对比维度           | `<YanivContentView>`（`/content`）                         | `<YanivEditor mode="preview">`            |
| ------------------ | ---------------------------------------------------------- | ----------------------------------------- |
| 编辑器内核体积     | **0 字节**（零 `@tiptap/*` / `prosemirror-*` / `reka-ui`） | 完整携带 Tiptap / ProseMirror 内核        |
| Node 22 / Nuxt SSR | **原生同构直出**（纯数据 HAST，无需 `DOMParser`/`jsdom`）  | 仅客户端挂载后初始化编辑器                |
| 单页百条实例       | 极轻量纯静态 DOM（轻松承载 120+ 复杂评论流）               | 不适合同页挂载数十个实例                  |
| 适用场景           | 前台详情页、博客文章、论坛主帖与评论流、SSR 页面           | 同一页面需在「编辑 ↔ 预览」间零损原地切换 |

::: info 单 npm 包安装与零内核打包边界
`@yanivjs/yaniv-editor/content` 作为主包 `@yanivjs/yaniv-editor` 的独立子路径发布：安装主包时包管理器仍会解析包顶层声明的 5 个核心 peer（`vue` + 4 个 `@tiptap/*` 核心包），但 `/content` 与 `/content.css` 的**运行时模块闭包、`.d.ts`/`.d.cts` 类型声明闭包与样式产物 100% 不引用任何编辑器内核或 UI 原语**（由静态架构护栏 `contentEntryZeroEditorKernel.test.ts` 与隔离 `tsc` 探针强制锁死）。因此在消费端仅引用 `/content` 的前台展示路由中，打包产物为 **0 编辑器内核字节**。
:::

## 存储与展示写端契约

若业务系统（如知识库、CMS）以 **ProseMirror JSON** 作为数据库权威编辑源，推荐在**写端保存时**同步保存一份展示 HTML（`editor.getHTML()`），前台直接将 HTML 传入 `<YanivContentView>`，从而让前台阅读路由彻底剥离编辑器 Schema 与内核依赖：

```ts
// 后台保存时（写端双产）
const payload = {
  contentJson: editorRef.value.getJSON(), // 权威编辑源（下次打开编辑器时回填）
  contentHtml: editorRef.value.getHTML(), // 供前台 <YanivContentView> 零内核同构直出
};
```

## 快速接入 `<YanivContentView>`

```vue
<script setup lang="ts">
import { YanivContentView } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";

// 若内容包含数学公式并已安装可选依赖 katex，请同时引入 KaTeX 样式：
// import "katex/dist/katex.min.css";

defineProps<{ html: string }>();
</script>

<template>
  <YanivContentView
    :content="html"
    appearance="shadcn"
    color-mode="auto"
    heading-id-prefix="post-h-"
  />
</template>
```

### 同构 HAST 三阶段隔离流水线

`<YanivContentView>` 绝不直接对输入执行裸 `v-html`，每份输入均经过纯数据 HTML5 AST（HAST）三阶段流水线：

1. **阶段 A（严格 UGC 白名单清洗）**：剥离 `<script>`、`<style>`、`on*` 事件、`<svg>`/`<math>` 命名空间（防御 mXSS）、任意用户 `id`/`name`（防御 DOM Clobbering）；按元素+属性 Sink 校验 URL（静态展示态拒绝 `blob:` 与 `data:image/svg+xml`，外链自动补齐 `rel="noopener noreferrer nofollow"`）；校验内联 `style` 单属性文法与数值上限；并**彻底剥离一切用户伪造的 `.katex*` / `.hljs*` 类名与生成结构**。
2. **阶段 B（全内置节点静态结构补齐）**：
   - **Callout 标注块**：自动补齐图标节点与 `.callout-block__body` 纵向正文容器（多段落垂直排布不错位）；
   - **Toggle 折叠块**：转换为浏览器原生语义 `<details class="toggle-block"><summary>`，无需任何运行时 JS 即可鼠标点击或键盘 `Enter`/`Space` 折叠展开；
   - **Embed 嵌入块**：默认渲染为零第三方追踪的安全外链书签卡（仅在显式开启 `:allow-embed-iframe="true"` 且命中受控域名白名单时渲染带 `sandbox` 的 `<iframe>`）；
   - **表格 / 任务列表 / 媒体 / 提及 / 分栏 / 标题锚点**：自动包裹 `.tableWrapper` 横向滚动容器、渲染 `disabled` 只读复选框、保留视频/图片尺寸与对齐、按 `headingIdPrefix` 生成安全标题锚点。
3. **阶段 C（受限可信增强）**：仅读取阶段 A/B 净化后的纯文本与 `data-latex`，在隔离生成器中执行 `lowlight` 代码语法高亮与可选 `katex` 公式排版（固定 `trust: false`、请求级隔离 `macros`、限制展开深度与单公式长度；未安装 `katex` 或语法错误时安全回退为可读源码文本）。内置有界缓存并在组件卸载或快速切源时通过 `generation` 自动丢弃过期异步任务。

### SSR 与零告警客户端水合

- **默认零配置模式（`ssrEnhance: false`）**：服务端 `renderToString` 与浏览器客户端水合首帧均同步输出 **100% 逐字节一致**的阶段 A+B 干净静态 HTML（确保零 Hydration Mismatch 告警）；客户端挂载（`onMounted`）后自动异步加载并升级代码高亮与 KaTeX 公式。
- **SSR 同步直出增强模式（`ssrEnhance: true`）**：若希望服务端首屏 HTML 直接携带高亮与公式 DOM，可在服务端与客户端应用入口先调用一次 `await preloadContentEnhancers()`，再为组件传入 `:ssr-enhance="true"`（即便某端未预加载，组件也会保持两端对称回退并在挂载后升级，绝不产生水合不匹配）。

### 三份样式表同页任意顺序共存

当同一页面既有编辑框又有静态内容流（例如社区回帖页同时加载 `inline.css` 与 `content.css`，或双栏后台同时加载 `style.css` 与 `content.css`）时，三条根选择器作用域彼此严格正交，**无论按何种顺序加载 CSS，`getComputedStyle` 均零互相覆盖**：

- Full Editor：`.yaniv-editor.document-layout .ProseMirror`（`style.css`）
- Inline Editor：`.yaniv-inline-editor .ProseMirror`（`inline.css`）
- Static Content：`.yaniv-prose`（`content.css`）

## 跨端便携导出 `toPortableHtml`

面向邮件、RSS 订阅器、富文本 WebView 或微信公众号/小程序 `rich-text` 等**无法加载外部 `content.css` 样式表**的跨端渠道，可使用 `toPortableHtml` 将编辑器 HTML 转换为带安全内联样式的便携 HTML，并获取明确的有损降级诊断 `warnings`：

```ts
import { toPortableHtml } from "@yanivjs/yaniv-editor/content";

// 1. 通用 Web 便携模式（保留语义标签，合并排版与表格/图片对齐内联样式）
const webResult = toPortableHtml(rawHtml, { target: "web-portable" });

// 2. 微信公众号 / 小程序富文本模式（自动将 <details> 折叠块、书签卡、任务列表复选框展平为基础兼容标签）
const mpResult = toPortableHtml(rawHtml, { target: "wechat-mp" });
console.log(mpResult.html);
console.log(mpResult.warnings);
// 例如：[{ code: "toggle-flattened", message: "...", count: 1 }]
```

::: warning 单向发布产物契约
`toPortableHtml` 的输出是针对目标外部平台展开内联样式或降级结构后的**单向展示产物**，仅供跨端发布与投递，**严禁将其回写覆盖数据库中的规范编辑源（ProseMirror JSON 或原始编辑器 HTML）**。
:::

## 相关参考

- [`YanivContentView` 与 `/content` API 参考](../api/yaniv-content-view.md)
- [外观与颜色（含 `appearance="shadcn"`）](./appearance.md)
- [预览模式](./preview-mode.md)
