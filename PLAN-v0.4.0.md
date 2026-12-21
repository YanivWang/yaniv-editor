# Yaniv Editor 企业级架构升级实施方案（v0.4.0 · 经 Codex 27 项红队评审 100% 逐条闭环版）

本方案已将 Codex CLI 独立红队架构评审提出的 **全部 27 项分级问题（B1–B7、H1–H13、M1–M5、L1–L2）及全部定稿必改 Checklist** 完成 **1:1 逐条交叉核验与根因级架构闭环**，严格对齐本仓全部 **58 条架构不变量**（[`./ARCHITECTURE.md`](./ARCHITECTURE.md)，同步将文档首段旧写的“25 条”修正为真实的 58 条并为新契约递增登记新编号）。

> **范围、许可与版本基线**
>
> - **范围**：本轮**不引入 `Yjs`**；完整交付无头 UI 底座重塑、同构零编辑器内核展示层、Inline 评论能力补齐、Full 表单受控增强、历史潜伏缺陷根治与两大企业实战样板。
> - **许可合规（M4）**：主项目保持 **MIT**。内置 65 枚 SVG 图标按单图标独立函数模块组织（禁打进单一字典阻塞 Tree-shaking），复用 Lucide 几何路径时在 [`./NOTICE`](./NOTICE) 中规范保留 Lucide (ISC) / Feather (MIT) 版权声明；参考 [`../openSourceDemo/README.md`](../openSourceDemo/README.md) 时仅借鉴设计模式，严禁拷贝 GPL/AGPL 代码。
> - **最低版本真实性校正（M1 & L1）**：源码已使用 Vue 3.5 的 `useId`，将 [`./package.json`](./package.json) 中 `vue` peer 由 `^3.4.0` 校正为 `^3.5.0`；同步校验 `@tiptap/*` peer 声明的最低版本与当前实装 `3.30.5` 所用 API 的真实兼容性。

---

## 一、针对 Codex 7 大阻断级（Blocker B1–B7）的根因级架构修订

| 编号   | Codex 实测阻断项                                                                                                     | 根因级修订定案（零妥协闭环）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| :----- | :------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **B1** | `optional peer` 动态子模块含静态具名导入导致宿主 Vite 构建失败；`lowlight` 顶层静态导入；生产空 shim 绕过 `catch`    | 1. **三级依赖供给分层**：① `vue ^3.5.0` 与单实例核心包（`@tiptap/core`、`@tiptap/pm`、`@tiptap/vue-3`、`@tiptap/starter-kit`）保留为必需 `peerDependencies`；② 内置能力依赖（`@tiptap/extension-*`、`lowlight`、`linkifyjs`）与 `reka-ui` 移入 **`dependencies`**（Rollup 保持 `external` 去重，宿主无需手装 20 个子包且 `full`/`notion` 开箱即满足依赖，运行时仍按 gate 动态分包）；③ 仅 `katex`、`docx`、`mammoth`、`file-saver` 保持 `optional peer`。<br>2. **彻底清除可选子图静态导入与类型泄漏**：将 `renderMath.ts`、`wordExport.ts`、`wordImport.ts`（含 `word/index.ts` barrel）对可选包的静态导入全部改为函数内纯 `await import()`（严禁 `@vite-ignore` + 裸包名），且**产出的全部 `.d.ts`/`.d.cts` 零引用可选包类型**。<br>3. **防御 Vite 生产空 shim**：动态加载后强制做运行时导出符号校验（如 `typeof mod?.renderToString === "function"`）；Word 导入导出缺包仅在该命令级弹实例 `overlayFeedback` 错误提示，**绝不将已就绪编辑器 Session 降为 `"error"`**。                           |
| **B2** | 新增 `content` 入口穿透 `vite.config.ts`、`ci.yml`、`check-dist-entries.mjs` 硬编码边界及 `content.css` 同名冲突     | 1. **单一入口清单驱动构建**：新静态排版源文件命名为 `src/styles/prose-entry.css` → 产出 `dist/content.css`（避开已有内部 `src/styles/content.css`）；重构 [`./vite.config.ts`](./vite.config.ts) 由统一 `LIB_ENTRIES` 驱动 4 个 JS 入口（`index`/`inline`/`ai`/`content`，双格式 `.esm.js` + `.cjs`）与 3 个 CSS 入口（`style.css`/`inline.css`/`content.css`），对 `content` 样式可达闭包独立隔离，保持 `sortAmbientModuleBlocks → emitCjsTypeDeclarations` 顺序及 `NEVER_MATCHING_ENV_PREFIX` 环境隔离；去 Antd 后同步复核清理 `dts.exclude` 中两个 AI Popover 的历史豁免。<br>2. **全链路配置与类型真实验收**：同步 `tsconfig.json`、`vite.config.demo.ts`、`src/publicApi.test.ts`、[`./.github/workflows/ci.yml`](./.github/workflows/ci.yml)（声明清单与分包预算）；升级 [`./scripts/check-dist-entries.mjs`](./scripts/check-dist-entries.mjs) 采用真实 `tsc`（`Node16` / `NodeNext` / `Bundler`，**禁开 `skipLibCheck`**）编译 `.mts` 与 `.cts` 消费探针，替代单纯 2000/5000 字节长度门槛。 |
| **B3** | Node 22 / Nuxt 4 SSR 下 `DOMParser` 为 `undefined`，惰性调用仍崩溃，且现代 unified/parse5 多为 ESM-only              | 1. **纯数据同构 HTML5 AST 流水线**：完全摒弃浏览器 `DOMParser` 与服务端 `jsdom` 全局注入（绝不污染 `globalThis.window`，兼容 Edge/Workers）；采用纯数据 HTML5 AST 解析/清洗/序列化内核，Node SSR `renderToString` 与浏览器客户端输出逐字节一致。<br>2. **ESM + CJS 双产物兼容锁定**：针对上游 AST 包 ESM-only 现状，阶段 0 先在 Node CJS (`require("./dist/content.cjs")`) + ESM (`import`) + 浏览器 fixture 中实测——将无 Node 专属依赖的轻量纯数据 HTML AST 解析与清洗核心内聚编译进 `content` 入口 chunk（消除 CJS 消费端 `ERR_REQUIRE_ESM` 风险），任何解析异常显式返回安全错误/空降级，**绝不渲染未清洗原文**。                                                                                                                                                                                                                                                                                                                                                                                 |
| **B4** | 手写 Sanitizer 契约不成立；实测 `safeUrl.ts` 放行 `java\tscript:` 与 `/\evil.example/x`；内联 CSS 与属性存在劫持风险 | 1. **修复 [`./src/utils/safeUrl.ts`](./src/utils/safeUrl.ts) 并按 Sink 分级**：先剥离 ASCII 控制字符与首尾空白，再以固定安全 base 执行 WHATWG `new URL()` 规范化；拒绝 `/\` 伪相对路径；严格按元素+属性 sink 分离校验（`a[href]`、`img[src]`、`video[src/poster]`、`iframe[src]` 独立判定，禁止跨标签混用；静态发布态默认拒绝 `blob:` 与 `data:image/svg+xml`；剥离 `srcdoc`/`srcset`/`formaction`/`xlink:href` 及 UGC 输入中的 SVG/MathML 命名空间）。<br>2. **版本化成熟 AST Sanitizer 策略**：不提供 `sanitize: false` 后门；限制 `class` 为编辑器已知语义类名白名单，剥离任意 `id`/`name`（防 DOM clobbering，标题锚点按实例前缀安全映射），外链 `<a>` 强制改写 `rel="noopener noreferrer nofollow"`；内联 `style` 采用严格的**「属性 + 值文法 + 合理数值上限」**白名单（仅放行排版颜色/尺寸/对齐/行高字号，拒绝 `position`/`z-index`/`url(...)`/`--*` 变量与超大尺寸遮挡）；前后端共享同一份版本化 JSON 合法/恶意测试向量集。                                                                  |
| **B5** | 等价 HTML（`<b>` vs `<strong>`）整文档替换导致光标从 4 跳到 8 并清历史；`""` 无法清空；重建期覆盖优先级不清          | 1. **固定格式与空值语义**：新增实例级固定 `contentFormat`（`"json"` 或 `"html"`，Full 默认 `"json"`，禁止每帧靠 `typeof` 猜格式）；显式区分 `content === undefined`（非受控，走 `initialContent`）与 `content === ""`（受控清空为空段落文档）。<br>2. **`doc.eq` 语义短路**：外部输入经当前 Schema 解析为 `targetDoc`（非法输入返回明确可观测拒绝回执，不静默存空），**先判定 `editor.state.doc.eq(targetDoc)`——相等时零事务直接返回（不 `dispatch`、不动光标选区、不清 Undo 历史）**。<br>3. **外部修订号、历史重置与按需序列化**：仅当 `!currentDoc.eq(targetDoc)` 时派发带递增 `EXTERNAL_CONTENT_META`（`source` + `revision` + `generation`）的替换事务，**保留不变量 #47 重置旧文档 Undo 历史**并将选区归位至合法边界，同时抑制回声 emit；中文 IME `composing` 期间缓冲待应用外部修订；Session 重建时受控模式以最新外部 `revision` 为准、非受控模式源未变时保留编辑快照；`@update-html` 仅在宿主实际监听或 `contentFormat === "html"` 时惰性序列化，避免长文档多余开销。                       |
| **B6** | `extraExtensions` 引用变化无限重建或改配置漏重建、子扩展无守卫、关 gate 静默丢原子节点、构造失败丢快照               | 1. **统一能力推导与稳定扩展描述符**：抽取单一 `resolveEnabledCapabilities(host, profile)` 同时驱动 `computeSessionKey`（结构化 JSON 确定性序列化防分隔符碰撞）与 `buildExtensions`；支持 `{ key, revision?, create }` 稳定描述符（兼容 `AnyExtension[]` 按有序唯一名称签名）。<br>2. **递归子扩展校验与原子节点保护**：扁平化遍历 `extraExtensions` 及其 `addExtensions()` 子树，前置拦截重名/PluginKey 冲突并统一包裹预览态只读事务守卫；运行时关闭 gate 若将导致当前文档已有的无子原子节点（如 `image`、`mention`、`math`）丢失，显式触发 `content-incompatible` 可观测诊断并保留快照，禁止静默丢数据。<br>3. **两阶段 `lastGoodSnapshot` 提交**：重构 `useEditorSession.ts`，仅在新 `Editor` 构造、内容适配、`onReady` 与初始 phase 全部成功且 `generation` 仍有效后才推进 `lastGoodSnapshot`；任何异常分支强制 `destroy()` 半成品实例、细化错误分类（`dependency-missing` / `extension-conflict` / `content-incompatible` / `runtime-error`）并支持 `retrySession()` 无损恢复。                 |
| **B7** | 单 npm 包共享顶层 `peerDependencies` 与“独立零内核包”表述存在歧义                                                    | **精确界定并实测契约**：本轮维持单包 `@yanivjs/yaniv-editor` 发布，其 `/content` 与 `/content.css` 子路径严格承诺并验收**「运行时 JS 模块图、`.d.ts` 类型声明闭包及 CSS 产物 100% 零 `@tiptap/*` / `prosemirror-*` / `reka-ui` 引入（消费端展示路由 bundle 0 编辑器内核字节）」**；文档如实说明安装主包时包管理器仍解析顶层 5 个核心 peer（`vue` + 4 个 `@tiptap` 核心包，已无 Antd）；同时源码 `src/content/` 保持完全自包含零反向引用，随时可零改动独立发包 `@yanivjs/yaniv-content`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

---

## 二、五大模块深化实施规范（100% 闭环 High H1–H13、Medium M1–M5、Low L1–L2）

### 模块 1：UI 底座彻底无头化（`reka-ui` + 65 枚自包含纯 SVG 图标 + `appearance="shadcn"`）

1. **双模式安全 Portal 挂载契约（闭环 H1 & H13 AI 独立浮层）**：
   - `reka-ui` 内部 `Teleport` 在 `:to="null"` 时会回退 `ConfigProvider` 或 `document.body`。所有浮层原语统一通过 `useResolvedPortalTarget(explicitTarget?)` 获取目标：
     - **编辑器内**：注入实例 `overlayPortal` Ref，**严格守卫 `el?.isConnected === true` 后才挂载 `Portal/Content`**（杜绝首帧 `null` 逃逸 `body`）；
     - **脱离 `EditorShell` 场景**（含 [`./src/features/ai/shared/aiSuggestionManager.ts`](./src/features/ai/shared/aiSuggestionManager.ts) 第 628 行独立 `createApp` 弹层、`examples/` 控制面板、外部独立使用的 Inline 积木）：支持显式 `portalTarget` prop / 本地挂载容器（`aiSuggestionManager` 显式传入当前实例的 `resolveOverlayPortal` 元素），绝不因缺少 Shell inject 崩溃。
   - 浮层 z-index 按 `--ye-z-dropdown`、`--ye-z-popover`、`--ye-z-modal`、`--ye-z-tooltip` 派生分层，文档明确祖先 `transform`/`overflow` 层叠上下文边界；所有包装器通过类型化 props/emits/slots 精确转发 Root/Trigger/Content 职责，Portal Content 统一 `defineOptions({ inheritAttrs: false })`。
2. **标准上游 `reka-ui` 五态焦点状态机（闭环 H2）**：
   - 不依赖宿主私有 patch，基于标准上游 `reka-ui` 锁定兼容版本并同时在未补丁与 `deer-flow` 已补丁双环境下实测通过：
     - **格式按钮 / Emoji 按钮**：`@mousedown.prevent` 保持正文选区不失焦；
     - **输入型 Popover / Select**：打开时捕获随事务映射的选区 bookmark，显式控制 `openAutoFocus`；**命令提交关闭**时先恢复有效选区执行命令并在 `closeAutoFocus` 中阻断触发器抢焦；**取消 / `Esc` 关闭**时归还仍有效的触发元素（若触发元素已随状态卸载则归还编辑器根/正文）；**外点关闭（`interactOutside`）**时尊重被点击元素焦点，并与 Tiptap `BubbleMenu` `blur/relatedTarget` 协同验证；
     - **模态 `YeDialog` / `YeAlertDialog`**：显式输出 `aria-modal="true"`、可访问 `DialogTitle`/`DialogDescription`、必填 i18n `closeLabel` 与 scroll-lock 清理；`EditorShell` 内替代命令式 `Modal.info` 的 Office 粘贴声明式弹窗绑定会话 `generation`，支持连续粘贴合并提示与卸载清理；
     - **虚拟焦点列表（Mention / Slash）**：维持正文输入焦点与 `aria-activedescendant`（不变量 #18）。
3. **`appearance="shadcn"` 两代颜色格式与明暗单源同步（闭环 H3 & M3）**：
   - **双格式显式映射**：默认 `shadcnColorFormat="css-color"` 适配 Tailwind v4 / 现代 Shadcn 完整颜色值（`oklch`/`lab`/`hex`）；可选 `shadcnColorFormat="hsl-channels"` 适配 Tailwind v3 裸通道（包裹 `hsl(var(--background))`），并在实例作用域重算选中色、光标、危险态与禁用态对比度（遵守不变量 #26、#46 及 `chrome105 / safari16` 兼容回退）。
   - **明暗单源同步与历史清理修复**：`useResolvedColorMode` 在 `colorMode="auto"` 时优先观测宿主主题作用域（`.dark` / `[data-color-mode]`）再回退系统 `matchMedia`，单一 `resolvedMode` 同步输出至 root、portal 与 JS 消费者（显式指定 `light`/`dark` 时以显式值为权威并内置对应 fallback 调色板）；Full、Inline、`<YanivContentView>` 均支持 `appearance`；同时修复 [`./src/appearance/applyAppearance.ts`](./src/appearance/applyAppearance.ts) 切换 `customAppearanceVars` 时删减旧 key 残留的问题。
   - 全量接入 `LOADABLE_APPEARANCES`、`EDITOR_APPEARANCES`、`darkTokenAliases.test.ts`、`tokenConsumers.test.ts`、`designTokenWriteScope.test.ts` 及中英文 `locales` 词典。
4. **完整 UI 行为矩阵迁移（闭环 H13）**：
   - 覆盖 `ToolbarDropdownButton`（split 按钮、子菜单、危险项、键盘漫游）、上传拖拽框、颜色选择器、查找替换、AI 设置等全部控件及 `toolbar-dropdown.css` / `heading-dropdown.css` / `notion.css` 样式覆盖链；迁移 `antdRegistration.test.ts` 及单测/E2E 中的 `.ant-*` 断言至语义 role/label 契约，不降低原有护栏保障强度。

---

### 模块 2：同构零内核静态展示层（闭环 H4, H5, H6, H7）

1. **三份 CSS 任意加载顺序零回归（闭环 H4）**：
   - 拆分纯正文语义规则与编辑器交互规则（如 `table.css` 中的列宽拖拽手柄仅留编辑端），清除 `callout.css` / `toggle.css` 裸类名与非根限定暗色选择器；
   - 建立互不碰撞的三条根作用域：Full（`.yaniv-editor.document-layout .ProseMirror`）、Inline（`.yaniv-inline-editor .ProseMirror`）、Static（`.yaniv-prose`，自带完备排版与亮暗 token），不使用改变既有特异度平衡的全局粗暴替换，真实浏览器验证三份 CSS 正/逆序共存时 `getComputedStyle` 恒定。
2. **全内置节点静态结构补齐与写端契约（闭环 H5）**：
   - 明确**存储与展示契约**：以 JSON 为权威存储的知识库宿主在写端（保存时）同步产出版本化展示 HTML（或服务端写端转换），使 `<YanivContentView>` 保持纯 HTML 输入、严守零内核边界。
   - HAST 静态结构变换完整覆盖全量节点与历史数据：普通排版、标题锚点、只读禁交互的 `taskList` checkbox、带 `.tableWrapper` 与跨行列宽的表格、图片/视频（**同步修复 [`./src/extensions/video.ts`](./src/extensions/video.ts) 第 91–120 行 `addAttributes` 输出 `"data-align"` 而 `renderHTML` 误解构 `align` 的死代码真 Bug，并补齐 `style.width/height` 回读**）、Mention 安全文本/链接、新旧 `span/div[data-type="math"]`、多列布局、**带独立图标节点 + `.callout-block__body` 纵向正文容器的 Callout（修复多段落 flex 横排错位）**、**原生语义 `<details class="toggle-block"><summary>` 键盘与无 JS 均可折叠的 Toggle**、**默认渲染安全书签卡（仅受控白名单源可选开启受限 `sandbox` iframe）的 Embed**，以及未知第三方扩展节点的可读文本降级。
3. **UGC 清洗与可信增强双阶段隔离 + SSR 确定性（闭环 H6）**：
   - **严格来源隔离**：阶段 A 先按严格 UGC 白名单清洗输入并剥离一切用户伪造的 `.katex`/`.hljs-*` 结构；阶段 C 仅消费干净纯文本与 `data-latex` 在隔离生成器中构造节点（KaTeX 固定 `trust: false`、`maxExpand`/`maxSize`/输入长度限额、请求级隔离 `macros`，错误或未装 `katex` 时统一转义为安全源码文本，配套 `katex.min.css` 指引；`lowlight` 仅白名单语言 + `html` 别名，递归输出纯 `span` + 转义文本）。
   - **SSR 与异步并发保护**：同构环境在首屏渲染期完成一致输出（或 SSR 安全可读占位与客户端首帧一致，挂载后升级），缓存 key 包含内容哈希+策略版本+渲染器配置且容量有界，异步任务绑定组件 `generation` 并在卸载/换源时立即取消丢弃。
4. **带平台 Profile 与损失诊断的 `toPortableHtml`（闭环 H7）**：
   - 支持 `target: "web-portable" | "wechat-mp"`，在 HAST 上对 `style` 做结构化安全合并（图片保留既有 `width`/`height` 合并对齐样式，表格结合 `colgroup`/`colspan`/`rowspan` 计算安全宽度，小程序 profile 下将伪元素/折叠/书签展开为基础支持标签），返回 `{ html, warnings }` 明确汇报有损降级项，文档明确便携输出仅供跨端展示、严禁回写覆盖规范编辑源；未经真机运行时验证的平台在 Demo 中如实标注为“便携 HTML 预览”。

---

### 模块 3：Inline 评论扩展、Mention/PasteImage 根因治理与 Full 表单（闭环 H8–H12, M2, L2）

1. **Registry 统一宿主/能力模型与分包图保护（闭环 H8 & M2）**：
   - `CapabilityDefinition` 统一表达支持宿主（`full`/`inline`）、Schema 注册条件、`ui-only` 标记（供 `emoji` 驱动工具栏显隐而不塞空扩展）与 `InlineChromePolicy`（显式管辖 `showInlineToolbar`、`showLinkBubble`、`showImageToolbar`、`showMentionMenu`、`showCharacterCount`）；Full `notion` 与 Inline 共享同一 `mention` / `image` 扩展工厂，杜绝重复注册或把其余 Notion 块带入 Inline；同时区分“已有内容可解析展示”与“编辑态工具栏可新建”。
   - 保护分包可达图：`src/inline.ts` 不对重型可选扩展做顶层静态重导出，按需积木走独立子路径或异步 loader，以构建产物 chunk 可达图与 CI 体积预算实测验收。
2. **`Mention` 实例级键盘所有权与移除假数据回退（闭环 H9）**：
   - 将 [`./src/components/tools/mention-suggestion/MentionSuggestionMenu.vue`](./src/components/tools/mention-suggestion/MentionSuggestionMenu.vue) 的键盘事件收敛至当前聚焦且 `editable` 的所属编辑器实例（过滤 `!event.isComposing`），`Esc`、外点、`blur`、切 `preview` 统一在 `mentionPluginKey` 状态机内 `deactivate`，事务期间实时映射或作废插入 `range` 并防索引越界；移除 [`./src/extensions/mention/MentionExtension.ts`](./src/extensions/mention/MentionExtension.ts) 空数组回退中文假人逻辑（`[]` 即显示无结果，Demo 示例显式传参，文档明确后端须复核被提及 ID 权限）。
3. **统一受控图片导入管线（闭环 H10）**：
   - 将文件选择、拖拽、剪贴板粘贴（[`./src/extensions/pasteImage.ts`](./src/extensions/pasteImage.ts)）收口至单一实例级上传工作流：统一调用最新 `ctx.upload.image()` getter，执行文件大小/MIME 校验、映射插入锚点、绑定会话 `generation`/phase 取消保护，并校验插入命令真实返回值后才标记成功；明确无 `uploadImage` 时本地预览与禁止临时 `blob:`/`data:` 入库的边界。
4. **`maxLength` 零静默裁剪与 Grapheme 精确计数（闭环 H11）**：
   - Full 与 Inline 共用单实例计数策略：明确 `undefined`/`0` 边界语义，关闭自动裁剪（保留超长历史旧文档完整展示并允许用户删减，放行 `EXTERNAL_CONTENT_META` 外部权威同步并返回应用回执），采用可见字素簇（grapheme）明确组合 Emoji、换行、原子节点计数规则且前后端可复用同一纯函数，动态改 `maxLength` 免 Session 重建。
5. **受控 `editorProps` 合并与动态 `placeholder`（闭环 H12）**：
   - 采用 `@tiptap/pm/view` 官方 `EditorProps` 安全子集类型，深合并保留核心布局 `class`/`data-*`，宿主事件钩子置于内置安全/上传守卫之后且经动态 getter 调用；`placeholder` 明确普通段落覆盖、`""` 禁用及其他节点 locale 规则，动态刷新装饰器零 Session 重建。
6. **无障碍 Emoji 选择器（闭环 L2）**：明确合规 Unicode 数据源、分类与本地化 `aria-label`、二维键盘网格导航、多码点 ZWJ 表情原子文本插入与单步撤销，验证仅开启 `emoji` 时 Inline 工具栏正常显示。
7. **与 [`./OPTIMIZATION-ROADMAP.md`](./OPTIMIZATION-ROADMAP.md)（`v0.5+`）共享的前置公共基线（一次到位防返工）**：
   - **编辑器侧 JSON 样式属性文法守卫**：将 `B4` 的 CSS 值文法/数值范围校验同步应用于编辑器 `fontSize`、`lineHeight`、`TableCellWithBackground`、`Embed` 的 `parseHTML`/`renderHTML`、`adaptJsonToSchema` 与事务守卫，封堵外部 JSON 属性拼接多重 CSS 声明的缺口；
   - **语言包加载失败自愈**：修复 `locales/manager.ts` `loadLocale` 失败后保留 rejected Promise 缓存导致 Session 永久停在 `idle` 的缺陷，补齐错误清理与重试路径，并同步修正 `ARCHITECTURE.md` 中 `BYPASS_GUARD_META` 字符串类型的陈旧 Symbol 描述；
   - **AI 浮层声明式接口预对齐**：阶段 1 迁移 `AiSuggestionPopover` / `CustomAiPopover` 至 `reka-ui` 时直接对齐 `v0.5` 声明式 Host 的 props/焦点契约，避免 `v0.5` 去单例时二次重做 UI。

---

## 三、五阶段推进路线与真实消费端验收矩阵（闭环 M5）

```mermaid
flowchart TB
  S0["阶段 0：契约冻结与最小验证探针 (4 JS + 3 CSS 构建注册表 / CJS+ESM 同构 HTML 库选型验证 / 依赖分层 / 修复 safeUrl 与 video.ts 缺陷 / 修正 ARCHITECTURE 58 条计数)"]
  S1["阶段 1：UI 底座无头化 (reka-ui 双模安全 Portal + 五态焦点状态机 + 65 枚单文件 SVG + appearance='shadcn' 双色值兼容 + 全仓与 Demo 彻底清退 Antd)"]
  S2["阶段 2：同构零内核展示层 (@yanivjs/yaniv-editor/content & content.css + 三份 CSS 正逆序共存 + HAST 清洗/全节点结构补齐/KaTeX & lowlight 隔离增强 + toPortableHtml)"]
  S3["阶段 3：编辑与受控表单升级 (doc.eq 受控同步 + lastGoodSnapshot 两阶段恢复 + 递归子扩展守卫 + Mention/PasteImage 根因治理 + Emoji/maxLength/安全 editorProps)"]
  S4["阶段 4：企业样板与独立消费者验收 (电商详情 & 论坛 120 条混合复杂块评论 Demo + 递归图护栏变异自检 + 干净 Tarball / Node SSR / 严格 TS 消费者 fixture + 中英文文档)"]

  S0 --> S1 --> S2 --> S3 --> S4
```

### 终极交付门禁（M5 真实消费者与变异验证标准）

1. **独立干净消费者 Tarball Fixture 验证（跳出源码 alias 自证）**：
   - 基于 `pnpm pack` 生成的真实 `.tgz` 在外部隔离目录分别测试：① 最小必需依赖安装 + Vite Client Build + Nuxt/Node 22 SSR `renderToString` + 客户端零告警水合；② ESM `import` 与 CJS `require` 全部 4 个 JS 入口与 3 个 CSS 入口；③ TypeScript `Node16`、`NodeNext`、`Bundler` 严格编译（`skipLibCheck: false`）。
2. **新增与升级静态架构护栏（全部按 `HANDOFF.md` 传统执行正反变异自检，忽略注释误报）**：
   - `noAntdDependency.test.ts`（扫 `package.json`、lockfile、`src/`、`examples/`、SFC、CSS 与 `dist/` 产物）；
   - `contentEntryZeroEditorKernel.test.ts`（递归遍历源码与 `dist/content.*`、`dist/content.d.ts` 全部静态/动态导入闭包，零 `@tiptap/*`、`prosemirror-*`、`reka-ui` 及 optional peer 类型引用）；
   - `capabilityHostMatrix.test.ts` & `portalOwnership.test.ts` & `sessionSignatureDeterminism.test.ts`；
   - `sanitizerAndDisplayFidelity.test.ts`（全内置节点真实 `getHTML()` 黄金保真 + mXSS/控制字符 URL/伪造 `.katex`/恶意 CSS/DOM clobbering 红队样本集）；
   - `cssCoexistence.spec.ts`（Playwright 真实浏览器正/逆序加载三份 CSS 实测 `getComputedStyle`）。
3. **120 条混合富文本评论压测与全量既有门禁**：论坛 Demo 120 条评论混合纯文本、长代码块、KaTeX 公式、图片、Toggle、Callout、Mention 与边界异常输入，实测 SSR 输出、水合零 warning、长任务与滚动稳定性；`pnpm run verify`、`pnpm run test:e2e`、`pnpm run build:check`、`pnpm run build:demo`、`pnpm run docs:build` 全绿且不降低既有 CI 覆盖率与分包预算阈值。

---

## 四、Codex 27 项评审问题 1:1 闭环追溯索引

| 评审编号 | 核心问题摘要                                                        | 本方案闭环落点                                                                                       |
| :------- | :------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------- |
| **B1**   | `optional peer` 静态具名导入致宿主构建失败与生产空 shim             | 第一节 `B1`（三级依赖分层 + 纯动态加载 + 导出符号运行时守卫 + `.d.ts` 零可选类型泄漏）               |
| **B2**   | 新增 `content` 入口穿透构建、声明、CSS 清理与 CI 硬编码             | 第一节 `B2`（`prose-entry.css` 避重名 + `LIB_ENTRIES` 统一驱动 + 真实 `tsc` 消费检验）               |
| **B3**   | Node SSR 无 `DOMParser` 及同构 AST 库的 ESM/CJS 兼容性              | 第一节 `B3`（纯数据同构 HTML5 AST 流水线 + 阶段 0 ESM/CJS 双格式内聚打包验证）                       |
| **B4**   | 手写 Sanitizer 脆弱性与 `safeUrl.ts` 控制字符/反斜杠缺陷            | 第一节 `B4`（修复 `safeUrl` 按 sink 分级 + 版本化 AST 白名单 + CSS 文法/数值上限）                   |
| **B5**   | 受控等价 HTML 整文档替换致光标跳变 `4→8` 及 `""` 清空失效           | 第一节 `B5`（固定 `contentFormat` + `doc.eq` 零事务短路 + `EXTERNAL_CONTENT_META` + IME 缓冲）       |
| **B6**   | `extraExtensions` 签名抖动/漏重建、子扩展守卫与失败丢快照           | 第一节 `B6`（统一能力推导 + 稳定描述符 + 递归子扩展守卫 + 原子节点保护 + `lastGoodSnapshot`）        |
| **B7**   | 单 npm 包共享顶层 peer manifest 与零内核边界定义                    | 第一节 `B7`（精确锁死运行时/类型/CSS 产物零内核闭包 + `src/content/` 自包含解耦）                    |
| **H1**   | `reka-ui` Portal 首帧 `null` 逃逸 `body` 及 Shell 外独立使用        | 模块 1 第 1 条（`useResolvedPortalTarget` 守卫 `isConnected` + 显式 `portalTarget` 双模契约）        |
| **H2**   | 编辑器焦点状态机与参考宿主 `reka-ui` 私有补丁差异                   | 模块 1 第 2 条（针对标准上游 `reka-ui` 建立五态焦点/选区 bookmark/BubbleMenu 协调状态机）            |
| **H3**   | `appearance="shadcn"` v3 裸 HSL 与 v4 颜色冲突及明暗分叉            | 模块 1 第 3 条（`shadcnColorFormat` 双模式 + `useResolvedColorMode` 单源观测 + 旧内联 key 清理）     |
| **H4**   | `:is()` 与三份 CSS 同页不同加载顺序互相覆盖回归                     | 模块 2 第 1 条（编辑交互样式剥离 + Full/Inline/Static 互不重叠根作用域 + `getComputedStyle` 验收）   |
| **H5**   | Callout 多段错位、Toggle/Embed 静态空结构与 JSON 写端契约           | 模块 2 第 2 条（写端双产契约 + HAST 补齐 Callout wrapper / Toggle `<details>` / Embed 书签卡）       |
| **H6**   | KaTeX/lowlight 二次注入攻击面、SSR 水合与异步并发取消               | 模块 2 第 3 条（阶段 A 剥离伪造生成树 + 阶段 C 隔离限额生成 + 有界缓存与 `generation` 取消）         |
| **H7**   | `toPortableHtml` 平台边界、样式合并、`video.ts` 死代码 Bug          | 模块 2 第 2、4 条（修复 `video.ts` `data-align` 解构 Bug + 显式平台 profile 与 `warnings` 损失诊断） |
| **H8**   | Inline Registry 宿主前缀限制、`ui-only` 缺位与 `InlineChromePolicy` | 模块 3 第 1 条（统一 `hosts`/`kind` 描述符 + 扩展 `InlineChromePolicy` 五项显隐输出）                |
| **H9**   | `Mention` 的 `window` 全局按键多框串台与空数组回退中文假人          | 模块 3 第 2 条（收敛为聚焦实例键盘所有权 + 统一 plugin `deactivate` + 移除业务态假数据 fallback）    |
| **H10**  | `PasteImage` 绕过 `uploadImage` 直塞 Base64 与异步越权插入          | 模块 3 第 3 条（选图/拖拽/粘贴统一收口 `ctx.upload.image()` + 位置映射与 `generation` 守卫）         |
| **H11**  | `maxLength` 默认 `autoTrim` 静默裁剪旧数据与 Emoji 计数偏差         | 模块 4 第 1 条（关闭自动裁剪 + `Intl.Segmenter` 字素簇计数 + 仅拦截超限新增用户输入）                |
| **H12**  | `editorProps` 冲掉核心布局类名/安全守卫与 `placeholder` 重建        | 模块 4 第 2 条（官方类型安全子集深合并 class/钩子顺序 + `placeholder` 动态 getter 免重建）           |
| **H13**  | 复杂下拉交互迁移、AI 独立 `createApp` 浮层与既有测试/护栏更新       | 模块 1 第 1、4 条（完整组件行为验收矩阵 + AI 浮层显式注入 portal + 既有测试语义化迁移）              |
| **M1**   | `reka-ui` CJS/ESM/双副本校验与 `vue` 最低 peer 版本不实             | 顶部基线 & 模块 1（校正 `vue ^3.5.0`、校验 `@tiptap` 最低版本、锁定验证 `reka-ui` ESM/CJS/SSR）      |
| **M2**   | `/inline` 顶层重导出积木破坏按需动态分包可达图                      | 模块 3 第 1 条（按需积木异步/独立边界导出 + 产物 chunk 可达图与 CI 预算实测）                        |
| **M3**   | 主题 Token 三大静态护栏与中英文 `localeParity` 真源同步             | 模块 1 第 3 条（全量纳入既有 token 护栏与 `locales/{zh-CN,en-US}`）                                  |
| **M4**   | 开源参考边界核实、65 枚图标 Tree-shake 结构与 `NOTICE` 版权         | 顶部许可基线 & 模块 1 第 4 条（单图标独立函数模块 + `NOTICE` 保留 ISC/MIT 声明）                     |
| **M5**   | 源码 alias Demo 掩盖真实消费端问题与 120 条压测验收定义             | 第三节终极门禁（干净 `.tgz` 消费 fixture + Node SSR 实测 + 120 条混合复杂块压测指标）                |
| **L1**   | `ARCHITECTURE.md` 头部 25 vs 58 条不变量失真与绝对化表述            | 顶部基线 & 阶段 0（修正 58 条计数、按新契约递增登记不变量并以实测指标验收）                          |
| **L2**   | Emoji 零依赖网格的二维键盘导航、多码点插入与无障碍标签              | 模块 3 第 4 条（合规 Unicode 清单 + 二维漫游 + 本地化 `aria-label` + 单步插入/撤销）                 |

---

## 五、分阶段落地执行进度追踪

- [x] **阶段 0：契约冻结、最小探针验证与底层缺陷清理**（`LIB_ENTRIES` 4 JS + 3 CSS 统一注册表、`prose-entry.css` → `dist/content.css`、真实隔离 `tsc` `Node16`/`NodeNext`/`Bundler` `skipLibCheck: false` + 零内核 `content-only` 探针、Node 22 无 `DOMParser` 纯数据 HAST 同构验证、三级依赖分层与 optional peer / `lowlight` 动态隔离及空 shim 守卫、`safeUrl` 控制字符/伪相对路径/Sink 分级、全通路 CSS 单属性文法与官方样式扩展/表格 `colwidth` 守卫、`video.ts` `data-align` 与 `style` 尺寸回读、`loadLocale` 失败缓存自愈与 Session 候选实例销毁、`ARCHITECTURE.md` 61 条不变量同步；通过独立红队审查并全量复验全绿）
- [x] **阶段 1：UI 底座彻底无头化**（`reka-ui` 双模安全 Portal + 五态焦点状态机 + 65 枚单文件函数式 SVG 图标 + `appearance="shadcn"` 双色值模式与明暗单源同步 + `src/`、`examples/`、`package.json` 100% 清退 `ant-design-vue` / `@ant-design/icons-vue`；通过独立红队审查并全量复验全绿）
- [x] **阶段 2：同构零内核静态展示层**（`@yanivjs/yaniv-editor/content` & `content.css` + Full/Inline/Static 三份 CSS 正逆序与独立加载共存零覆盖 + HAST 三阶段隔离流水线与有界缓存 + `<YanivContentView>` SSR/水合对称 + `toPortableHtml` 双目标导出诊断；通过独立红队审查并全量复验全绿）
- [x] **阶段 3：Inline 评论扩展、历史根因治理与 Full 受控表单升级**（Registry `hosts`/`kind`/`ui-only` + `InlineChromePolicy` 五项显隐 + `emoji`/`image`/`mention`/`maxLength` + `Mention` 实例级键盘所有权与去假数据 + `PasteImage` 统一批量有序上传管线 + `areDocsSemanticallyEqual` 受控同步 + `lastGoodSnapshot` 两阶段提交与递归子扩展/原子节点守卫 + 安全 `editorProps` 动态 `ensureListeners` 与动态 `placeholder`；通过独立红队审查并全量复验全绿）
- [x] **阶段 4：两大企业实战样板、独立消费者 `.tgz`/SSR 验收与文档同步**（电商详情 & 论坛 120 条复杂块静态评论压测 Demo + 全套递归图与安全保真静态护栏正反变异自检 + 干净外部 `.tgz` Node 22 SSR/水合/ESM/CJS/严格 TS 验证 + 全量中英文文档同步；通过独立红队终审并全量复验全绿）
