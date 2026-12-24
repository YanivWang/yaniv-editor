# Office 粘贴

由 `features.officePaste` 控制，增强从 Word / Excel / WPS 粘贴的内容。

## 启用

```vue
<YanivEditor preset="full" />
<YanivEditor preset="notion" />
```

## 支持

| 来源            | 行为                                                                                |
| --------------- | ----------------------------------------------------------------------------------- |
| Word / WPS HTML | 列表、书签、MSO 样式类、行号、逻辑图片归并与安全外链直保等 transform 流水线         |
| Word / WPS RTF  | 4.1 节受限 RTF 解析 + 确定性 `spid/shplid` 保守图片恢复（同图去重、托管上传）       |
| Excel           | 表格结构 transform，并带入单元格背景色、对齐与字体色                                |
| 超长文档粘贴    | `handleDOMEvents.paste` O(1) 前置拦截 + 后台时间片解析 + 单步原子撤销               |
| 无法恢复的图片  | 矢量图（EMF/WMF）、数量失配或上传失败时就地占位并触发 `onPasteFromOfficeWithImages` |

## 超长文档粘贴前置拦截（v0.5.0）

当粘贴的 HTML 或纯文本超过阈值（默认 `64KB`，可通过 `OfficePasteOptions.largePasteThresholdChars` 调整）时：

1. 在原生 **`handleDOMEvents.paste`** 阶段以 O(1) 判定同步快照剪贴板数据并 `preventDefault()`，把同步主线程耗时压至毫秒级，彻底绕开 ProseMirror 同步全量 `parseFromClipboard` 卡顿；
2. 在实例 `.yaniv-editor__overlay-portal` 内展示轻量可取消进度浮层（纯内联 `var(--ye-*)` 样式），后台按每片 `<= 12ms` 时间片解析不可拆分的完整顶层块（整张 `<table>` 保持跨行 `rowspan`/`colspan`、整棵 `<ul>/<ol>` 保持嵌套列表闭合）；
3. 中途点击「取消」、切入 `mode="preview"` 只读态或销毁实例时立即丢弃内存 `Slice`（文档零脏写、宿主零残缺 `update` 事件）；
4. 完成后恢复实时映射的选区书签，以**前后 `closeHistory` 封口的唯一事务**原子提交——即使后台解析跨过 `500ms` 合并窗，仍保证 **1 次 `Undo` 完整撤回、1 次 `Redo` 完整重做**。

## 桌面 Word / WPS 剪贴板 RTF 图片保守恢复（v0.5.1）

从桌面版 Microsoft Word / WPS 复制带图文档（剪贴板同时包含 `text/html` 与 `text/rtf` / `application/rtf`）时：

1. **逻辑图片槽位归并**：在破坏性清洗之前通过线性引号感知扫描器将互斥 VML（`<!--[if gte vml 1]>`）+ `!vml` `<img>` + 表格隐藏零尺寸 `class=shape` 影子归并为单一逻辑槽位，直接剥离列表项目符号装饰图，并对已是合法安全 `http(s):` 的外链图片解码保留；
2. **受限纯 TS RTF 解析**：迭代栈扫描正文图片组，强制校验总字节、嵌套深度、括号平衡、`\binN` 越界与 PNG/JPEG 真实魔数及像素头上限；排除页眉页脚、脚注、`listpicture`、`fIsBullet=1`、`nonshppict`、`shprslt`、`fillBlip` 与未知 `{\*\...}` 目的组；
3. **保守恢复与去重托管上传**：仅当 `o:spid === \shplid` 唯一命中或无歧义等长匿名拓扑时，才经实例 `uploadImage`（未配置时降级为可回收会话级 `blob:` URL）完成同图内容哈希去重上传，并由 4.2 节统一单事务管线原子提交（1 次 `Undo` 全量撤回）；
4. **绝不猜测顺延**：凡遇数量失配、重复主键歧义、EMF/WMF 矢量图（`\emfblip`/`\wmetafile`）或单图上传异常，一律就地渲染占位提示并返回结构化 `warnings`，同时触发 `onPasteFromOfficeWithImages` 宿主温和提示。

> **WPS macOS 真机行为说明（v0.5.2）**：桌面 WPS macOS 复制含图文档到浏览器时剪贴板仅提供 `text/html`（本地 `ksohtml` 临时路径，不含 `text/rtf`）；流水线会自动识别 WPS HTML、剥离本机 `file://` 路径并就地渲染占位提示、完整保留表格与 `class=15` 列表结构（已纳入 3 份真机脱敏回归样本与 Chromium E2E）。

## 使用

无需额外操作：从 Office 应用复制后在编辑器内 **Ctrl/Cmd+V** 即可。gate 关闭时走浏览器默认粘贴。

## 配置

`OfficePaste` 扩展本身支持逐项关闭 HTML transform（`htmlTransforms`：`lists` / `bookmarks` / `msoStyles` / `msoHtmlClasses` / `lineNumber` / `imagePlaceholder`，默认全开）以及 `excelTablePaste` 开关。

但 registry 注册时已自动透传 `onPasteFromOfficeWithImages`、跟随界面语言的 `imagePlaceholderHtml`，以及宿主实例的 `uploadImage` / `maxImageSizeBytes` / 会话级 `blob:` 回收器（`YanivEditor` 无需额外配置即可自动复用宿主上传管线）。要精细调整 `htmlTransforms` / `rtfLimits` / 大文档阈值等底层参数，可自行 `OfficePaste.configure({ ... })` 接管扩展注册。相关解析、槽位归并与恢复函数均从 `src/extensions/office-paste` 导出，便于单测。

## 边界与容错

粘贴内容完全来自外部，流水线对畸形输入做了收敛（回归见 `officePasteRobustness.test.ts`）：

| 输入                        | 行为                                                                   |
| --------------------------- | ---------------------------------------------------------------------- |
| `mso-list:none`             | Word 用它声明「本段不是列表项」，原样保留，不转成列表                  |
| 解析不出列表 id / 层级      | 原样保留段落，不转换也不删除                                           |
| 层级超出 Word 上限（9 级）  | 钳制到 9，避免超深嵌套在序列化时递归爆栈                               |
| 写死的 `color:black`/`#000` | 抹掉，让文字回到主题色（否则深色模式下是黑底黑字）                     |
| 图片                        | 替换为占位段，文案跟随界面语言（`editor.officePasteImagePlaceholder`） |

## 相关

- [表格](./table.md)
- [Word 导入导出](./word-import-export.md)
