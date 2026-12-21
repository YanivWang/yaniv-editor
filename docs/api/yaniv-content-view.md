# YanivContentView 与 `/content` API

同构零编辑器内核静态展示组件、HTML 安全清洗与便携导出工具集（运行时、类型与 CSS 100% 零 `@tiptap/*` / `prosemirror-*` / `reka-ui` 依赖）。

## 导入

```ts
import {
  YanivContentView,
  sanitizeYanivHtml,
  toPortableHtml,
  preloadContentEnhancers,
  renderYanivContentSync,
  renderYanivContentAsync,
  clearYanivContentCache,
  YANIV_SANITIZE_POLICY_VERSION,
} from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";
```

## `<YanivContentView>` Props

| Prop                   | 类型                                                      | 默认值        | 说明                                                                                     |
| ---------------------- | --------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------- |
| `content`              | `string \| null`                                          | `""`          | 待安全清洗与渲染的 HTML 字符串                                                           |
| `as`                   | `"article" \| "div" \| "section"`                         | `"article"`   | 根容器语义 HTML 标签（固定挂载 `.yaniv-prose` 作用域）                                   |
| `appearance`           | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`   | 视觉外观主题                                                                             |
| `colorMode`            | `"light" \| "dark" \| "auto"`                             | `"light"`     | 明暗模式（`"auto"` 在客户端优先跟随宿主 `.dark` / `[data-color-mode]` 作用域再回退系统） |
| `shadcnColorFormat`    | `"css-color" \| "hsl-channels"`                           | `"css-color"` | `appearance="shadcn"` 时消费宿主 CSS 变量的颜色格式                                      |
| `customAppearanceVars` | `Record<string, string>`                                  | —             | `appearance="custom"` 时注入根容器的实例级 `--ye-*` 视觉变量                             |
| `headingIdPrefix`      | `string \| false`                                         | `"ye-h-"`     | 标题安全锚点前缀（同页多篇文档可传不同前缀防重名；传 `false` 或 `""` 关闭锚点生成）      |
| `math`                 | `boolean`                                                 | `true`        | 是否启用可选 KaTeX 公式排版增强（未装 `katex` 时自动回退为安全源码文本）                 |
| `codeHighlight`        | `boolean`                                                 | `true`        | 是否启用 `lowlight` 代码块语法高亮增强                                                   |
| `allowEmbedIframe`     | `boolean`                                                 | `false`       | 是否允许受信任白名单源 Embed 渲染受限 `sandbox` `<iframe>`（默认渲染安全书签卡）         |
| `allowedIframeHosts`   | `string[]`                                                | `[]`          | 额外允许的 HTTPS iframe 主机名白名单（仅 `allowEmbedIframe: true` 时生效）               |
| `ssrEnhance`           | `boolean`                                                 | `false`       | 配合 `preloadContentEnhancers()` 在 SSR 与水合首帧同步直出增强 HTML                      |

## 核心纯函数 API

### `sanitizeYanivHtml(html)`

在 Node 服务端（无需 `DOMParser`）或浏览器端同步执行**阶段 A（严格 UGC 白名单清洗）**，返回逐字节幂等的干净 HTML 字符串（仅接收单参数 `html: string`）。如需同时执行阶段 B（全内置节点静态结构补齐与标题锚点前缀映射），请调用 `renderYanivContentSync(html, options).html`。

```ts
const safeHtml = sanitizeYanivHtml(untrustedHtml);

// 如需同步执行阶段 A + 阶段 B 静态结构补齐（如生成标题安全前缀锚点与原生 <details> 折叠块）：
const { html: staticEnrichedHtml } = renderYanivContentSync(untrustedHtml, {
  headingIdPrefix: "doc-h-",
  allowEmbedIframe: false,
});
```

### `toPortableHtml(html, options?)`

将 HTML 安全清洗并转换为自带内联样式的跨端便携 HTML，返回 `{ html, warnings }`：

```ts
interface ToPortableHtmlOptions {
  /** 目标平台配置，默认 "web-portable" */
  target?: "web-portable" | "wechat-mp";
  headingIdPrefix?: string | false;
}

interface ToPortableHtmlResult {
  html: string;
  warnings: PortableHtmlWarning[];
}
```

全部 7 种 `PortableHtmlWarning.code`（`PortableHtmlWarningCode`）诊断码：

- `"toggle-flattened"`：`wechat-mp` 目标下原生 `<details>` 折叠块展开为静态分组卡片；
- `"embed-downgraded-to-card"`：嵌入块降级为含明文链接的静态卡片；
- `"video-downgraded-to-card"`：`wechat-mp` 下 `<video>` 降级为含视频源地址的静态提示卡片；
- `"math-fallback-text"`：便携环境下数学公式降级为等宽可读 LaTeX 公式文本；
- `"checkbox-replaced-with-glyph"`：`wechat-mp` 下任务复选框 `<input type="checkbox">` 替换为 `☑` / `☐` 静态勾选符号；
- `"column-layout-converted-to-flex"`：多列 Grid 布局转换为跨端兼容性更高的 Flex 并排容器；
- `"external-link-href-stripped"`：`wechat-mp` 目标下保留链接文本样式并剥离受限外部 `href` 属性。

### `preloadContentEnhancers(options?)`

在 SSR 服务端启动或客户端入口预加载 `lowlight`（及可选安装的 `katex`），使 `renderYanivContentSync(..., { usePreloadedEnhancers: true })` 与 `<YanivContentView :ssr-enhance="true">` 可同步直出代码高亮与公式排版。

### `renderYanivContentAsync(html, options?)` / `renderYanivContentSync(html, options?)`

底层同构渲染管线函数，内置按「内容哈希 + 策略版本 `YANIV_SANITIZE_POLICY_VERSION` + 渲染配置」隔离的有界缓存（可通过 `clearYanivContentCache()` 手动清空）。

## 安全校验辅助导出

`/content` 子包同时导出了零依赖的 URL 与单属性 CSS 校验纯函数，便于宿主在 Node 服务端或自定义渲染层复用同一套安全基线：

- URL 白名单：`normalizeSafeUrlForSink`、`normalizeSafeUrl`、`normalizeSafeMediaUrl`、`normalizeSafeFrameUrl`、`stripUrlControlsAndTrim`
- CSS 单属性文法：`sanitizeInlineStyleAttribute`、`normalizeSafeCssColor`、`normalizeSafeCssDimension`、`normalizeSafePixelDimension`、`normalizeSafeFontSize`、`normalizeSafeLineHeight`、`normalizeSafeFontFamily`、`normalizeSafeTextAlign`、`normalizeSafeMediaAlign`、`normalizeSafeColwidthAttribute`

## 相关

- [零内核静态展示与便携导出指南](../guide/static-content.md)
- [安全策略（SECURITY.md）](https://github.com/YanivWang/yaniv-editor/blob/main/SECURITY.md)
