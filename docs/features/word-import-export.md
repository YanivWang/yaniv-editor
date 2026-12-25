# Word 导入导出

Word 工具属于 **full preset 顶栏**，与 `appearance="word"` 视觉皮肤独立。

按需安装可选依赖（未安装不会阻塞宿主构建，点击对应按钮时会通过实例级浮层给出清晰提示而不会导致编辑器进入错误态）：

```bash
pnpm add mammoth          # 使用 .docx 导入时安装
pnpm add docx file-saver  # 使用 .docx 导出时安装
```

```vue
<YanivEditor preset="full" :upload-image="uploadImage" />
<YanivEditor preset="full" appearance="word" :upload-image="uploadImage" />
```

## 受限安全导入（`.docx`）

- **ZIP 与图片像素防炸弹预扫描（`docxZipGuard`）**：在进入 `mammoth` 解析前执行纯 TS 零依赖预扫描，拦截非 ZIP 文件、条目数爆炸（`> 2000`）、Central Directory / Local Header 交叉解压体积超限（`> 64MB`）、异常压缩比炸弹，以及 `word/media/*` 嵌入图片单图 `> 25MP` / 整包 `> 120MP` 像素头防 OOM。
- **受控并发托管图片管线**：通过 `mammoth.images.imgElement` 按并发度 `3` 接入实例统一图片策略——配置 `:upload-image` 时上传至对象存储并经 `normalizeSafeMediaUrl` 校验；未配置时自动降级为可随实例卸载自动回收的会话级 `blob:` URL；SVG 与超限单图跳过并汇入 `warnings`，不阻断正文。
- **双模式导入（在光标处插入 / 替换整个文档）**：打开导入弹窗时智能选择默认模式——当前文档非空默认「**在光标处插入**」（保留已有正文并在快照的光标/选区处按完整块结构插入，不弹覆盖确认），空文档默认「**替换整个文档**」，支持弹窗内一键切换。
- **同构安全清洗与单步可撤销**：`mammoth` 产出的 HTML 统一过同构 `sanitizeHtmlToHast` 安全清洗（支持 Heading 1–6、表格、列表与安全外链），无论插入还是替换模式，写入均走前后 `closeHistory` 封口的单笔可撤销原子事务（1 次 `Undo` 完整恢复导入前原文）。
- **两级确认防误覆**：选择「替换整个文档」且文档非空时先弹替换确认；异步解析/传图期间若用户继续编辑了文档，落盘前自动弹出**并发编辑冲突二次确认框**（插入模式会自动通过 `transaction.mapping` 将选区映射到最新位置），严禁静默覆盖新输入。

## 高保真 Schema JSON 直出导出（`.docx`）

导出核心 `exportDocJsonToWord(doc: JSONContent, options?)` 直接消费编辑器 `editor.getJSON()` 组装 OOXML（旧 `exportToWord(html)` 经同构 HAST 转 `JSONContent` 后委派至同一核心，返回 `{ blob, warnings }`）：

- **A4 版面与严格单位换算**：显式输出 A4 Section（`11906 × 16838` twips）与标准页边距；仅对合法正数 `px` 按 96 DPI 执行 `twip = px × 15` 与 `halfPoint = px × 1.5` 换算，拒绝 `em` / `rem` / `%` 盲算。
- **全组合 Marks 与高保真块级节点**：
  - 文本样式：6 位 RGB 字体色、字体族、字号、`w:shd` 全 RGB 高亮底色、粗斜下划删除线、上下标、等宽行内代码、安全外链 `ExternalHyperlink`，静默无损忽略历史 `aiHighlight`；
  - 表格与列表：跨行 `rowSpan`（`w:vMerge`）、跨列 `columnSpan`（`w:gridSpan`）、`colwidth` 缩放列宽、单元格背景色、表头行加粗重复、多级无序列表、独立重启与自定义 `start` 有序列表、任务列表 `☑ / ☐`；
  - 富容器与媒体：Callout 底色左边框与图标前缀、代码块、行内/块级 Math LaTeX、Mention；Toggle 与分栏按阅读序展开并回报 `warnings`，Video / Embed 导出为带链接的卡片段落并回报 `warnings`。
- **字节魔数媒体解析管线**：内置超时、单图/总字节上限与同 URL Promise 单飞去重，依据真实字节魔数识别格式（拒绝扩展名伪装）：
  - PNG / JPG / GIF / BMP：按 A4 版心等比缩放直出 `ImageRun`；
  - WebP / AVIF：浏览器端经 `createImageBitmap` / 离屏 Canvas 转码为真 PNG（纯 Node 无转码器时降级可读占位 + `warnings`）；
  - SVG：严格剥离 `<script>`、`on*`、`<foreignObject>` 与外部 `href`/`url(...)`，并按 `docx@9.7.1` `SvgMediaOptions` 附带真实 PNG fallback；
  - CORS / 404 / 超时 / 非法魔数：单图降级为 `[Image: ...]` 占位并记录 `warnings`，绝不中断整份 `.docx` 导出。

## 与 Office 粘贴的区别

| 能力   | Word 导入导出 | Office 粘贴        |
| ------ | ------------- | ------------------ |
| 控制   | full 顶栏     | `officePaste` gate |
| 场景   | 整文件 .docx  | 剪贴板 Ctrl+V      |
| notion | ❌            | ✅                 |

## 相关

- [Office 粘贴](./office-paste.md)
- [Markdown 双向引擎](./markdown.md)
