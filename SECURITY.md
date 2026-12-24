# 安全策略 / Security Policy

## 支持的版本 / Supported versions

当前对最新的 `0.5.x` 发布线提供安全修复；更早的发布线请先升级至 `0.5.x`。

| Version | Supported |
| ------- | --------- |
| 0.5.x   | ✅        |
| 0.4.x   | ⚠️ 维护中 |
| < 0.4   | ❌        |

## 报告漏洞 / Reporting a vulnerability

**请不要通过公开 Issue 报告安全问题。**

请使用 GitHub 的 [Private vulnerability reporting](https://github.com/YanivWang/yaniv-editor/security/advisories/new)
提交。收到报告后：

- 3 个工作日内确认收悉；
- 10 个工作日内给出影响评估与修复计划；
- 修复发布后在 `CHANGELOG.md` 致谢报告者（可申请匿名）。

## 集成方需要知道的安全边界

库（编辑器与静态展示层）负责的部分：

- **按 Sink 分级的 URL 白名单（`safeUrl.ts`）**：先剥离 ASCII 控制字符与首尾空白，拒绝 `/\` 伪相对路径，并以固定安全 base 执行 WHATWG `new URL()` 规范化；严格按元素+属性 Sink 分离判定：
  - `a[href]`：仅允许 `http:` / `https:` / `mailto:` / `tel:` 与安全站内相对路径，外链自动补齐 `rel="noopener noreferrer nofollow"`；
  - `img[src]` / `video[src, poster]`：在编辑态额外允许当前会话 `blob:` 及安全光栅媒体 `data:`（**严格拒绝可执行脚本的 `data:image/svg+xml`**）；在静态发布态（`<YanivContentView>` / `sanitizeYanivHtml` / `toPortableHtml`）默认拒绝 `blob:` 与 `data:image/svg+xml`；
  - `iframe[src]`：仅允许 `https:` / `http:`（静态展示默认降级为安全书签卡片，仅在显式开启 `allowEmbedIframe` 且命中受控域名白名单时渲染带受限 `sandbox` 的 `<iframe>`）；
  - 一律剥离 `srcdoc`、`srcset`、`formaction`、`xlink:href` 及任何 `on*` 事件属性。
- **同构 HAST 三阶段隔离清洗（`@yanivjs/yaniv-editor/content`）**：
  - 摒弃不提供清洗保证的原始 `v-html` 直传，且不提供 `sanitize: false` 后门；
  - **阶段 A（严格 UGC 清洗）**：剔除 `<script>` / `<style>` / `<object>` 及 UGC 输入中的 `<svg>` / `<math>` 命名空间（阻断命名空间切换 mXSS），剥离任意用户 `id` / `name` 属性（防止 DOM Clobbering，标题锚点按安全前缀重新生成），并将任何用户伪造的 `.katex*` / `.hljs*` 生成类名与结构彻底剥离；
  - **阶段 C（隔离增强）**：仅基于干净纯文本与 `data-latex` 在隔离生成器中生成高亮与公式节点；KaTeX 固定 `trust: false`、限制 `maxExpand` / `maxSize` 与单公式字符上限并按单次调用隔离 `macros`。
- **单属性 CSS 值文法与数值上限白名单（`stylePolicy.ts`）**：编辑器 JSON 节点属性（`fontSize`、`lineHeight`、`TableCellWithBackground`、`Embed`、表格 `colwidth`）与静态 HTML 内联 `style` 均经过单值文法校验与合理尺寸上下限约束，拒绝分号多声明拼接、`url(...)`、`expression(...)`、`position`、`z-index` 与自定义 `--*` 变量注入。
- **受控图片导入管线**：文件选择、拖拽与剪贴板粘贴统一经过 MIME 类型校验（拦截 `image/svg+xml`）与 `maxImageSizeBytes` 大小限制。
- **双向 Markdown 安全沙箱（`@yanivjs/yaniv-editor/markdown`）**：强制 `allowDangerousHtml: false`（Markdown 内联原始 HTML 一律按纯文本保留，导出对普通文本与链接目的地编码/转义 `<`、`>` 防下游 Raw HTML XSS 与链接逃逸）；递归解析钳制深度上限 `32` 与表格跨度上限 `128` 防 DoS；未显式传入受权 `mentionResolver` 时绝不从 `@handle` 文本伪造 `Mention` 节点与用户 ID。
- **AI 建议零外链防外带沙箱（`profile: "ai-strict"`）**：AI 流式预览与采纳全程物理剥离 `<img>` / `<video>` / `<iframe>` / `<svg>` / `Embed` 与 CSS `url(...)`，阻断通过提示词注入触发外链图片/媒体自动加载外带敏感正文；流式期间使用内存 `DecorationSet` 渲染，零临时 Mark 污染文档 AST。
- **DOCX 导入导出安全防线**：`.docx` 导入在交给 `mammoth` 前执行纯 TS ZIP 预扫描（校验条目数 `<= 2000`、Central Directory / Local Header 交叉解压字节 `<= 64MB`、高压缩比炸弹及 `word/media/*` 嵌入图单图 `<= 25MP` / 整包 `<= 120MP` 像素头上限），嵌入图片走并发受控托管上传并经同构 `sanitizeHtmlToHast` 清洗；`.docx` 导出对媒体执行真实字节魔数校验（拒绝扩展名伪装），SVG 严格剥离 `<script>`、`on*`、`<foreignObject>` 与外部 `href`/`url(...)` 后附带真实 PNG fallback。

集成方（宿主服务端与应用）必须负责的部分：

- **服务端二次清洗与校验**：前端编辑器 Schema 与客户端清洗不能替代服务端安全边界。编辑器提交的 HTML / JSON 在入库前必须由服务端再次清洗校验（可在 Node 服务端直接复用同构的 `sanitizeYanivHtml` 或服务端白名单策略）。
- **禁止持久化临时 `blob:` URL**：未配置 `uploadImage` / `uploadVideo` 时回退的 `blob:` URL 仅供本地会话预览，生产环境必须接入真实对象存储上传服务。
- **`@mention` 提及目标权限复核**：客户端提交的 HTML `data-id` / `data-href`（或 JSON `attrs.id` / `attrs.href`）不可轻信，服务端在发送通知或建立关联前必须复核当前用户对该提及目标的访问与引用权限。
- **AI 密钥隔离**：生产环境请使用 `storageMode: "proxy"`，由后端网关托管模型密钥与鉴权；`local` 模式会将密钥存入浏览器 `localStorage`，仅适用于本地调试与个人演示。
- **上传内容安全扫描**：接入方的上传服务应对用户上传的媒体文件执行真实文件头（Magic Bytes）校验、尺寸限制、恶意文件扫描及 CDN 独立域名隔离（建议配合 `Content-Disposition` 与 CSP 策略）。
