/**
 * `@yanivjs/yaniv-editor/content` 静态展示组件与同构渲染公共类型。
 * 严格零外部编辑器模块依赖，确保 `content` 子包 `.d.ts` 100% 零 `@tiptap/*` / `reka-ui` 引用。
 */

export type ContentAppearance = "default" | "word" | "notion" | "shadcn" | "custom";

export type ContentColorMode = "light" | "dark" | "auto";

export type ContentShadcnColorFormat = "css-color" | "hsl-channels";

export type ContentRootTag = "article" | "div" | "section";

export interface YanivContentViewProps {
  /** 待安全渲染的 HTML 字符串（来自编辑器 `getHTML()` 或服务端持久化展示 HTML） */
  content?: string | null;
  /** 根容器语义 HTML 标签（默认 `"article"`） */
  as?: ContentRootTag;
  /** 视觉外观主题（默认 `"default"`） */
  appearance?: ContentAppearance;
  /** 明暗色彩模式（默认 `"light"`；`"auto"` 在客户端自动跟随宿主主题作用域或系统偏好） */
  colorMode?: ContentColorMode;
  /** `appearance="shadcn"` 时消费宿主 CSS 变量的格式（默认 `"css-color"`） */
  shadcnColorFormat?: ContentShadcnColorFormat;
  /** `appearance="custom"` 时安全注入根节点的 `--ye-*` 自定义变量映射 */
  customAppearanceVars?: Record<string, string>;
  /**
   * 标题锚点 ID 安全前缀（默认 `"ye-h-"`；同页渲染多篇静态文档时可指定不同前缀避免锚点重名，
   * 传 `false` 或 `""` 可关闭标题 `id` 生成）。
   */
  headingIdPrefix?: string | false;
  /** 是否启用可选 KaTeX 数学公式排版增强（默认 `true`，未装 `katex` 时自动安全回退源码展示） */
  math?: boolean;
  /** 是否启用可选 `lowlight` 代码块语法高亮增强（默认 `true`） */
  codeHighlight?: boolean;
  /** 是否允许受控白名单源 Embed 渲染受限 `sandbox` `<iframe>`（默认 `false`，一律渲染安全书签卡） */
  allowEmbedIframe?: boolean;
  /** 额外受信任 HTTPS iframe 主机名精确白名单（仅 `allowEmbedIframe: true` 时生效） */
  allowedIframeHosts?: string[];
  /**
   * 是否在 SSR 与客户端同步首帧直接使用已通过 `preloadContentEnhancers()` 预加载的增强器（默认 `false`）。
   * - 默认 `false`：SSR 与客户端水合首帧统一输出 100% 逐字节一致的阶段 A+B 静态结构（零配置即零水合告警），
   *   客户端挂载完成后立即异步升级公式与代码高亮；
   * - 设为 `true`：配合服务端与客户端入口 `await preloadContentEnhancers()`，SSR 与客户端首帧同步直出增强 HTML；
   *   即使忘记预加载，两端仍保持对称的阶段 A+B 基线输出（绝不触发 Hydration Mismatch）并在挂载后自动升级。
   */
  ssrEnhance?: boolean;
}
