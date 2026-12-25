# 功能对照表

按 preset 汇总编辑器能力与入口位置。`features` 可覆盖 preset 默认值。

## FeatureConfig 能力键

| 能力键          | basic | full | notion | 入口（full 顶栏）    | 入口（notion）    |
| --------------- | :---: | :--: | :----: | -------------------- | ----------------- |
| `image`         |  ✅   |  ✅  |   ✅   | 顶栏图片             | `/` 或 + 号块菜单 |
| `video`         |  ❌   |  ✅  |   ✅   | 顶栏视频             | `/` 或 + 号块菜单 |
| `table`         |  ❌   |  ✅  |   ✅   | 顶栏表格             | `/` 或 + 号块菜单 |
| `math`          |  ❌   |  ✅  |   ✅   | 顶栏公式             | `/`               |
| `ai`            |  ❌   | ❌\* |   ✅   | 顶栏 AI + 浮动菜单†  | 浮动菜单 AI       |
| `formatPainter` |  ❌   |  ✅  |   ❌   | 顶栏格式刷           | —                 |
| `outline`       |  ❌   |  ✅  |   ✅   | 顶栏大纲 / rail 把手 | rail 展开把手‡    |
| `searchReplace` |  ❌   |  ✅  |   ✅   | 顶栏 / Ctrl+F        | Ctrl/Cmd+F‡       |
| `officePaste`   |  ❌   |  ✅  |   ✅   | 粘贴即用             | 粘贴即用          |
| `slashCommand`  |  ❌   |  ❌  |   ✅   | —                    | 行首输入 `/`      |
| `dragHandle`    |  ❌   |  ❌  |   ✅   | —                    | 段落左侧六点      |

\* full 需 `:features="{ ai: true }"` 并传入 `:ai-config`  
† full 默认关闭 AI gate；开启后顶栏「智能」区显示 `AiMenuButton`，浮动菜单亦有 AI 入口。注意浮动菜单只含标题 / 格式 / 颜色 / 链接 / 列表（+ AI），**不含**图片、视频、表格——那三项在 notion 下走 `/` 或拖拽手柄旁的 + 号块菜单  
‡ notion 隐藏顶栏，因此这两项的**顶栏按钮**不存在，但能力本身照常可用：大纲面板由 `showOutlineRail`（= 编辑态 + `outline` gate）渲染 rail，收起时显示展开把手；查找替换面板与 Ctrl/Cmd+F 挂在 `EditorEditChrome` 上，只看 `searchReplace` gate。详见 [大纲目录](./outline.md) 与 [查找替换](./find-replace.md)。

## 非 FeatureConfig 能力（preset 工具栏）

| 功能          | basic | full | notion | 控制方式                              |
| ------------- | :---: | :--: | :----: | ------------------------------------- |
| Word 导入导出 |  ❌   |  ✅  |   ❌   | full preset 顶栏                      |
| 文档模板      |  ❌   |  ✅  |   ❌   | full preset 顶栏                      |
| 图库          |  ❌   |  ✅  |   ❌   | full preset 顶栏（依赖 `image` gate） |
| 固定顶栏      |  ✅   |  ✅  |   ❌   | preset layout                         |
| 固定底栏      |  ✅   |  ✅  |   ❌   | preset layout                         |
| 浮动文本菜单  |  ❌   |  ✅  |   ✅   | preset layout                         |
| 链接气泡      |  ✅   |  ✅  |   ✅   | preset layout                         |

## 核心编辑（始终注册）

以下能力在 Full Editor 各 preset 中**始终可用**（不受 `features` 控制）：

链接、标题 H1–H6、列表（有序/无序/任务）、引用、代码块、文本颜色与高亮、对齐、上下标（full 顶栏）、行高、字符计数等。详见 [核心编辑](./core-editing.md)。

## 布局 chrome

| 布局项      | basic | full | notion |
| ----------- | :---: | :--: | :----: |
| 顶栏 header |  ✅   |  ✅  |   ❌   |
| 底栏 footer |  ✅   |  ✅  |   ❌   |
| 浮动菜单    |  ❌   |  ✅  |   ✅   |
| 快捷键提示  |  ❌   |  ✅  |   ❌   |

## 本地 Demo

运行 `pnpm dev` 后访问 [http://localhost:9527](http://localhost:9527)：

- `/full-editor` — preset / appearance / features 切换
- `/inline-editor` — Inline toolbar 开关与评论能力
- `/inline-compose` — 自定义 toolbar 插槽
- `/multi-instance` — 多实例 locale / appearance 隔离
- `/ecommerce-detail` — 电商商详双栏实时编辑 + 零内核 `<YanivContentView>` 与 `toPortableHtml` 便携导出诊断
- `/forum-comments` — 开发者社区主帖 + 120 条复杂富文本静态评论压测 + 单一按需分包回帖框

## preset 同时决定打包体积

`preset` / `features` 关闭的能力**不会进入你的静态启动闭包**：未启用的能力在 capability registry 中
全部走动态 `import()`，对应的工具栏按钮（含 `ImageUpload`、`TableButton`、`VideoUpload`、`WordButton` 等）也是按需异步分包。

下表全部按**完整静态启动闭包**统计（ESM 入口及其所有顶层静态 `import` 依赖之和，排除外部 peer 依赖）：

| 公开入口 / 资产                                      | 逐文件 gzip 和      | 合并 Brotli | CI 阻断预算（gzip） | 说明                                                                      |
| ---------------------------------------------------- | ------------------- | ----------- | ------------------- | ------------------------------------------------------------------------- |
| `@yanivjs/yaniv-editor` (`index.esm.js`)             | ~72.2 KB（10 文件） | ~56.0 KB    | ≤ 76 KB             | Full 主入口静态启动闭包（共享内核单 chunk ~33.6 KB ≤ 35 KB）              |
| `@yanivjs/yaniv-editor/inline` (`inline.esm.js`)     | ~57.5 KB（6 文件）  | ~45.8 KB    | ≤ 62 KB             | 评论/表单轻量入口静态闭包（入口壳层 ~4.7 KB ≤ 5.5 KB）                    |
| `@yanivjs/yaniv-editor/content` (`content.esm.js`)   | ~93.7 KB（4 文件）  | ~73.4 KB    | ≤ 98 KB             | 零编辑器内核同构展示包（含 `parse5` + `hast-util-sanitize` 抗 mXSS 底座） |
| `@yanivjs/yaniv-editor/ai` (`ai.esm.js`)             | ~65.6 KB（11 文件） | ~50.4 KB    | ≤ 70 KB             | 独立 AI 能力子包静态闭包                                                  |
| `@yanivjs/yaniv-editor/markdown` (`markdown.esm.js`) | ~26.0 KB（7 文件）  | ~20.9 KB    | ≤ 27.5 KB           | 零第三方 Markdown AST 解析/序列化引擎                                     |
| `style.css`                                          | ~18.9 KB            | ~15.7 KB    | ≤ 19 KB             | Full 全量样式包                                                           |
| `inline.css`                                         | ~9.9 KB             | ~8.5 KB     | ≤ 10.5 KB           | 轻量评论样式包（CI 阻断零 Full 专属样式泄漏）                             |
| `content.css`                                        | ~5.3 KB             | ~4.6 KB     | ≤ 8.5 KB            | 静态正文展示样式包                                                        |

image / table / video / math / outline / 查找替换 / 格式刷 / Office 粘贴 / AI / Notion 块 / 拖拽手柄 /
斜杠命令各自是独立 chunk，只有对应 gate 打开时才加载。

因此**用 `basic`、`notion` 或关闭某个 `feature` 就真的只下载需要的代码**——这一点由 CI 的全入口静态闭包与样式隔离断言守着。
