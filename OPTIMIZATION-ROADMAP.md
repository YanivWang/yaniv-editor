# Yaniv Editor 全景架构评估与中长期优化改进方案（v0.5+ Roadmap · 经 Codex 红队评审修订定稿版）

## 文档定位与边界

本文件是 `yaniv-editor`（基于 `main@d2ec7d5` / `v0.3.2` 真实源码与本机依赖源码核验，横向对标 [`../openSourceDemo/README.md`](../openSourceDemo/README.md) 中 9 个开源参考项目，并全量吸纳 Codex CLI 独立红队架构评审识别出的 **11 项全仓架构遗漏 G1–G11、10 项阻断级缺陷 B1–B10 与 11 项分域高/中/低危问题**）的**全景架构体检总账与中长期重构/优化定稿方案**。

与仓库既有工程文档的职责分工：

- [`./ARCHITECTURE.md`](./ARCHITECTURE.md)：现行生效的分层架构规范与 **58 条强约束架构不变量**（唯一现行设计真源）。
- [`./PLAN-v0.4.0.md`](./PLAN-v0.4.0.md)：**第一阶段近期实施方案（`v0.4.0`）**，完成公共构建入口清单（`LIB_ENTRIES`）、无头 UI 去 Antd、同构零内核展示层 `/content`、受控表单 `doc.eq` 同步、Inline 评论扩展与跨版本共用底层安全/会话契约。
- **本文件（`OPTIMIZATION-ROADMAP.md`）**：覆盖全仓源码深度巡检识别出的**全量架构技术债账本**及 **`v0.5+` 四大深水区子系统重构规范**（Shell 双宿主物理拆分与布局几何、AI 去单例与结构化富文本会话、双向 Markdown AST 引擎、Office 剪贴板图片恢复/异步准备单次提交粘贴与高保真 DOCX 导入导出）。

> **核心重构与合规红线**
>
> 1. **保护既有核心护城河**：保留 `Runtime(纯函数) → Session(代次控制) → Capability Registry(按 Gate 动态分包)` 单向骨架、实例级 CSS 变量三态求值闭环（不变量 #26）与“事故即静态护栏 + 正反变异自检”体系。
> 2. **遵守 [`./ARCHITECTURE.md`](./ARCHITECTURE.md) 重构原则**：删除而非包裹，不留半新半旧兼容薄壳或 `@deprecated` 导出；公开导出表面（[`./src/publicApi.test.ts`](./src/publicApi.test.ts)）的任何调整均在对应次版本 `CHANGELOG.md` `BREAKING CHANGES` 显式登记并一次性迁移。
> 3. **开源许可边界**：主项目保持 **MIT**。仅借鉴 MIT 项目（`milkdown`、`umo-editor`、`plate`、`Tiptap-UI-Kit`）与 MPL-2.0 核心层设计思想；严禁触碰或混入 `BlockNote/packages/xl-*`（GPL-3.0）与 `PPTist`（AGPL-3.0）受限实现。

---

## 一、全维度架构现状精准诊断（经源码与依赖实测校准）

### 1.1 事实基线校准

- **测试与护栏实况**：全仓共 **130 个测试文件**（`src/` 下 122 个单测文件 + `e2e/` 下 8 个 Playwright spec 文件 / 34 条真实浏览器用例），历史实测 `Statements 80.43%`、`Branches 69.05%`，含 27 个静态架构护栏（[`./HANDOFF.md`](./HANDOFF.md)）。静态 `eslint-plugin-vuejs-accessibility` 零告警代表模板基础达标，但运行时手工创建的原生 DOM 菜单（如拖拽手柄块菜单）与复杂焦点流转仍需键盘 E2E 与 `axe` 专项补强。
- **既有能力边界准确口径**：
  - [`./src/core/shell/EditorShell.vue`](./src/core/shell/EditorShell.vue)（第 238–242 行）已对 Inline 提前 `return`，Inline 运行时**不会**注册分页 `update` 监听；其真实问题是顶层静态导入了 Full 专属模块并在 setup 中无条件执行了无用初始化。
  - [`./src/features/ai/shared/aiSuggestionManager.ts`](./src/features/ai/shared/aiSuggestionManager.ts) 已实现 `editor.on("destroy")` 清理、旧流按身份 `abort` 与跨实例切换复位；其核心架构局限在于**模块级单例互斥（无法多实例并发）、独立 `createApp` 脱离组件树、持久化 `AiHighlightMark` 污染文档 JSON 与 Undo 历史栈（实测移除 Mark 后执行 `undo` 会使临时 Mark 重新回到文档 JSON），以及 `accept()` 纯文本写回抹平富文本结构**。
  - `@tiptap/starter-kit` 已内置基础 Markdown 快捷输入规则，[`./src/extensions/markdownInput/NotionMarkdownInput.ts`](./src/extensions/markdownInput/NotionMarkdownInput.ts) 补充了任务项/引用/分割线 4 条规则；真正缺失的是**双向 Markdown AST 序列化/反序列化 API 与剪贴板 Markdown 源文本解析路由**。
  - [`./src/components/editor/word/wordExport.ts`](./src/components/editor/word/wordExport.ts) 已支持粗/斜/下划线/删除线/上下标/超链接、标题 H1–H6、段落对齐、三级列表、引用、代码块与基础表格文字；真实缺口是**完全丢失图片（`<img>`），缺失字号/字体/颜色/高亮/单元格底色/列宽/跨行跨列合并/显式 A4 页面配置，且列表多段扁平化、嵌套表格误处理**。

### 1.2 全仓深度巡检补充的 11 项源码级架构与工程技术债（G1–G11）

除四大主改进域外，全仓源码巡检识别出以下 **11 项真实架构隐患**，按归属阶段纳入统一治理总账：

| 编号    |    级别    | 真实源码证据                                                                                                                                    | 隐患本质与爆雷场景                                                                                                                                                                                                                                                                          | 根因级修正与归属阶段                                                                                                                                                                                                               |
| :------ | :--------: | :---------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G1**  |  **High**  | `src/extensions/dragHandle/DragHandleExtension.ts:546-573,662-677,969-978`                                                                      | **块菜单动作闭包持有过期整数位置**：打开块菜单后若发生外部受控插入，原整数偏移处仍可能是同类型 `paragraph`，点击“删除/转换”会误删错其他段落。                                                                                                                                               | 在实例 Plugin State 中维护随每笔 `tr.mapping` 映射与删除检测的目标 bookmark；动作执行前复核节点身份，整文档替换或目标失效时立即关闭菜单（**`v0.5.0-alpha` 治理**）。                                                               |
| **G2**  |  **High**  | `EditorWorkspace.vue:25-37`、`DragHandleExtension.ts:187-201,274-292,871-885`、`resizableImage.ts:258-303`、`CodeBlockLanguageBadge.vue:86-121` | **缩放坐标系混用**：工作区使用祖先 `transform: scale()` 缩放，但拖拽手柄将 `getBoundingClientRect()` 视觉坐标差直接写入缩放树局部 `left/top`（150% 缩放下 100px 偏移会放大为 225px），图片拖拽未按缩放系数逆换算 `clientX/Y` 位移，代码块语言角标缺缩放过渡与异步媒体重定位。               | 统一封装「视口视觉坐标 ↔ 定位容器局部坐标 ↔ 文档布局坐标」比例/矩阵逆变换工具；图片缩放升级为 Pointer Events + `setPointerCapture` + 逆比例换算；覆盖 50%–200% 缩放 E2E（**`v0.5.0-alpha` 治理**）。                               |
| **G3**  |  **High**  | `floatingMenuPosition.ts:35-57`、`DragHandleExtension.ts:688-748,1032-1036`、`drag-handle.css:60-63`                                            | **浮层边界计算与原生 DOM 菜单无障碍不足**：手写定位仅看 `window.innerWidth/Height`，未处理 transformed 祖先、滚动裁剪与移动端 `visualViewport`；DragHandle 原生 DOM 菜单缺完整方向键/子菜单键盘控制，且需防止 `opacity: 0` 隐藏态参与 Tab 顺序。                                            | 与 `v0.4.0` 无头浮层共用统一虚拟锚点翻转/避让定位服务；为原生动态 DOM 菜单补齐完整 WAI-ARIA Menu 键盘状态机与 `axe` 验收（**`v0.4.0` 底座 + `v0.5.0-alpha` 闭环**）。                                                              |
| **G4**  |  **High**  | `BlockPickerMenu.vue:190-255`、`pasteImage.ts:36-57`、`wordImport.ts:67-74`、`WordButton.vue:171-188`                                           | **异步写入缺统一任务所有权**：斜杠菜单选文件前缓存静态整数 `insertPos`、粘贴图片读完后直接读届时 `selection`、Word 导入未校验异步期间用户是否继续编辑且无视命令真实返回布尔值无条件提示成功。                                                                                               | 建立统一的实例异步写入契约（绑定 `editor identity + session generation + doc revision + phase + mapped bookmark + AbortSignal + 真实提交回执`）（**`v0.4.0` 建立契约，全模块复用**）。                                             |
| **G5**  |  **High**  | `fontSize.ts:25-34`、`lineHeight.ts:43-51`、`TableCellWithBackground.ts:16-40`、`EmbedExtension.ts:87-127`                                      | **JSON 样式属性注入与持久化属性校验缺口**：`fontSize` 等直接将节点属性拼入 `style` 字符串（外部 JSON 若传入 `"14px; position:fixed; inset:0"` 可注入多重 CSS 声明覆盖宿主界面）；`embed` 节点的 JSON 属性亦缺与媒体同级的三道入口清洗。                                                     | 将 `v0.4.0` 的 CSS 值文法/数值范围与 URL sink 白名单下沉至编辑器 Schema 属性 `parseHTML`/`renderHTML`、`adaptJsonToSchema` 与 `appendTransaction` 补偿守卫，全通路统一（**前置纳入 `v0.4.0` 安全基线**）。                         |
| **G6**  |  **High**  | `useControlledContent.ts:55-61`、`mediaSrcPolicy.ts:70-92`、`linkHrefPolicy.ts:74-91`、`yanivPlaceholder.ts:23-66`、`searchReplace.ts:34-88`    | **长文档每次事务全树遍历开销**：每次击键触发全文 JSON/HTML 序列化签名、媒体与链接守卫全树 `doc.descendants` 扫描、全树 Placeholder 重建；开启可选正则搜索时同步 `RegExp` 存在灾难性回溯阻塞风险。                                                                                           | 先建立 1/10/50 页性能基线；结合 `v0.4.0` 惰性序列化，将媒体/链接 `appendTransaction` 守卫与 Placeholder 装饰优化为基于 `tr.steps` / `StepMap` 变更区间的增量检查；为可选正则搜索增加复杂度限制或超时保护（**`v0.5+` 性能专项**）。 |
| **G7**  | **Medium** | `applyAppearance.ts:19-50`、`useResolvedColorMode.ts:17-36`                                                                                     | **自定义外观旧变量残留与明暗多源**：切换 `customAppearanceVars` 时仅遍历新对象，删减的旧 CSS 变量会残留在根元素上。                                                                                                                                                                         | 按根元素维护上次写入的 owned keys 差集清理，并统一单一 `resolvedMode`（**已纳入 `PLAN-v0.4.0.md`**）。                                                                                                                             |
| **G8**  |  **High**  | `locales/manager.ts:17-32,84-126`、`useEditorLocale.ts:22-49`、`useEditorSession.ts:84-86`                                                      | **语言包加载失败永久锁死 Session 与自定义词表脱节**：`loadLocale` 仅在成功时删 `loadingLocales`，失败后会永久缓存 rejected Promise，且 `useEditorLocale` 未捕获错误，导致 `useEditorSession` 因 `messages === null` 永久卡在 `idle`；全局 `createI18n` 自定义词表与实例内置读取路径不一致。 | `loadLocale` 在 `catch` 中按 Promise 身份清除失败缓存；`useEditorLocale` 增加错误态与重试并联动 Session 错误展示；统一实例级与 SSR 请求级自定义词表合并契约（**前置纳入 `v0.4.0` 基础设施修复**）。                                |
| **G9**  | **Medium** | `useEditorSession.ts:134-186`、`ARCHITECTURE.md:1368`、`transactionGuard.ts:20`                                                                 | **Session 重建异常漏销毁候选新实例与文档陈旧描述**：`new Editor` 成功后若 `onReady` 或 phase 回调抛错，`catch` 将 `editor.value` 置空但未 `destroy()` 该候选实例导致泄漏；`ARCHITECTURE.md` 仍将字符串守卫键误写为 Symbol。                                                                 | 两阶段重建覆盖全链路并在异常时强制销毁候选新实例；同步修正 `ARCHITECTURE.md` 描述（**已纳入 `PLAN-v0.4.0.md`**）。                                                                                                                 |
| **G10** | **Medium** | `DragHandleExtension.ts:772-783`、`resizableImage.ts:214-224`、`searchReplace.ts:132-135`                                                       | **零星异步句柄归属待收口**：拖拽定位 `requestAnimationFrame` 未存 `cancelAnimationFrame` 句柄、拖拽影像 `setTimeout` 与搜索微任务未做显式取消登记。                                                                                                                                         | 按不变量 #52、#56 统一纳入实例销毁清理清单，增加挂载/卸载循环泄漏测试（**`v0.5.0-alpha` 治理**）。                                                                                                                                 |
| **G11** |  **High**  | `vite.config.ts:60-112,184,241,291-312`                                                                                                         | **多入口构建与 CSS 闭包需统一真源**：`consolidateLibCssPlugin` 同时沿静态与动态导入收集 CSS，新增 `/content`、`/markdown` 等入口须防止样式与动态 chunk 串味。                                                                                                                               | 复用 `PLAN-v0.4.0.md` 建立的 `LIB_ENTRIES` 统一清单与真实 `.tgz` 产物图断言（**`v0.4.0` 建立，`v0.5` 扩展复用**）。                                                                                                                |

---

## 二、四大深水区重构方案（已闭环 Codex 全部 10 项 Blocker 与分域缺陷）

### 改进域一：Full / Inline 壳层物理拆分与布局几何升级（闭环 B1, H1, H2, M1）

#### 1.1 双宿主拆分承重契约（闭环 B1 & H1）

拆分 [`./src/core/shell/EditorShell.vue`](./src/core/shell/EditorShell.vue) 为共享无 UI 内核 `useEditorKernel.ts` + 独立 `FullEditorShell.vue` / `InlineEditorShell.vue` 时，必须 **100% 原样保持既有不变量 #1–4、#11、#13、#24、#43–45 的 DOM 与生命周期时序**：

```text
稳定宿主根节点 (.yaniv-editor + .document-layout | .yaniv-inline-editor + .appearance-* + [data-phase] + [data-color-mode])
├── 1. Overlay Portal (.yaniv-editor__overlay-portal)  ← 必须先于 Chrome 挂载（供子组件 setup 期读取）
├── 2. Chrome 容器 (.yaniv-editor__chrome, v-show="sessionStatus !== 'loading'")  ← 严禁改为 v-if
│   ├── 编辑工具层 (v-if="chrome.showEditChrome && editor")  ← editor 非空参与守卫（防不变量 #45 insertBefore 异常）
│   ├── 正文工作区 (Full: EditorWorkspace :key="sessionKey" / Inline: EditorContent)
│   └── 状态底栏 (仅 FullEditorShell 按 chrome.showFooter 挂载)
├── 3. Loading Skeleton (v-if="sessionStatus === 'loading'")
└── 4. Error & Retry 面板 (v-if="sessionStatus === 'error'")
```

- **Provide 作用域铁律**：`useEditorKernel` 在根 `setup` 同步完成 `provideEditorRoot`、`provideOverlayPortal`、`provideEditorLocale`、`useEditorAppearance`、`provideYanivEditor` 与 `--ye-z-base` 写入（同步更新 [`./src/styles/designTokenWriteScope.test.ts`](./src/styles/designTokenWriteScope.test.ts) 的文件路径白名单）；`FullEditorShell` 在稳定根节点同步调用 `provideOutlinePanel`、`provideFindReplacePanel`、`provideBlockMenuHost`（绝不下沉到随 `preview` 卸载的子树）。
- **与 `v0.4.0` 能力上下文对齐（H1）**：`BuildExtensionsCtx` 拆分为**公共基础服务**（含 `locale`、`gates`、`isEditable`、`upload`、`mentionItems`，供 Full 与 `v0.4` 升级后的 Inline 图片/提及共同消费）与 **Full 专属扩展服务**（`galleryImages`、`officePaste`、`outline`、`aiConfig`、`blockMenuHost`，在 Inline 模式下类型可选且无需外部拼装方手填假桩），底层统一经由 `v0.4` 的单一 capability resolver 推导。
- **专项独立提交与回归**：Shell 拆分与分页测量改造分两次独立变更提交验收，全量跑通 `YanivEditor.test.ts`、`overlayPortal.test.ts`、`useEditorSession.test.ts`、`e2e/session-rebuild.spec.ts` 与 `e2e/overlay-z-index.spec.ts`。

#### 1.2 `ResizeObserver` 页码估算的精确几何模型（闭环 H2 & M1）

- **修正初版简化假设**：实测各外观上下 `padding` 差异显著（`default` 128px → 单页有效高 995px；`word` 192px → 931px；`notion` 132px / 窄屏 96px → 991px / 1027px），且存在滚动溢出、小数像素与 `loading` 期 `v-show` 隐藏（`display: none` 测得高度为 0）等边界，不能简单用 `contentRect.height` 并永久缓存初始 padding。
- **精确实现方案（保持既有 `scrollHeight` A4 估算口径一致）**：
  1. **触发源解耦**：移除每次击键的 `editor.on("update")` 同步监听，改为在 `post-flush` 阶段对 `.ProseMirror` 元素建立实例级 `ResizeObserver`（自动覆盖文字增删换行、异步图片/视频/公式加载撑高、窗口窄屏断点引起的外观 padding 变化），并监听 `appearance` / `customAppearanceVars` 变更。
  2. **rAF 合并帧与安全边界计算**：回调归并至单帧 `requestAnimationFrame`（校验所属实例 `generation` 仍有效，换实例/卸载时一并 `disconnect()` 与 `cancelAnimationFrame`）：
     - 若元素当前不可见（`proseMirrorEl.offsetParent === null` 或 `clientHeight === 0`，如 Session `loading` `v-show` 隐藏态），**跳过更新以保留上次有效页数**；
     - 读取当前 `scrollHeight` 与上下 `padding`（祖先 `transform: scale()` 不改变 `scrollHeight` 与 computed `padding` 布局值，因此 50%–200% 缩放下页数保持恒定；额外补充祖先 CSS `zoom` 兼容性实测）；
     - 守卫分母 `pageContentHeight = Math.max(1, A4_HEIGHT_PX - paddingY)` 防 `0`/负数/`NaN`/`Infinity`，仅当计算出的新页数与 `totalPages.value` 不同时才写入响应式状态。
  3. **实测性能验收（M1）**：以 10 页 / 50 页真实浏览器 Performance 录制对比改造前后的连续打字输入延迟与 Layout 读取次数，不在无实测数据前做绝对化“零回流”宣称。

---

### 改进域二：AI 子系统架构重构（闭环 B2, B3, B4, H3, H4, H5）

#### 2.1 三层职责分离与生命周期铁律（闭环 B2 — 遵守不变量 #38）

> **关键避坑（不变量 #38）**：ProseMirror 插件集合变化（例如 Tiptap 动态挂载/卸载 `BubbleMenu`）会销毁并重建所有 Plugin View！**严禁在 ProseMirror Plugin `view.destroy()` 中中止在途 AI 网络请求**，否则开关气泡菜单就会误杀正在生成的 AI 流。

将 AI 子系统拆分为职责正交的三层：

1. **实例级会话控制器 `AiSessionController`（每 `Editor` 实例一份，经 `WeakMap<Editor, AiSessionController>` 或实例 context 持有）**：
   - 独家管理 `AbortController`、请求身份 `requestId`、会话 `sessionId` 与流式网络适配器；**仅在编辑器真正销毁（扩展 `onDestroy` / `editor.on("destroy")`）、切换到 `mode="preview"`（遵守不变量 #9 `onPhaseChange`）或用户主动取消/发起同实例新会话时才调用 `abort()`**；每个流式回调严格校验 `(editor, generation, sessionId, requestId)` 四元组。
2. **不可变插件状态 `aiSessionPluginKey`（ProseMirror Plugin State）**：
   - 维护纯数据状态机与 `DecorationSet`（**不往文档 AST 写任何临时 Schema Mark**，彻底杜绝流式过程触发宿主 `update` 脏数据入库，以及删除 Mark 后按 `Ctrl+Z` 导致临时 Mark 从 History 复活的缺陷）。
3. **声明式浮层宿主 `<YanivAiHost>`（与 `v0.4.0` H5 一步到位对齐，避免二次返工）**：
   - 在 `PLAN-v0.4.0.md` 阶段 1 将 AI Popover 迁移至 `reka-ui` 时，直接冻结统一的声明式 Host 接口契约，在 `v0.5` 中挂载于 `FullEditorShell` 的 AI Chrome 子树内（脱离 Shell 自行使用底层 `Editor` 的高级接入方显式挂载 `<YanivAiHost :editor="editor" />`），彻底退役独立 `createApp`。

#### 2.2 完整保留三模式契约、取消重开与旧落库数据迁移（闭环 B3）

```mermaid
flowchart LR
  Idle["idle"] --> Prompting["prompting (custom 输入提示词)"]
  Idle --> Streaming["streaming (replace / continue 生成中)"]
  Prompting --> Streaming
  Streaming --> Ready["ready (建议就绪)"]
  Streaming -->|cancel 暂停并保留已生成片段| Stashed["stashed (浮层隐藏，保留高亮/锚点装饰)"]
  Ready -->|点击外侧 / 暂时收起| Stashed
  Stashed -->|点击高亮装饰或快捷键重开| Ready
  Ready -->|accept 校验指纹与 Schema 后单笔提交| Idle
  Ready -->|reject| Idle
  Streaming -->|目标区间被用户篡改| Conflict["conflict (提示重选或放弃)"]
```

- **三模式精确表达**：
  - `replace`：用 `Decoration.inline`（单块内）或块级范围装饰（跨段落/表格/列表）高亮原选区，Plugin State 持有 `originalSlice` 与候选结构化内容。
  - `continue`：以 `Decoration.widget` 在锚点处渲染内联/块级幽灵续写预览，**彻底废除旧实现“提前向文档正文插入真实空格占位”的做法**。
  - `custom`：完整保留“选区装饰 → 输入自定义指令阶段 → 流式结果阶段 → 重新生成/调整”双阶段体验。
- **取消后重新唤起**：Plugin State 在 `stashed` 态继续持有建议元数据，`Decoration` 仅渲染 `data-ai-session-id` 视觉标记与无障碍可聚焦触发点；用户点击该装饰范围或按快捷键即可直接从实例 Plugin State 恢复浮层，无需依赖持久化 Mark 属性。
- **历史落库脏数据兼容迁移**：在 `ContentAdapter`（HTML 解析规则与 `adaptJsonToSchema`）及静态展示层 `/content`、Markdown/DOCX 导出器中，增加对历史遗留 `span.ai-highlight` 与 `aiHighlight` Mark 的**静默无损剥离（unwrap 保留内部正文文本、丢弃临时建议属性）**，确保旧版本已入库文档平滑净化。

#### 2.3 目标冲突指纹校验、预览态守卫与防外带安全沙箱（闭环 B4, H3, H4, H5）

- **防等长篡改误覆盖（B4）**：`DecorationSet.map` 只能映射位置，若用户删掉目标词再敲入等长新词，映射后坐标依然非空。因此插件在 `apply(tr)` 中同时结合 **`StepMap` 区间触碰检测 + `targetDoc.slice(from, to).eq(originalSlice)` 内容指纹校验**：
  - 目标范围**外部**的合法输入：仅平滑映射锚点坐标；
  - 目标范围**内部**发生任何文档修改：立即将当前建议置为 `conflict` 失效态，禁止盲目覆盖用户新输入。
- **结构化接受与严格单步撤销（B4）**：点击「接受」时，先校验 `isEditable`（`preview` 态硬拦截，闭环 H3）、校验目标 `Slice` 在当前父节点 `contentMatch`（含列表、表格单元格、Callout 等容器约束）下的合法 fitting；随后调用 `closeHistory` 隔离接受前的用户打字历史，派发**唯一一笔正文替换/插入事务**并再次封口历史边界，确保一次 `Undo` / `Redo` 精确对应整次 AI 采纳，绝不连带撤回用户前后的正常输入。
- **跨块预览与零自动外链安全策略（H4）**：浮层预览区直接复用 `v0.4.0` 的同构安全静态渲染内核展示跨段落/列表/代码块/表格建议（流式期间节流渲染文本，流结束或分段就绪时解析结构）；AI 输出解析启用**最严防外带 Profile**——一律剥离 `<img>`、`<video>`、`<iframe>`、`Embed`、SVG 及任何 CSS `url(...)`（包括外域、同源与相对路径的自动资源加载），超链接仅保留经 `normalizeSafeUrl` 校验的可视文本链接且不预加载预览封面，并用真实浏览器 `page.on("request")` 零意外网络请求测试验收。
- **公开 API 迁移清单（H5）**：在移除 `aiSuggestionManager` 与 `AiHighlightMark` 时，一并明确 `AiSuggestionData`、`AiSuggestionState`、`runAiSuggestionStream`、`runAiContinueWritingStream`、`CustomAiPopover`、`AiSuggestionPopover` 的替代导出契约与独立接入指南，登记入 `publicApi.test.ts` 与 `CHANGELOG.md`；多步 Document Tool Agent（需独立设计步骤预览与多事务会话级回滚）明确拆分至 `v0.6+` 独立里程碑，不在 `v0.5` 仓促混入。

---

### 改进域三：双向 Markdown AST 引擎（闭环 B5, B6, H6, H7）

#### 3.1 前置技术选型评估（闭环 H6）

在正式编码前增设选型验证步骤：对比本仓已安装的 **`@tiptap/core` 3.30+ 原生扩展 Markdown 协议**（`@tiptap/core` 内置的 `markdown` token/parse/render 扩展钩子及官方 `@tiptap/extension-table`、`@tiptap/extension-image` 已带有的转换定义）与 **独立 Remark/MDAST 双向编译器（参考 `milkdown/packages/transformer`）**，从“自定义节点可控性、禁止原始 HTML 透传安全性、结构化损失 `warnings` 能力、ESM/CJS 双产物构建兼容性、最低 `@tiptap/*` peer 版本要求及包体积”六个维度实测比选后锁定单一实现路径。

#### 3.2 全量 Schema 双向语义转换合同（闭环 B5）

针对本仓全部内置节点与 Mark 制定显式转换分类（**① 语义无损往返** / **② 显式有损降级 + `warnings`** / **③ 非法拒绝保原文档**），消除一切隐式猜测：

| 节点 / Mark                                               | 写出（Doc → Markdown）规范与损失诊断                                                                                                                     | 读入（Markdown → Doc）规范与安全约束                                                                                                                                                                                |
| :-------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **基础排版 & 代码块**                                     | 段落、H1–H6、粗/斜/删除线/行内代码、有序/无序列表、分割线、带语言围栏代码块（**无损子集，断言 `doc.eq`**）。                                             | 严格按当前实例启用 Schema 构建节点；未开启对应扩展时降级为普通段落/文本。                                                                                                                                           |
| **`MathExtension`（关键陷阱）**                           | `attrs.block === true` 写出 `$$...$$`，`false` 写出 `$...$`。                                                                                            | **本仓 `MathExtension` 为 `inline: true` 节点**！遇到顶层块级 `$$...$$` 时，**必须包装进 `paragraph` 并生成 `math({ latex, block: true })`**，严禁直接作为 `doc` 顶层块节点插入；`math` gate 关闭时降级为代码文本。 |
| **`ResizableImage`**                                      | 输出标准 `![alt](src)`；若含自定义 `width`/`height`/`align`，按选定方言模式（标准 GFM 模式记录尺寸/对齐剥离 `warning`，绝不默认吐原始 `<img>` HTML）。   | 句中图片保持 inline 位置，独立图片行包入 `paragraph`；`src` 强制过静态安全媒体白名单（拒 `blob:` / `data:image/svg+xml`）。                                                                                         |
| **`TaskList` / `TaskItem`**                               | 映射 `- [x]` / `- [ ]`；多段子内容保持缩进从属，混合列表拆分并记录诊断。                                                                                 | GFM task list 映射为 `taskList > taskItem({ checked: Boolean(item.checked) })`；`list` 关闭时退化为普通段落。                                                                                                       |
| **`Table` / `TableCellWithBackground`**                   | 单段无合并表格输出标准 GFM 表格；含 `colspan`/`rowspan`、多段复杂块、`colwidth` 或单元格底色时展平为可读 GFM 表格并在 `warnings` 逐项报告结构/样式损失。 | GFM 表格转为 `table > tableRow > tableHeader/tableCell`，对齐列映射至 `textAlign`；`table` gate 关闭时按行展开为分隔文本段。                                                                                        |
| **`Callout` / `ToggleBlock` / `ColumnLayout`**            | `Callout` 支持标准方言 `> [!NOTE]`（自定义颜色/emoji 记入 `warnings`）；`ToggleBlock` 与 `ColumnLayout` 按阅读顺序展开正文并报告折叠/分栏布局损失。      | 开启 `notionBlocks` 时 `> [!NOTE\|TIP\|IMPORTANT\|WARNING\|CAUTION]` 还原为对应颜色 `Callout`，否则还原为普通 `blockquote`。                                                                                        |
| **`Mention` / `Video` / `Embed`**                         | `Mention` 输出纯文本 `@label`（报告 ID/类型元数据不可逆损失）；`Video` 与 `Embed` 输出安全外链 `[title \| url](url)` 并报告媒体卡片降级。                | **严禁从普通文本 `@xxx` 反向臆造 `Mention` 节点与伪造用户 ID**（除非宿主显式注入受权 `mentionResolver`）；普通外链保持为标准 `link` Mark。                                                                          |
| **富视觉 Marks（字号/颜色/行高/多色高亮/下划线/上下标）** | 标准 GFM 下剥离纯视觉样式、保留核心文本，并在 `warnings` 中汇总属性路径与损失原因。                                                                      | 强制 **`allowDangerousHtml: false`**，Markdown 中夹带的 `<span style=...>`、`<script>`、`<iframe>` 一律作为转义纯文本处理，绝不解析为 HTML DOM。                                                                    |

#### 3.3 剪贴板多源优先级路由与 `/markdown` 出口契约（闭环 B6 & H7）

- **修正初版“仅无 `text/html` 触发”的错误假设（B6）**：VS Code 开启语法高亮复制 Markdown 源码、或在网页代码块/AI 页面框选时，剪贴板**往往同时携带包装用的 `text/html`（如 `<div><span># title</span></div>`）与 `text/plain`**；而复制已渲染好的网页富文本（真实 `<table>`/`<h1>`/`<ul>`）则必须优先保留原生 HTML 粘贴。因此建立明确的**剪贴板分发优先级与显式通道**：
  1. **最高优先级（专用通道）**：编辑器内部 ProseMirror Slice（`data-pm-slice`）、文件/图片粘贴、Office（Word/WPS/Excel）HTML 保持原有专用处理链；光标位于 `codeBlock` / 行内 `code` 或用户按 `Cmd/Ctrl+Shift+V` 纯文本粘贴时，100% 保持纯文本不转换。
  2. **第一公民：显式「粘贴为 Markdown」命令与菜单/快捷键入口**：无论剪贴板是否附带 `text/html`，直接读取 `text/plain` 走 `parseMarkdownToSlice` 插入，给开发者与重度用户 100% 确定可控的入口。
  3. **保守可关闭的自动识别策略**：仅在① 纯 `text/plain` 或 ② `text/html` 经检测仅为编辑器/终端代码高亮纯文本包装壳（不含真实语义块标签 `<h1>`–`<h6>`、`<table>`、`<ul>`、`<ol>`、`<blockquote>`、`<img>`）且 `text/plain` 命中高置信度多行 Markdown 语法特征时触发（默认可通过配置关闭，转换后支持一次 `Undo` 或浮动提示回退为原始纯文本）；实施前采集 VS Code、ChatGPT、Claude、DeepSeek、DeerFlow、GitHub「复制按钮 vs 鼠标框选」真实剪贴板 MIME 样本库作为回归 fixture。
- **构建与 API 边界（H7）**：`@yanivjs/yaniv-editor/markdown` 接入 `PLAN-v0.4.0.md` 的 `LIB_ENTRIES` 体系（Node ESM/CJS 双格式、无浏览器 DOM 同构运行、严格 TS 声明校验、干净 `.tgz` 验收），区分纯数据转换函数（`parseMarkdownToDoc` / `serializeDocToMarkdown`）、可撤销用户编辑命令（`insertMarkdown`）与外部受控全文同步（复用 `v0.4` `ContentAdapter` `doc.eq` 与历史策略），同时提供供 AI 模块复用的严格无媒体 Profile。

---

### 改进域四：Office 剪贴板恢复、异步准备单次提交粘贴与高保真 DOCX（闭环 B7–B10, H8, H9, M2, L1）

> **分期解耦原则**：① **DOCX 导入托管上传与 JSON→DOCX 高保真导出**不依赖桌面 Word 剪贴板样本，优先独立实施；② **Word RTF 图片恢复**与 [`./src/extensions/office-paste/transform/lineNumber.ts`](./src/extensions/office-paste/transform/lineNumber.ts) 的 `MsoLineNumber` 悬案一样，**以采集到真实桌面版 Word / WPS（macOS & Windows）配对 `text/html` + `text/rtf` 剪贴板 fixture 为硬性前置条件**。

#### 4.1 Word 剪贴板逻辑图片身份归并与保守恢复（闭环 B7）

- **推翻简单下标 1:1 匹配**：桌面 Word HTML 对同一张逻辑图片常输出互斥条件注释双写（`<!--[if gte vml 1]><v:shape><v:imagedata src=".../image001.png"/></v:shape><![endif]--><![if !vml]><img src="file:///.../image001.png"><![endif]>`），直接数标签会把 1 张图算成 2 个槽位；同时 RTF 内可能混有主图与 fallback、`nonshppict`、列表符号 `listpicture`、页眉页脚或未嵌入二进制的外链对象。
- **v0.5.1 已落地（基于 5 份真机脱敏桌面 Word `HTML + RTF` 配对 fixture 解锁）**：
  - 仓内已采集并脱敏入仓 5 份真实桌面版 Microsoft Word（macOS）`HTML + RTF` 配对样本（`src/extensions/office-paste/__fixtures__/`：多图 PNG+JPEG 混排、同图重复、页眉图+表格三写隐藏影子 `<img class=shape width=0 height=0 style='display:none'>`、PNG+真实 WMF 矢量图 `.wmz`/`\wmetafile8`、以及 `{\*\listtable{\*\listpicture...}}`+`fIsBullet=1`+`mso-list:Ignore` 图片项目符号），全套确定性关联流水线已落地并通过单测、Chromium E2E 与 18 项独立红队审计清零：
  1. 在原生 `handleDOMEvents.paste` 同步快照 `text/html`、`text/plain`、`text/rtf`（及 `application/rtf`）与 `files/items`，与 4.2 节后台时间片单事务原子提交无缝整合；
  2. 在破坏性 HTML 清洗**之前**，通过纯 `O(N)` 引号感知线性扫描器（[`./src/extensions/office-paste/officeImageSlots.ts`](./src/extensions/office-paste/officeImageSlots.ts)）跳过 `<style>`/`<script>`/注释、剥离列表项目符号区装饰 `<img>`、将互斥 VML / `!vml` 与表格隐藏影子归并为单一逻辑槽位（提取 `o:spid` 数字主键、`v:shape` ID、`o:gfxdata`、文件名与宽高，并对含 `&amp;` 的安全 `http(s):` 外链图解码保留）；
  3. 通过受限纯 TS 迭代栈 RTF 解析器（[`./src/extensions/office-paste/rtfImageParser.ts`](./src/extensions/office-paste/rtfImageParser.ts)）执行总字节/深度/括号平衡/`\binN` 越界熔断/单图与累计像素上限，按 RTF 规范排除未知 `{\*\...}`（如 `mmathPict`/`background`）、页眉页脚/脚注/`listpicture`/`nonshppict`/`shprslt`/`fIsBullet=1`/`fillBlip` 与 `{\upr}` 旧分支，支持 `shppict`、裸 `\pict` 及浮动 `\shpinst` `pib` 继承 `\shplid`，并对 PNG/JPEG 执行真实字节魔数与像素头 Fail-Closed 校验；
  4. **保守恢复铁律（[`./src/extensions/office-paste/officeImageRecovery.ts`](./src/extensions/office-paste/officeImageRecovery.ts)）**：仅在全局无重复的 `o:spid === \shplid` 精确命中或严格无歧义等长匿名拓扑条件下才经实例统一上传管线（支持同图内容哈希去重、并发上限 3、单图/总字节上限、取消与切预览实时 `AbortSignal` 竞速回收 `blob:`、单图降级与随机 `nonce` 防伪造物化）替换为安全 URL；凡数量失配、重复主键歧义、EMF/WMF 矢量图或上传异常均就地渲染明确占位并返回结构化 `warnings`，严禁猜测顺延导致图文错配。

#### 4.2 超长粘贴：原生 DOM 事件前置拦截 +「异步分片准备、单次原子提交」（闭环 B8, B9, M2）

- **修正拦截时机（闭环 B8）**：`prosemirror-view` 在调用插件 `handlePaste` **之前**已经同步跑完了 `parseFromClipboard` 与 `transformPastedHTML`！因此必须在更早的 **`handleDOMEvents.paste` 原生事件入口** 对剪贴板 HTML 长度/特征做 O(1) 轻量判定：未超阈值走原有同步路径；超过大文档阈值时立即同步快照剪贴板数据并调用 `event.preventDefault()`，把首次粘贴事件的同步主线程耗时压到几毫秒以内。
- **修正多事务撤销断裂缺陷（闭环 B9 — 经 `prosemirror-history` 实测验证）**：`prosemirror-history` 默认 `newGroupDelay` 为 500ms，`closeHistory` 只能切断历史分组、**无法合并已经跨过 500ms 形成的多笔独立历史事件**（实测间隔 601ms 的两笔插入调用 `closeHistory` 后 `undoDepth` 仍为 2，一次 `Ctrl+Z` 只能撤一半；且多笔中间态事务会提前向宿主发出残缺文档 `update`、触发 `fixTables` 破坏跨行合并表格及嵌套列表结构）。
- **根因架构——「后台分片构建完整合法 Slice，前台单笔事务原子提交」**：
  1. 在 `handleDOMEvents.paste` 拦截后，于实例 overlay 显示可取消进度条，记录发起时刻的 `(editor, generation, docRevision, selectionBookmark)`；
  2. 将最耗时的 **Office HTML 清洗、RTF 图片解码上传、分批 DOM → ProseMirror 节点树构建** 拆成带预算的时间片（批间让出主线程保持页面响应），在内存中组装出**单一、完整、表格与列表结构闭合的 `Slice`**；
  3. 提交前校验实例未销毁、仍处于 `mode="edit"`、未超 `maxLength` 拒绝策略且目标锚点未冲突；若中途用户点击取消、切预览或销毁实例，直接丢弃内存中的半成品 `Slice`——**文档正文零脏数据写入、宿主零半截 `update` 通知**；
  4. 校验通过后，先调用 `closeHistory` 隔离粘贴前的打字记录，再以**唯一一笔事务**将完整 `Slice` 插入目标选区（兼容表格 `CellSelection` 与嵌套容器 fitting）并再次 `closeHistory` 封口，**100% 保证一次 `Undo` / `Redo` 原子撤回/重做整篇大文档**。

#### 4.3 受限安全的 DOCX 导入与 OOXML 高保真 JSON 直出导出（闭环 B10, H8, H9）

1. **DOCX 导入防护与覆盖确认（H8）**：
   - `wordImport.ts` 改为动态加载 `mammoth` 并校验导出符号；在解压解析前校验 ZIP 条目数、解压后总字节上限、单图与累计像素/内存上限（防 ZIP 炸弹与巨图 OOM）；
   - 通过 `mammoth.images.imgElement` 接入实例统一上传管线（受控并发 + 失败降级 warning），产出 HTML 统一过 `v0.4` 同构安全清洗；
   - 记录点击导入时的文档 `revision`：若异步转换/上传期间用户又编辑了正文，提交前弹出确认框防止静默覆盖新输入；明确导入作为**用户可撤销的整文档编辑操作**写入（校验命令真实返回结果后才弹成功反馈，不混用 `ContentAdapter` 的 `resetHistory` 外部同步通道）。
2. **Schema `JSONContent` 直出 DOCX 与跨格式媒体管线（B10 & H9）**：
   - 确立 `exportDocJsonToWord(doc: JSONContent, options?)` 为唯一导出核心（旧 `exportToWord(html)` 改为经惰性同构解析转 `JSONContent` 后委派给同一核心，并标记迁移路线，不维护两套导出逻辑），同时返回 `{ blob | buffer, warnings }`。
   - **完整 OOXML 映射**：显式配置 A4 Section 纸型与页边距、精确单位换算（仅对合法 `px` 值按 96 DPI 执行 `twip = px × 15`、`halfPoint = px × 1.5`，拒绝非法单位盲算）、完整组合 Marks（`textStyle` 字号/字体/颜色、`highlight`、粗斜下划删除线、上下标、安全超链接）、表格网格（`columnWidths`、`columnSpan`/`rowSpan`、单元格 Shading 底色与对齐、嵌套块安全降级）、有序列表起始编号/多段缩进、任务项 `☑/☐`、Callout 边框底色块与 Math LaTeX 文本保真。
   - **严格对齐 `docx@9.7.1` `ImageRun` 类型合同与图片转码安全（B10）**：
     - `docx@9.7.1` 的 `RegularImageOptions.type` 仅接受 `"jpg" | "png" | "gif" | "bmp"`，`SvgMediaOptions` 强制要求携带 `fallback: RegularImageOptions`。
     - 建立可插拔媒体 Resolver（浏览器端默认受控 `fetch`，服务端必须由宿主显式传入受权 Resolver 并禁内网 SSRF 与跨协议重定向），统一校验字节魔数（拒绝扩展名伪装）、单图/累计内存与像素上限及 `AbortSignal` 超时（相同 URL 请求自动合并去重）：
       - **PNG / JPEG / GIF / BMP**：魔数校验通过后按版心等比缩放直出 `ImageRun`；
       - **WebP / AVIF 等现代格式**：在浏览器端通过安全的 `createImageBitmap` / `OffscreenCanvas` 转码为 PNG 字节流再构造 `ImageRun`（无转码能力的纯 Node 环境若宿主未注入转码器则优雅降级为带链接文本占位并记入 `warnings`）；
       - **SVG**：经严格剥离脚本/外链清洗后栅格化生成真实 PNG 作为必填 `fallback`（失败则降级文本占位 + `warning`）；
       - **CORS / 鉴权 / 网络超时失败**：单图降级为可读占位并汇入 `warnings`，绝不中断整份文档导出。
     - 验收同时包含 **OOXML ZIP 解包结构断言**（`[Content_Types].xml`、`word/document.xml`、`word/_rels`、媒体真实字节格式）与真实桌面版 Microsoft Word / WPS 打开核验。

---

## 三、跨版本协同演进顺序与防返工路线图

为消除与 [`./PLAN-v0.4.0.md`](./PLAN-v0.4.0.md) 的重复建设或二次迁移，按以下依赖拓扑推进：

```mermaid
flowchart TD
  V04Base["v0.4.0 基础契约: LIB_ENTRIES 构建清单 + 依赖分层 + CSS/URL 属性全通路安全守卫(含G5) + loadLocale失败恢复(G8) + 统一异步任务/上传契约(G4)"]
  V04Main["v0.4.0 核心交付: reka-ui 无头底座(含声明式 AI Host 接口预留 H5) + /content 同构展示 + doc.eq 受控同步 + Inline 评论闭环"]

  V05Alpha1["v0.5.0-alpha.1: Full/Inline Shell 物理拆分 (独立提交验收)"]
  V05Alpha2["v0.5.0-alpha.2: ResizeObserver 帧合并页码估算 + 缩放逆变换坐标系修复(G2) + DragHandle 映射目标与键盘无障碍(G1/G3/G10)"]

  V05Beta["v0.5.0-beta: @yanivjs/yaniv-editor/markdown (Tiptap协议 vs MDAST选型 → 全Schema双向矩阵 → 多源剪贴板路由与显式粘贴命令)"]
  V05AI["v0.5.0-rc.1: AI 去单例重构 (实例 Controller + Plugin State + DecorationSet 三模式/取消重开/指纹防冲突 + 防外带零媒体沙箱)"]
  V05Docx["v0.5.0-rc.2: DOCX 导入托管上传/限额确认 + JSON→DOCX 高保真导出(含 WebP转码 / SVG fallback / OOXML 解包验证)"]
  V05Paste["v0.5.0 (样本就绪后解锁): 采集真实 Word/WPS HTML+RTF 配对样本 → VML归并 RTF图片保守恢复 + 原生paste拦截异步准备单次提交"]
  V06["v0.6+ 独立里程碑: 长文档 StepMap 增量守卫性能优化(G6) + 多步可回滚 Document Tool Agent"]

  V04Base --> V04Main
  V04Main --> V05Alpha1 --> V05Alpha2
  V04Main --> V05Beta --> V05AI --> V06
  V04Main --> V05Docx
  V04Main --> V05Paste
```

---

## 四、分阶段定稿验收门槛（Checklist）

### 1. 全景公共基线与架构债清零

- [x] 完成 `G5`（编辑器内 `fontSize`/`lineHeight`/表格/Embed 的 JSON 与事务属性文法守卫）、`G8`（`loadLocale` 失败缓存清除与 Session 错误联动）、`G9`（重建异常销毁候选实例及 `ARCHITECTURE.md` 计数/字符串守卫键修正），作为 `v0.4.0` 公共地基交付。
- [x] 完成 `G1`（DragHandle 块菜单目标 `tr.mapping` 与身份复核）、`G2`（50%–200% `transform: scale()` 逆比例坐标换算与 Pointer Events 图片缩放）、`G3`（原生动态菜单键盘漫游与 `axe` 校验）、`G10`（RAF/定时器句柄显式释放）。
- [x] 建立 1 / 10 / 50 页真实文档浏览器性能基线并完成 `G6` 长文档性能优化（`v0.5.2` 已落地：`StepMap` 增量安全守卫使 50 页 41 键 `appendTransaction` 耗时由 `49.20ms` 降至 `7.30ms`（-85.2%）、顶层块增量 `YanivPlaceholder` 装饰由 `12.00ms` 降至 `0.10ms`（-99.2%）、打字延迟 P95 由 `10.10ms` 降至 `7.00ms`（-30.7%）、非监听 `getJSON()` 降为 `0` 次；静态 ReDoS 校验将 `(a+)+$` 1,023.2ms 主线程冻结压至 `0.3ms`）。

### 2. 四大深水区专项验收

- [x] **改进域一**：Full/Inline 拆分后根 DOM、Portal 挂载顺序、`loading` `v-show`、根级 provide 与 `designTokenWriteScope.test.ts` 全部绿灯；干净 `.tgz` 产物图断言 `/inline` 静态启动闭包零引用 Full 专属模块；`ResizeObserver` 覆盖 4 套外观 padding 切换、`display: none` 保护、缩放与异步大图撑高重算。
- [x] **改进域二**：开关 BubbleMenu 触发 Plugin View 重建时**不断开**在途 AI 流（验证不变量 #38）；同页双实例并发流式互不干扰；完整保留 `replace`/`continue`（零提前插空格）/`custom` 及 `cancel` 后点击或键盘重新唤起；旧 `aiHighlight` JSON/HTML 自动净化且 `Undo` 不复活临时标记；等长篡改触发 `conflict` 保护；`preview` 态硬拦截写入；真实浏览器网络监听断言 AI 输出 **0 自动媒体/外链请求**。
- [x] **改进域三**：产出 Tiptap 内置协议 vs MDAST 对比选型记录；`MathExtension` 顶层 `$$...$$` 正确包入段落 inline 节点；`Mention` 不从普通 `@文本` 伪造身份；无损子集通过 `doc.eq` 往返，有损子集逐项校验 `warnings`；采集 VS Code / ChatGPT / Claude / DeepSeek / DeerFlow / GitHub 真实复制 MIME 样本验证剪贴板路由与显式「粘贴为 Markdown」命令；通过 `.tgz` ESM/CJS/SSR 消费测试。
- [x] **改进域四（v0.5.0 核心闭环 + v0.5.1 桌面 Word `HTML+RTF` 保守图片恢复全量闭环）**：DOCX 导入具备纯 TS ZIP/像素/内存限额预扫描、受控并发托管上传、同构清洗与编辑冲突二次确认；`exportDocJsonToWord` 直出覆盖 A4 与 `px→twip/half-point` 精确换算、全组合 Marks/跨行列底色表格/自定义 `start` 列表、字节魔数校验、WebP→PNG 转码、SVG 清洗+PNG fallback 与 CORS/故障单图降级，并通过真实 `Packer` OOXML ZIP 解包断言；大文档粘贴与桌面 Word `HTML+RTF` 图片保守恢复统一在原生 `handleDOMEvents.paste` 前置拦截（基于 5 份真机脱敏 Word fixture 验证 VML/隐藏影子归并、页眉/列表图隔离、同图去重上传、WMF 矢量降级占位与失配保护，18 项红队审计清零），采用「后台时间片准备 + 前台唯一 `closeHistory` 事务原子提交」通过单测与 Chromium E2E（`>550ms` 间隔下单次 `Undo` 完整撤回 / `Redo` 重做）。

---

## 五、`v0.5.2` 节点真实项目 ROI 审核意见与后续演进取舍（供后续维护者与 AI 参考）

> **阶段定位结论（截至 `v0.5.2`）**：`v0.4.0`–`v0.5.2` 规划的四大深水区改进域及全部一档高 ROI 实战项均已闭环（双真实宿主项目全链路联调回流修复、3 份真机桌面 WPS macOS 剪贴板样本入仓回归、`G6` 长文档增量性能优化与静态 ReDoS 防护）。对绝大多数真实企业中后台、CMS、电商详情、社区评论与长文档办公场景而言，**当前能力已完全满足甚至超出上线标准**。
>
> **总原则**：下一阶段必须**由真实业务接入反馈驱动**，而非为了追求路线图“功能齐全”继续闭门堆砌重型子系统。

### 5.1 后续候选项真实项目 ROI 分级矩阵

| 优先级档位                                 | 候选项                                                           | 真实项目触发条件                                           | 审核结论与取舍理由                                                                                                                                                                                                                                |
| :----------------------------------------- | :--------------------------------------------------------------- | :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **已闭环（`v0.5.2` 完成）**                | **真实业务项目全链路联调 + 3 份真机 WPS 样本 + `G6` 长文档优化** | 已落地验收                                                 | 已完成 Nuxt 4 + Ant Design Vue 与 Vite 5 + Element Plus 双真业务项目升级联调并回流 4 项库侧根因修复；补采脱敏 3 份真机 WPS macOS 样本并闭环回归；落地 `G6` 增量守卫/占位/惰性序列化/ReDoS 熔断（50 页 `appendTransaction` -85.2%、占位 -99.2%）。 |
| **二档：强依赖产品定位**                   | **多步可回滚 Document Tool Agent**                               | 核心产品卖点本身是 **AI 写作台 / AI 标书 / AI 文档工作台** | 若编辑器只是业务系统的普通内容录入框，现有划词改写、续写与自定义指令已足够，盲目叠加多步 Agent 只会抬高 Prompt 耦合与维护成本；仅当需要 AI 自主改全文、插表、重排章节并提供步骤级 Diff 审阅与会话级回滚时才立项。                                 |
| **三档：严防过度设计（无硬需求坚决不做）** | **Yjs 多人实时协同（如 Hocuspocus）**                            | 仅当明确要做 **在线多人实时协同文档 SaaS**                 | 前端接入只是冰山一角，背后绑定有状态 WebSocket 集群、CRDT 二进制持久化、与关系型数据库 HTML/JSON 字段双向同步、撤销栈与权限冲突等极重运维与架构成本。95% 的业务系统仅需**业务侧编辑锁或保存时乐观锁版本号防覆盖**，切忌顺手引入 Yjs。             |
| **三档：低价值工程洁癖**                   | **公网 npm OIDC 发布运维 / 翻新已归档的旧 `HANDOFF.md`**         | 仅当正式决定对外开源公开推广时再补                         | 在组件库仅通过私有源供给内部业务消费阶段，折腾公网 npm provenance 或翻新历史 `v0.3.2` 逐行复核记录对业务交付 ROI 趋近于 0，保持现状即可。                                                                                                         |

### 5.2 给后续 AI Agent 的协作约束

1. **先问业务场景，再推荐路线**：当用户询问“接下来做什么”或计划启动 `v0.6+` 时，先确认真实宿主场景（CMS/电商、长文档办公、AI 写作台或协同 SaaS），对照第 5.1 节矩阵给出务实取舍，**不要机械按技术路线图顺序推销全部未实现模块**。
2. **禁止未经确认主动引入重型架构**：除非用户明确提出多人实时协同或 Agent 全文改写需求，不得主动提议接入 Yjs 协同、拆写后端服务或重做现有已稳定的 `v0.5.2` 内核。
3. **坚持问题驱动的小步迭代**：若用户在真实业务接入中反馈样式冲突、粘贴兼容或性能问题，优先以最小闭环补齐回归用例（含真实样本/浏览器 E2E）并发布补丁版本，严守现有体积预算（尤其 `dist/style.css <= 19,000B`、`/markdown <= 26,000B`）与架构不变量。
