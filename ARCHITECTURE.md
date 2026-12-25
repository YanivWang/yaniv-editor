# Yaniv Editor 架构设计

Vue 3 + Tiptap 3 富文本编辑器库的分层架构（对应 v0.5.2）。

> **状态（已完成）**：本文档描述的分层架构自 v0.1.0（2026-05-22）落地并随版本持续演进。「架构不变量」现共 **80 条**（v0.3.2 基线为 58 条，v0.4.0 起按新增结构性契约自第 59 条递增登记），每一条均具备强约束力并与静态架构护栏及单测一一对应。各版本的增量变更见 `CHANGELOG.md`。
>
> **阅读约定**：文中标注 **Normative** 的代码块与 `src/` 逐字对齐，改实现必须同步改这里；未标注的块是**意图示意**，可能含伪代码。文档与 `src/` 冲突时以 `src/` 为准，并立即回改本文。
>
> 对外 API 与迁移说明以 `CHANGELOG.md` 为准；用户文档以 `docs/` 与 `README.md` 为准。下文「Public API（Breaking）」「历史迁移」「验收清单」等章节均为**历史记录**，不是待办事项。

## 实施约定

- **本文档（仓库根目录 `ARCHITECTURE.md`）是分层设计的唯一依据。**
- 所有代码改动、目录结构、API breaking、验收标准，均以本文档为准；不得偏离或另起一套设计。
- 本文档与 `src/` 冲突时，以 `src/` 为准并**立即回改本文档**——文档失真比缺文档更有害。
- 重构本身已于 v0.1.0 一次性完成，不保留旧逻辑与补丁代码。

---

## 重构原则

1. **不兼容旧逻辑** — 不为旧 API、旧 watch、旧补丁保留分支或 fallback。
2. **删除而非包裹** — 旧代码直接删除；禁止新旧并存、临时 adapter、`@deprecated` 导出。
3. **单一实现路径** — 每个 concern 只保留一条代码路径。
4. **一次性交付** — 单 feature branch 全量 merge，仓库中不存在半新半旧状态。
5. **不留兜底尾巴** — 禁止 `v-if` + `v-show` + `classList.toggle` + CSS 四重表达同一语义。唯一例外：session `loading` 骨架层使用 `v-show="sessionStatus !== 'loading'"` 隐藏 Chrome 容器（骨架与 Chrome 是不同语义的两层，不构成双保险；见 Session 章节）。使用 `v-show` 的 chrome 容器内子组件**必须能处理 `editor === null` 状态**，不得假设 editor 已就绪。

---

## 分层总览

```mermaid
flowchart TB
  subgraph shell [Shell 层 — Vue 组件与共享无 UI 内核]
    YanivEditor
    YanivInlineEditor
    FullEditorShell
    InlineEditorShell
    useEditorKernel
  end

  subgraph runtime [Runtime 层 — 纯推导]
    useFullEditorRuntime
    useInlineEditorRuntime
    Profile["resolveEditorProfile (pure)"]
    ChromePolicy["resolveChromePolicy (pure)"]
    SessionKeyFn["computeSessionKey (pure)"]
    Gates["extensionGates"]
  end

  subgraph session [Session 层 — Tiptap 生命周期]
    useEditorSession
    PhaseTransition["applyPhaseTransition"]
    ContentAdapter["ContentAdapter (raw dispatch)"]
  end

  subgraph registry [Capability Registry]
    CapRegistry["capabilities/registry.ts"]
    BuildExt["buildExtensions.ts"]
  end

  YanivEditor --> FullEditorShell
  YanivInlineEditor --> InlineEditorShell
  FullEditorShell --> useEditorKernel
  InlineEditorShell --> useEditorKernel
  FullEditorShell --> useFullEditorRuntime
  InlineEditorShell --> useInlineEditorRuntime
  useFullEditorRuntime --> Profile
  useFullEditorRuntime --> ChromePolicy
  useInlineEditorRuntime --> ChromePolicy
  useFullEditorRuntime --> SessionKeyFn
  useInlineEditorRuntime --> SessionKeyFn
  useFullEditorRuntime --> Gates
  useInlineEditorRuntime --> Gates
  useFullEditorRuntime --> |provideEditorRuntime| FullEditorShell
  useInlineEditorRuntime --> |provideEditorRuntime| InlineEditorShell
  Gates --> useEditorSession
  SessionKeyFn --> useEditorSession
  PhaseTransition --> useEditorSession
  CapRegistry --> Gates
  CapRegistry --> BuildExt
  BuildExt --> useEditorSession
```

> **`useEditorRuntime` 与纯函数的关系**：`runtime/` 目录下有三类代码：
>
> - **纯函数**（零 Vue 依赖）：`resolveEditorProfile`、`resolveChromePolicy`、`computeSessionKey`、`mergeFeatures`；可单独单测。
> - **composable**：`useEditorRuntime` — 接收 reactive props，用 `computed` 包装纯函数，调用 `provideEditorRuntime`。
> - **模块顶层约束**：`runtime/` 与 `capabilities/registry.ts` 模块顶层**禁止访问 `window` / `document`**；扩展内部访问 DOM 必须在 ProseMirrorPlugin view 阶段（client-only 时点）。

| 层           | 职责                                         | 禁止包含                                  |
| ------------ | -------------------------------------------- | ----------------------------------------- |
| **Shell**    | 布局、slot、expose、BlockMenuHost 注册       | `initEditor`、散落 watch、命令式 DOM      |
| **Runtime**  | 从 props 推导 profile / chromePolicy / gates | Tiptap 实例操作、`window`/`document` 访问 |
| **Session**  | sessionKey 重建、phase 切换、受控内容同步    | UI 显隐逻辑                               |
| **Registry** | 能力定义 → 扩展 + toolbar + chrome 映射      | 从 `@/components` import NodeView         |

---

## 配置模型（Runtime Profile）

对外 props 收敛为四条轴，在 Runtime 层合并为不可变 `EditorRuntimeProfile`：

| 轴         | Props                                   | 作用                             |
| ---------- | --------------------------------------- | -------------------------------- |
| Phase      | `mode: 'edit' \| 'preview'`             | 编辑态 vs 只读展示               |
| Preset     | `preset: 'basic' \| 'full' \| 'notion'` | 默认 features + layout + toolbar |
| Appearance | `appearance` + `colorMode`              | 视觉皮肤与亮暗色                 |
| Overrides  | `features`                              | 显式关闭/开启能力                |

**Preview 不是特殊分支**：`mode=preview` 仅使 `chromePolicy.showEditChrome=false` 且 `editable=false`；扩展注册集合不因 phase 变化。

### Preset 默认能力映射（`resolveEditorProfile` 核心逻辑）

`features` prop 为 Overrides 层，与 Preset 默认值**合并**（Overrides 优先）。各 Preset 的默认 feature 集合：

| feature         | basic | full | notion | 说明                                           |
| --------------- | :---: | :--: | :----: | ---------------------------------------------- |
| `table`         |  ❌   |  ✅  |   ✅   | **Breaking**：旧 basic 默认 ✅，重构后默认关闭 |
| `image`         |  ✅   |  ✅  |   ✅   |                                                |
| `video`         |  ❌   |  ✅  |   ✅   | **Breaking**：旧 basic 默认 ✅，重构后默认关闭 |
| `math`          |  ❌   |  ✅  |   ✅   |                                                |
| `ai`            |  ❌   |  ❌  |   ✅   | full/basic 需显式 Overrides；notion 默认开启   |
| `formatPainter` |  ❌   |  ✅  |   ❌   | notion 不对齐 Notion 产品，保持关闭            |
| `outline`       |  ❌   |  ✅  |   ✅   |                                                |
| `searchReplace` |  ❌   |  ✅  |   ✅   |                                                |
| `officePaste`   |  ❌   |  ✅  |   ✅   |                                                |
| `slashCommand`  |  ❌   |  ❌  |   ✅   | notion preset 核心体验                         |
| `dragHandle`    |  ❌   |  ❌  |   ✅   | notion preset 核心体验                         |

> **实施要求**：`resolveEditorProfile` 中的 Preset 默认值以此表为准，禁止在其他地方散落 preset 判断。Overrides 中值为 `true` 开启、`false` 强制关闭（即使 preset 默认开启也关闭）、`undefined` 继承 preset 默认。
>
> **Breaking 声明**：旧版 `basic` preset 默认开启 `table` / `video`；重构后 `basic` 收紧为"最简编辑器"，仅保留 image。集成方若需保留旧行为，必须显式传 `:features="{ table: true, video: true }"`。此变更须列入 `CHANGELOG.md` "BREAKING CHANGES" 顶部。

### `mergeFeatures` 规范实现（Normative）

`{ ...preset, ...overrides }` spread 会让 `overrides[key] = undefined` **覆盖** preset 的值，与"undefined 继承"承诺不符。必须使用下列规范实现：

```ts
// runtime/mergeFeatures.ts（由 resolveEditorProfile 调用，并从主入口导出）
export function mergeFeatures(
  preset: Required<FeatureConfig>,
  overrides?: FeatureConfig,
): Required<FeatureConfig> {
  if (!overrides) return { ...preset };
  const merged = { ...preset };
  for (const key of Object.keys(overrides) as Array<keyof FeatureConfig>) {
    const v = overrides[key];
    if (v !== undefined) merged[key] = v; // undefined 不覆盖
  }
  return merged;
}
```

**禁止**在 `resolveEditorProfile` 以外的地方再写 feature 合并逻辑。

---

## ChromePolicy

`resolveChromePolicy(input)` 是唯一 Chrome 显隐来源。Shell 模板**只读 chromePolicy**，禁止出现 `isPreviewMode` 或 `mode === 'preview'`。

```ts
// 完整签名（实现对齐 src/core/runtime/resolveChromePolicy.ts）：
resolveChromePolicy(input: ResolveChromePolicyInput): ResolvedChromePolicy

interface ResolveChromePolicyInput {
  profile: EditorRuntimeProfile;
  layout: PresetLayout;
  gates: ExtensionGates;
  uiFlags: UiFlags;
  host: EditorShellHost;
  showInlineToolbar?: boolean;
}
```

> **设计决策：`outlinePanelExpanded` 不进 chromePolicy。**
> 原因：chromePolicy 的语义是"由 props 推导的显隐策略"，是纯函数输出。`outlinePanelExpanded` 是用户 uiState，属于运行时可变状态；若混入 chromePolicy，每次用户展开/收起大纲都会使整个 chromePolicy 引用失效，触发不必要的子组件重渲。
> **大纲展开状态由 `provideOutlinePanel` 持有，模板直接读取 `outlinePanel.expanded.value`，与 chromePolicy 完全解耦。**

| 字段                     | edit                 | preview |
| ------------------------ | -------------------- | ------- |
| `showEditChrome`         | true                 | false   |
| `showHeader`             | layout.header        | false   |
| `showFooter`             | layout.footer        | false   |
| `showOutlineRail`        | `gates.outline`      | false   |
| `showContextualToolbars` | uiFlags              | false   |
| `showBlockPicker`        | slash \|\| drag      | false   |
| `showStatusHints`        | layout.shortcutHints | false   |

> **大纲两层语义**：`showOutlineRail` 决定**容器是否渲染**（gates 与 phase 决定），`outlinePanel.expanded` 决定**面板是否展开**（用户 uiState，由 `provideOutlinePanel` 持有）。
>
> **`outlinePanelExpanded` 默认值**：v0.1.1 起默认 `false`（outline gate 开启时面板默认收起）。宿主可通过 `:default-outline-expanded="true"` 恢复初始展开；该 prop 由 `EditorShell` 传入 `provideOutlinePanel(defaultOutlineExpanded ?? false)`，**不进 chromePolicy**、**不触发 session rebuild**。

### ChromePolicy 的 host 区分（discriminated union）

`ResolvedChromePolicy` 是 Full 与 Inline 两套 chrome 字段的并集，但 `showOutlineRail`、`showBlockPicker`、`showStatusHints` 在 inline host 下永远 `false`，冗余字段易误用。规范实现：

```ts
interface BaseChromePolicy {
  host: EditorShellHost;
  showEditChrome: boolean;
}

interface FullChromePolicy extends BaseChromePolicy {
  host: "full";
  showHeader: boolean;
  showFooter: boolean;
  showOutlineRail: boolean;
  showContextualToolbars: boolean;
  showBlockPicker: boolean;
  showStatusHints: boolean;
}

interface InlineChromePolicy extends BaseChromePolicy {
  host: "inline";
  showInlineToolbar: boolean;
  showLinkBubble: boolean;
  showImageToolbar: boolean;
  showMentionMenu: boolean;
  showCharacterCount: boolean;
}

export type ResolvedChromePolicy = FullChromePolicy | InlineChromePolicy;
```

Shell 模板通过 `policy.host === 'full'` narrowing 后才能访问 host-specific 字段，编译器锁死"Inline 模板不得引用 `showOutlineRail`"。

---

## ExtensionTier 与 Phase 策略

能力在 Registry 中标注 tier，决定注册与 phase 行为：

| Tier            | 示例                                   | 注册            | Phase                                                            |
| --------------- | -------------------------------------- | --------------- | ---------------------------------------------------------------- |
| `core`          | StarterKit、Link、Placeholder          | gate 开即注册   | 无影响                                                           |
| `content`       | Image、Video、Table、Math、OfficePaste | gate 开即注册   | preview 仍展示                                                   |
| `interaction`   | DragHandle、Slash、FormatPainter       | gate 开即注册   | 不卸载；由 `buildExtensions` **统一**注入 `withTransactionGuard` |
| `auxiliary`     | SearchReplace                          | gate 开即注册   | 扩展自身在 plugin `view.update` 检测 editable 变化并自清状态     |
| `chromeCoupled` | Outline                                | gate + 宿主 ctx | 无影响                                                           |

> **OfficePaste 归 `content` tier**：OfficePaste 是 paste pipeline 扩展，不依赖 chrome 渲染，paste 行为与 phase 无关；宿主回调通过 `ctx.officePaste` 注入（不进 sessionKey）。`chromeCoupled` 仅保留真正依赖滚动容器等外部宿主 ctx 的扩展（如 Outline）。

#### interaction 扩展的统一守卫

`interaction` tier 扩展在 preview 下需要两类守卫**协同**工作（不是"双保险"，是**不同抽象层的分工**）：

| 层       | 机制                                                                                    | 作用                                               |
| -------- | --------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 事件入口 | 短路：registry 回调用 `ctx.isEditable.value`，插件内部的 DOM handler 用 `view.editable` | UX：拖拽 ghost / 光标提示根本不出现                |
| 事务兜底 | `filterTransaction` 拦截 `docChanged` 事务                                              | 正确性：防止任何代码路径（含程序化命令）绕过事件层 |

> **两个可编辑标志是同一个真相源。** `ctx.isEditable` 是 Shell 从 `profile.mode` 推导的 `computed`，
> `view.editable` 是 `editor.setEditable()` 写进 view 的实时值，而 `setEditable` 只由
> `applyPhaseTransition` 调用（不变量 9）。选哪个取决于取值处能拿到什么：
> registry 里配置回调时只有 `ctx`，插件的 `view.update` / `handleDOMEvents` 里天然有 `view`。

> **澄清**：DragHandle / SlashCommand 完成操作时**也会**派发 docChanged 事务（节点移动、块插入），事务守卫并非"无效"，而是 UX 较差（用户看到 ghost 但松手被吞）；事件入口短路负责 UX，事务守卫负责正确性。两层都不可省。

**事务兜底实现**（`capabilities/transactionGuard.ts`，由 `buildExtensions` 对 `interaction` tier 调用）：

```ts
// capabilities/transactionGuard.ts
import { Plugin } from "@tiptap/pm/state";

/**
 * 标记给程序化派发的 tr，用于绕过守卫（如 ContentAdapter.setContent、phase 切换内部命令）。
 * 必须使用带命名空间前缀的字符串常量（不能用 Symbol，原因见不变量 #36）。
 */
export const BYPASS_GUARD_META = "yaniv:bypassGuard";

/**
 * `isEditable` 由 buildExtensions 以**闭包参数**传入，而不是从 `this.editor` 读：
 * Tiptap 在 addProseMirrorPlugins 阶段对 `this.editor` 的绑定时序在不同版本下不稳定。
 */
function withTransactionGuard(ext: Extension, isEditable: Readonly<Ref<boolean>>): Extension {
  return ext.extend({
    addProseMirrorPlugins() {
      // 被包装扩展自身的插件必须保留
      const self = this as { parent?: () => Plugin[] };
      const parent = self.parent?.() ?? [];
      return [
        ...parent,
        new Plugin({
          filterTransaction: (tr) => {
            if (!tr.docChanged) return true; // 只读 tr 放行（选区、装饰）
            if (tr.getMeta(BYPASS_GUARD_META)) return true;
            return isEditable.value; // ← 走外部 Ref，不依赖 this.editor
          },
        }),
      ];
    },
  });
}
```

> **Tiptap 版本约束**：本方案要求 Tiptap ≥ 3.0.0，并以"`this.editor` 在 `addProseMirrorPlugins` 中可能为 undefined"为前置假设；故所有跨阶段需要的引用一律通过 `ctx.*` 外部注入，不依赖 `this.editor`。

**事件入口守卫**：

```ts
// BuildExtensionsCtx 提供响应式标志：
interface BuildExtensionsCtx {
  isEditable: Readonly<Ref<boolean>>;
  // ...
}

// registry 侧示例（与实现一致）：回调里只有 ctx，用 ctx.isEditable
extensions: async (ctx) => [
  DragHandleExtension.configure({
    onOpenInsertMenu: (context) => {
      if (!ctx.isEditable.value) return;
      ctx.blockMenuHost.openInsert(context);
    },
    onCloseInsertMenu: () => ctx.blockMenuHost.hide(),
  }),
];

// 扩展内部示例（DragHandleExtension 的 dragstart handler）：这里有 view，直接读 view.editable
handle.addEventListener("dragstart", (event) => {
  if (!view.editable || !currentTarget || !event.dataTransfer) return;
  // ... 正常逻辑
});
```

`interaction` tier 扩展**禁止**用第三条判断可编辑性的路径（自建标志位、读 props、缓存快照等）：
要么 `ctx.isEditable`，要么 `view.editable`，二者背后都是 `applyPhaseTransition` 一处写入。
无论事件入口怎么写，`withTransactionGuard` 都由 `buildExtensions` 统一包上，不需要扩展自己处理。

```ts
// 对所有 interaction tier 能力应用事务守卫（extensions() 允许返回 Promise，必须 await）
const exts = await cap.extensions(ctx);
if (cap.tier === "interaction") {
  result.push(...exts.map((ext) => withTransactionGuard(ext, ctx.isEditable)));
} else {
  result.push(...exts);
}
```

> **`BYPASS_GUARD_META` 调用方约定**（以下场景的事务必须打 meta，否则 preview 下会被守卫拦掉）：
>
> - `ContentAdapter` 内部所有 raw dispatch：必须用 `tr.setMeta(BYPASS_GUARD_META, true)`
> - `applyPhaseTransition` 切换过程中由 Session 层主动派发的命令
> - 外部 `initialContent` 受控回写路径
>
> 宿主业务代码通过 `editor.commands.*` 触发的事务**不打 meta**，因业务命令在 preview 下本就应被拦截。

#### Phase 切换机制与 ContentAdapter 的 raw dispatch（关键修订）

**A1 修订 — ContentAdapter 必须走 raw transaction**：

Tiptap 的 `editor.commands.setContent(...)` 走 CommandManager 链，上层无法为其插入 `BYPASS_GUARD_META`。在 preview 模式下调用 `commands.setContent` 会被 `withTransactionGuard` 静默吞掉，受控回写失效。

`ContentAdapter` 必须绕过 commands，直接构造 raw transaction：

```ts
// core/session/contentAdapter.ts
import { BYPASS_GUARD_META } from "@/capabilities/transactionGuard";
// 主入口 re-export：import { BYPASS_GUARD_META } from "@yanivjs/yaniv-editor"

export interface SetContentOptions {
  /** 受控回写默认不进 undo 栈；宿主显式传 true 才记录历史 */
  addToHistory?: boolean;
  /** 受控回写默认 source='external'，订阅方可借此区分用户输入与外部回写 */
  source?: "external" | "phase" | "session-rebuild";
}

function setContent(
  editor: Editor,
  content: JSONContent | string,
  options: SetContentOptions = {},
): void {
  const view = editor.view;

  // JSON 路径先 adaptJsonToSchema，再 nodeFromJSON；HTML 走 DOMParser
  const doc = parseContentToDoc(content, view.state.schema);

  const tr = view.state.tr
    .setMeta(BYPASS_GUARD_META, true) // ← 必须打 meta（带命名空间字符串，见不变量 #36）
    .setMeta("addToHistory", options.addToHistory ?? false) // ← 默认 false，caller 可显式覆盖
    .setMeta("yaniv:source", options.source ?? "external")
    .replaceWith(0, view.state.doc.content.size, doc.content);

  view.dispatch(tr);
}
```

**所有通过 ContentAdapter 的路径均走此函数，禁止在 ContentAdapter 中出现 `editor.commands.setContent`。**

#### 受控 `content`（`doc.eq` 语义短路）与非受控 `initialContent` 协调契约（Normative）

Full（默认固定 `contentFormat="json"`，可选实例级固定 `"html"`）与 Inline（固定 `"html"`）共用 `useControlledContent`：

1. **受控与清空显式区分**：`content === undefined` 为非受控模式（使用 `initialContent`）；`content === ""` 为显式受控清空为空段落文档；运行期禁止动态篡改实例 `contentFormat`（违者发出 `@content-error` 诊断且绝不静默清空已有文档）。
2. **`areDocsSemanticallyEqual` 零事务语义短路**：外部受控值解析为目标 `ProseMirrorNode` 后，先与当前 `editor.state.doc` 做结构深度等价对比（快路径 `currentDoc.eq(targetDoc)`，慢路径仅豁免 `UniqueID` 在无 `id` 的 `heading` 上自动生成的锚点 UUID）。语义等价时**零事务直接返回（不 `dispatch`、不重置光标、不清 Undo 历史、不回声 emit）**。
3. **外部修订事务与回声抑制**：语义确实变更时，经 `ContentAdapter.setParsedDoc` 派发携带单调递增 `EXTERNAL_CONTENT_META`（`{ source: "external", revision, generation }`）与 `attachHistoryReset` 的替换事务（若 `UniqueID` 等扩展在 `appendTransaction` 中追加了派生属性事务，立即补派零文档变更的纯 meta 事务清空残余 Undo 栈，严守不变量 #47）；`editor.on("update")` 识别 `EXTERNAL_CONTENT_META` 或 `__uniqueIDTransaction` 直接抑制回声。
4. **IME 合成期缓冲与代际保护**：中文输入法 `composing` 期间暂存外部受控修订并记录会话 `generation`，待 `compositionend` 且 `view.composing` 复位后应用最新受控值；一旦发生 Session 重建或 `content` 切回 `undefined`，立即清空陈旧 IME 缓冲。
5. **按需惰性 HTML 序列化**：Full 编辑器仅在 `contentFormat === "html"` 或宿主显式监听了 `@update-html` 时才调用 `editor.getHTML()`。

**A2 修订 — phase 切换顺序：emit 先，setEditable 后**：

切到 preview 时，订阅方的清理命令（如 `cancelFormatPainting`、`setSearchReplaceTerm("")`）在 `editable=true` 状态下执行，才不会被守卫拦截。反之，切回 edit 时先 setEditable 再 emit。顺序本身已实现（见 `session/applyPhaseTransition.ts`），当前只是还没有订阅方利用它。

```ts
// Session 层 —— applyPhaseTransition（与实现逐字对齐）
function applyPhaseTransition(
  editor: Editor,
  prevPhase: EditorPhase | null, // null 表示首次同步
  nextPhase: EditorPhase,
  emitter: PhaseChangeEmitter,
  reason: "mode-change" | "ready" = "mode-change",
): void {
  if (nextPhase === "preview") {
    // ① 先派发清理事件（此时 editable=true，清理命令不被守卫拦截）
    emitter.emit({ from: prevPhase, to: nextPhase, editor, reason });
    // ② 再关闭编辑
    editor.setEditable(false);
  } else {
    // ① 先开启编辑
    editor.setEditable(true);
    // ② 再通知订阅方（初始化逻辑在 editable=true 时执行）
    emitter.emit({ from: prevPhase, to: nextPhase, editor, reason });
  }
}
```

> **规则**：**edit → preview 切换链路：先 emit，再 `setEditable(false)`；preview → edit 链路：先 `setEditable(true)`，再 emit。** 订阅方一律假设在 editable 允许时刻执行自身命令。

#### Session 未 ready 时的 phase 切换 buffer（关键修订）

`applyPhaseTransition` 直接操作 `editor`，但 sessionStatus 状态机里 `ready → loading` 期间 `editor.value === null`。若用户同时翻 `preset`（触发 rebuild）和 `mode`（触发 phase 切换），phase watcher 进入时 editor 为 null，直接调 `editor.setEditable` 会 NPE。

**规范**：Session 层持有 `pendingPhase: EditorPhase | null` 状态字段，phase 切换链路统一走 `requestPhaseTransition(nextPhase)`，由 Session 内部根据 `editor.value` 是否就绪决定立即执行还是 buffer：

```ts
// useEditorSession 内部
let lastAppliedPhase: EditorPhase | null = null;
let pendingPhase: EditorPhase | null = null;

function requestPhaseTransition(nextPhase: EditorPhase): void {
  if (!editor.value || status.value !== 'ready') {
    pendingPhase = nextPhase;                                      // ← buffer，等 rebuild 完成 flush
    return;
  }
  applyPhaseTransition(editor.value, lastAppliedPhase ?? nextPhase, nextPhase, phaseEmitter);
  lastAppliedPhase = nextPhase;
}

// rebuild 成功后统一 flush 初始 phase + 可能 buffer 的 pending phase
async function rebuild() {
  // ... 创建 editor ...
  editor.value = new Editor({ ... editable: profile.value.mode === 'edit', ... });
  status.value = 'ready';

  // 用 profile.mode 作初始 phase 基线（mode=preview 初始挂载也走这条）
  const targetPhase = pendingPhase ?? profile.value.mode;
  pendingPhase = null;
  if (lastAppliedPhase !== targetPhase) {
    applyPhaseTransition(editor.value, lastAppliedPhase ?? targetPhase, targetPhase, phaseEmitter);
    lastAppliedPhase = targetPhase;
  } else {
    // 即使 phase 不变也派发一次 "ready" 事件，让 auxiliary 扩展自洽初始化
    phaseEmitter.emit({ from: null, to: targetPhase, editor: editor.value, reason: 'ready' });
  }
}

// watch 入口：profile.mode 变化只调 requestPhaseTransition，不直接操作 editor
watch(() => profile.value.mode, (mode) => requestPhaseTransition(mode));
```

**`PhaseChangeEvent` 类型扩充**：

```ts
interface PhaseChangeEvent {
  from: EditorPhase | null; // null 表示首次 ready emit
  to: EditorPhase;
  editor: Editor;
  /** 触发原因：'mode-change' | 'ready'（session rebuild 后初始同步） */
  reason: "mode-change" | "ready";
}
```

> **规则**：
>
> - 订阅方禁止假设 `event.from` 一定非 null；`reason === 'ready'` 表示这是 session 重建后的首次同步，订阅方应做 idempotent 初始化（而非 `clearSearch` 这种破坏性清理）。
> - Phase 切换链路一律走 `requestPhaseTransition`，**禁止** Shell 层直接调用 `editor.setEditable`。

```ts
// Shell 层（EditorShell）订阅 —— 当前代码中唯一的订阅方：
const offPhaseChange = onPhaseChange(({ to, reason }) => {
  if (reason === "ready") return; // 首次 ready 不需要 hide
  if (to === "preview") blockMenuHost.hide();
});
```

`onPhaseChange` 注册接口由 `useEditorSession` 暴露，通过 provide/inject 传递给各订阅方。

> **状态清理归属：扩展自身，而非外部订阅。**
> `SearchReplace` / `FormatPainter` 的搜索词、命中集合、格式刷激活态与光标样式都归各自扩展所有，
> 因此复位也在扩展内部完成：其 ProseMirror plugin 的 `view.update` 检测 `view.editable`
> 由 `true` 变为 `false` 时执行清理。
>
> 这样做而非让 Shell 订阅 `onPhaseChange` 逐个调命令，有三个好处：
> ① Shell 不需要知道具体有哪些扩展（避免层次污染）；
> ② 自定义 Shell / 直接用 `buildExtensions` 的集成方同样受益；
> ③ 顶栏在 preview 下被 `v-if` 卸载时不会走面板的 onClose，外部订阅本就容易漏。
>
> `applyPhaseTransition` 的「先 emit 再 setEditable」顺序仍然保留，供需要在 editable
> 尚为 true 时执行命令的订阅方使用；目前 Shell 的订阅只做 `blockMenuHost.hide()`。

**生命周期规范**：

```ts
// onPhaseChange 返回 off 函数；订阅在 EditorShell 整个生命周期内持久有效，
// 不随 session 重建（sessionKey 变化）失效。
const offPhaseChange = onPhaseChange(({ to, editor }) => { ... });

// 调用方必须在 onBeforeUnmount 中取消订阅，防止内存泄漏：
onBeforeUnmount(() => offPhaseChange());
```

规则：

1. 订阅时机：在 `setup()` 或 `onMounted` 中注册均可，session 尚未 ready 时注册的订阅会在首次 phase 切换时触发
2. session 重建（sessionKey 变化）**不会**使订阅失效，无需重新注册
3. **必须调用 `off` 函数**取消订阅；composable 内部通过 `onBeforeUnmount` 自动注册 off 是推荐写法

| 触发                | Session 层动作                             | 各层钩子响应                                    |
| ------------------- | ------------------------------------------ | ----------------------------------------------- |
| edit → preview      | emit `phase:change` → `setEditable(false)` | Shell hide blockMenu；扩展经 `view.update` 自清 |
| preview → edit      | `setEditable(true)` → emit `phase:change`  | —                                               |
| sessionKey 变化     | destroy → 快照 → create                    | —                                               |
| 外部 initialContent | 签名去重 → ContentAdapter.setContent       | —                                               |

---

## Session 与 sessionKey

### sessionKey 包含

- **Full & Inline 统一**：`version: 1`、`host`、`locale`、由 `resolveEnabledCapabilities` 产出的 `capIds` 列表、排序后的 `enabledGates` 列表、各已启用能力的 `schemaSignatures`、以及由 `normalizeExtraExtensionsSignature` 提取的 `extraExtensions` 结构化稳定签名（描述符 `{ kind: "descriptor", key, revision }` 或裸扩展 `{ kind: "raw", name }`），经 `stableJsonStringify` 确定性 JSON 序列化（杜绝分隔符注入碰撞）。

### sessionKey 不包含

- phase、appearance、colorMode、`zIndexBase`、`defaultOutlineExpanded`
- 受控内容 `:content` 回写
- `placeholder`、`maxLength`、`showCharacterCount`、`mentionItems`、upload / gallery / templates / aiConfig 等动态运行期配置（均由常驻插件或 getter 现取，0 Session 重建）
- 双宿主安全 `editorProps`（`SafeHostEditorProps`）：核心布局 `class` 深合并保留，DOM 属性通过 `view.setProps` 响应式刷新，事件钩子由队尾 `HostEditorPropsBridge` 动态后置委托并自动驱动 `ensureListeners` 补绑，**零 Session 重建**

### sessionKey 签名计算规范（Normative）

`computeSessionKey` 与 `buildExtensions` 共用同一纯函数 `resolveEnabledCapabilities(host, profile.gates, capabilities)`，确保签名变化集合与实际注册扩展集合 1:1 严格对齐：

```ts
// core/runtime/computeSessionKey.ts
export function computeSessionKey(
  profile: EditorRuntimeProfile,
  host: EditorShellHost,
  locale: LocaleCode,
  capabilities: ReadonlyArray<CapabilityDefinition>,
  extraInput?: SessionKeyExtraInput,
): string {
  const enabledCaps = resolveEnabledCapabilities(host, profile.gates, capabilities);
  const capIds = enabledCaps.map((c) => c.id);
  const enabledGates = Object.entries(profile.gates)
    .filter(([, v]) => v === true)
    .map(([k]) => k)
    .sort();
  const schemaSignatures = enabledCaps
    .map((c) => c.schemaSignature?.(profile, host) ?? "")
    .filter(Boolean);

  return stableJsonStringify({
    v: 1,
    host,
    locale,
    capIds,
    enabledGates,
    schemaSignatures,
    extra: normalizeExtraExtensionsSignature(extraInput?.extraExtensions),
    ...(extraInput?.legacyRuntimeTag ? { tag: extraInput.legacyRuntimeTag } : {}),
  });
}
```

**Capability 类型声明（Normative）**：

```ts
interface CapabilityDefinition {
  id: string;
  /** 显式声明支持的宿主表面（取代 `id.startsWith("inline-")` 前缀耦合） */
  hosts: ReadonlyArray<EditorShellHost>;
  /** `"ui-only"` 仅驱动工具栏显隐（如 `inline-emoji`），不向 ProseMirror 注册空扩展 */
  kind?: "extension" | "ui-only";
  tier: ExtensionTier;
  order: number;
  featureKey?: keyof FeatureConfig;
  /** 影响 ProseMirror schema 的因子，变化时触发 session rebuild */
  schemaSignature?: (profile: EditorRuntimeProfile, host: EditorShellHost) => string;
  extensions: (ctx: BuildExtensionsCtx) => AnyExtension[] | Promise<AnyExtension[]>;
  fullToolbarSlugs?: string[];
  inlineToolbarSlugs?: ReadonlyArray<string>;
  /** Inline host 下始终注册（如 `inline-starter`） */
  inlineAlways?: boolean;
}
```

### 异步与竞态

`buildExtensions` 为 async（如 math 懒加载）。`useEditorSession` 使用 generation 计数：过期 async 结果 discard，不赋值 editor。暴露 `sessionStatus: 'idle' | 'loading' | 'ready' | 'error'` 与 `retrySession()`。

#### generation 计数的双重职责

generation 同时承担两个角色，必须显式区分：

1. **rebuild 串行化**：同一组件内 sessionKey 连续变化时，每次 +1；async resolve 后比对 generation，stale 结果 discard。
2. **销毁标志**：`onScopeDispose`（effect scope 停止，早于 DOM 移除）时 generation +1 **并设置 `disposed = true`**。任何 in-flight 的 `buildExtensions` resolve 后必须先检查 `disposed`，若为 true 立即 return，**绝不允许创建孤儿 editor**。

```ts
// useEditorSession 伪代码（A3 修订：含 content 快照步骤）
let generation = 0;
let disposed = false;
let contentSnapshot: JSONContent | null = null;

async function rebuild() {
  const myGen = ++generation;
  status.value = 'loading';

  const extensions = await buildExtensions(host, ctx);
  if (disposed || myGen !== generation) return;  // ← 双重检查

  // 使用快照内容（sessionKey 变化前已在 pre flush 阶段快照），并按新 schema 清洗
  const initialContent = ContentAdapter.prepareEditorContent(contentSnapshot ?? EMPTY_DOC, extensions);
  contentSnapshot = null;  // 消费后清空

  editor.value = new Editor({ editable: profile.value.mode === 'edit', extensions, content: initialContent, ... });
  status.value = 'ready';
  // 失败分支：写 sessionError + status='error' + editor=null（同样先过 disposed/generation 双重检查）
}

// sessionKey 变化时的处理（快照同步完成，destroy 延后到 nextTick）
watch(sessionKey, async (newKey, oldKey) => {
  if (!oldKey || !newKey || newKey === oldKey) return;

  // ① 同步快照内容（editor 尚未 destroy；getJSON/getHTML 是纯读取，零副作用）
  //    full 存 JSON（属性更完整），inline 存 HTML
  if (editor.value) {
    contentSnapshot = host === 'inline' ? editor.value.getHTML() : editor.value.getJSON();
  }

  // ② 先切断引用并进 loading，等一次 nextTick 让 EditorContent 先卸载，
  //    再 destroy —— 避免在子组件仍持有旧 view 时解绑 DOM
  const oldEditor = editor.value;
  editor.value = null;
  status.value = 'loading';
  await nextTick();
  if (disposed) return;
  oldEditor?.destroy();

  // ③ 异步 rebuild
  void rebuild();
});   // flush 用 Vue 默认的 'pre'

onScopeDispose(() => {
  disposed = true;
  generation += 1;        // 让任何 in-flight resolve 都失效
  editor.value?.destroy();
  editor.value = null;
  status.value = 'idle';
  phaseHandlers.clear();
});
```

> **A3 修订说明**：sessionKey 变化时必须在 destroy 之前调用 `editor.getJSON()` / `getHTML()` 做快照，否则 destroy 后无法取得内容。快照在 watch 回调的**同步部分**完成，早于 `await nextTick()` 与任何 async 操作；destroy 本身则被推迟到 nextTick 之后。
>
> **`flush: 'pre'` 而非 `'sync'` 的取舍**：
>
> - `flush: 'sync'` 会让 watcher 在 reactive setter 同步阶段触发，期间执行 `editor.destroy()` 这种非纯副作用会破坏 Vue 调度顺序，并使其他还在执行的 watcher / setup 看到 `editor === null` 但 props 已变化的中间态；
> - `flush: 'pre'`（Vue 3 默认值）在组件更新前异步触发，已经早于 EditorContent 子组件 unmount 看到 `editor.value === null` 的 patch，足以保证 `getJSON()` 在旧 editor 还可读时执行；
> - 唯一前置约束：sessionKey 变化的 watcher 回调内**禁止再写其他 reactive ref**（避免循环触发）；快照只取、不派发。
>
> **关闭某 capability 时（如关闭 table），JSON 快照中的未知节点由 `adaptJsonToSchema` 剥离结构并提升子内容（单元格文本保留为段落），不是整段内容消失。**此行为须列入 `CHANGELOG.md`。

#### sessionStatus 状态机

| from      | event             | to        | editor.value                                                    |
| --------- | ----------------- | --------- | --------------------------------------------------------------- |
| `idle`    | mount             | `loading` | `null`                                                          |
| `loading` | build success     | `ready`   | new Editor                                                      |
| `loading` | build fail        | `error`   | `null`                                                          |
| `ready`   | sessionKey change | `loading` | `null`（先快照→置 null→nextTick→destroy，与 skeleton 占位配合） |
| `error`   | `retrySession()`  | `loading` | `null`                                                          |
| 任意      | unmount           | `idle`    | `null`（disposed=true）                                         |

> sessionKey 变化时**先快照→destroy 旧 editor → 进 loading → skeleton 占位 → ready**，不保留旧 editor 做"无缝切换"（避免新旧扩展 schema 冲突 + 内存峰值）。

#### sessionStatus: 'loading' 期间的 UI 策略

sessionKey 变化触发 destroy → rebuild，此期间 `editor = null`，禁止用 `v-if="editor && ..."` 直接卸载 Chrome 组件（会产生白屏闪烁）。**唯一允许使用 `v-show` 的场景**：

```vue
<!-- EditorShell 模板 -->
<div v-show="sessionStatus !== 'loading'" class="yaniv-editor__chrome">
  <EditorEditChrome v-if="chromePolicy.showEditChrome" />
  <!-- ... -->
</div>
<!--
  loading 期间显示占位。注意：`.yaniv-editor__skeleton` / `.yaniv-editor__error`
  目前**没有任何库内样式**，只是带 class 的纯文本节点；需要「与编辑区等高、避免布局抖动」
  的宿主请自行给这两个 class 写样式。
-->
<div v-if="sessionStatus === 'loading'" class="yaniv-editor__skeleton">正在加载编辑器...</div>
<div v-if="sessionStatus === 'error'" class="yaniv-editor__error">
  {{ sessionError }} <button type="button" @click="retrySession">重试</button>
</div>
```

`retrySession()` 语义：重新执行完整的 `buildExtensions` → create 流程，不复用上次扩展列表。`error` 状态下暴露 `sessionError: string | null` 供宿主展示失败原因；连续失败不做退避（调用方负责限速）。

### Teardown 顺序

**`editor.destroy()` 必须在组件 DOM 仍存在时调用**，不得放入 `onUnmounted`。实现里 `useEditorSession` 用 `onScopeDispose` 注册销毁逻辑（组件 effect scope 停止时触发，DOM 仍可访问），效果等价且不要求 composable 一定在 `setup()` 顶层的组件上下文里使用。原因：ProseMirror/Tiptap 的 `destroy()` 需要 unmount 各 NodeView 实例（NodeView 要访问自身 DOM 节点、解绑事件监听器）；`onUnmounted` 触发时 Vue 已将组件 DOM 从页面移除，此时调用 `destroy()` 会触发 `Cannot read properties of null` 报错并造成事件监听器泄漏。

正确顺序（均在 `onBeforeUnmount` 阶段，DOM 仍在）：

1. **Session（`onScopeDispose`，同步）**：
   - `disposed = true` + `generation += 1` — 让任何 in-flight `buildExtensions` resolve 失效
   - `editor.destroy()` — 同步，ProseMirror 解绑 DOM 事件
   - `editor = null` — 同步，切断 provide 引用
   - `status = 'idle'`、`phaseHandlers.clear()`

2. **Shell（`onBeforeUnmount`，同步）**：
   - 调用 `offPhaseChange()` 取消 `onPhaseChange` 订阅
   - `useYanivAiConfig` 内部的 `onBeforeUnmount` 归还 `setHostAiConfig(null, owner)`（owner 隔离，不会误清其他实例）
   - Appearance composable 的所有 listener / cleanup **在 composable 内部完成**，Shell 不需要任何手动 teardown 调用（见 Appearance 章节）

> Session 的 `useEditorSession` composable 通过 `onScopeDispose` 自动注册销毁逻辑，Shell 无需手动调用；两者通过 provide/inject 共享 `editor` ref，Shell 读到 `null` 即视为已销毁。`blockMenuHost.hide()` 由 `BlockPickerMenu` 自身的 `registerInstance(null)` 覆盖，Session 层不再重复调用。

---

## Provide / Inject 树

核心 context **必须挂在宿主壳层根（`useEditorKernel` / `FullEditorShell`）**，永不被 preview `v-if` 切掉：

```mermaid
flowchart TB
  YanivEditor["YanivEditor 根"] --> ai["useYanivAiConfig"]
  YanivEditor --> FullShell["FullEditorShell 根"]
  YanivInline["YanivInlineEditor 根"] --> InlineShell["InlineEditorShell 根"]
  FullShell --> Kernel["useEditorKernel (双宿主共享根级 Provide)"]
  InlineShell --> Kernel
  Kernel --> runtime["provideEditorRuntime"]
  Kernel --> editor["provideYanivEditor"]
  Kernel --> editorRoot["provideEditorRoot / provideOverlayPortal / provideSessionBlobRegistry"]
  Kernel --> appearance["useEditorAppearance (实例作用域)"]
  Kernel --> locale["provideEditorLocale"]
  FullShell --> blockHost["provideBlockMenuHost ← 仅 Full 根"]
  FullShell --> outline["provideOutlinePanel ← 仅 Full 根"]
  FullShell --> findReplace["provideFindReplacePanel ← 仅 Full 根"]
  FullShell --> EditChrome["EditorEditChrome — v-if chromePolicy.showEditChrome && editor"]
  FullShell --> Workspace["EditorWorkspace"]
  EditChrome --> BlockPicker["BlockPickerMenu.registerInstance()"]
```

BlockMenuHost：Shell 根 provide 接口；BlockPicker 在 mount 时 register，扩展通过 host 调用，**禁止** `blockPickerMenuRef`。

**BlockMenuHost 接口签名（Normative）**：

```ts
interface BlockMenuHost {
  /** BlockPickerMenu 在 mount 时调用，传入 null 时表示卸载 */
  registerInstance(instance: BlockMenuInstance | null): void;
  /** 触发斜杠命令激活 */
  activate(state: SlashCommandState): void;
  /** 触发 DragHandle + 插入菜单 */
  openInsert(context: BlockInsertContext): void;
  /** 隐藏菜单 */
  hide(): void;
  /** 更新斜杠命令查询词 */
  updateQuery(query: string): void;
}
```

当 `instance === null`（未注册或已卸载）时，host **不抛错**，但也不是一律 no-op：

- `activate` / `openInsert`：**缓冲最后一次请求**（`pendingOpen`），`registerInstance(inst)` 时立即补投。
  `BlockPickerMenu` 是 `defineAsyncComponent`，chunk 解析完成前实例为 null；若此时直接丢弃，
  用户敲下的第一个 `/` 或点的第一次 + 号就白费了。只保留最后一次——菜单是单例浮层，更早的请求已无意义。
- `hide`：清空缓冲，然后 no-op。
- `updateQuery`：no-op（不缓冲；补投的 `activate` 已携带最新 query）。

**BlockPicker 生命周期契约（Normative）**：

```ts
// BlockPickerMenu.vue
const host = inject(blockMenuHostKey)!;
onMounted(() => host.registerInstance(api));
onBeforeUnmount(() => host.registerInstance(null));
```

`registerInstance(null)` 必须在 `onBeforeUnmount` 阶段调用——`v-if="chromePolicy.showBlockPicker"` 切换为 false 时 Vue 会卸载 BlockPicker，此时若不主动 deregister，SlashCommand 扩展后续触发 `host.activate(...)` 会调到指向已卸载组件的旧 instance 引用，引发"action 触发但无菜单弹出"的隐形失效。

实施 grep（必须有命中）：

```bash
rg "host\.registerInstance\(null\)" src/components/tools/block-menu/
```

> **`provideOutlinePanel` 必须挂在 EditorShell 根**，不得沉入 `EditorWorkspace`。原因：大纲展开状态由其持有，preview 模式下 Workspace 内部组件可能不渲染，若 provide 在子树则 inject 返回 `undefined`。
>
> **`provideFindReplacePanel` 同理挂在根**：面板开关状态被 `FindReplaceDialog`（挂 `EditorEditChrome`，只看 `gates.searchReplace`）与 `FindReplaceButton`（挂顶栏，看 `toolbarConfig.searchReplace`）两个位置共享，二者的挂载条件并不相同。拆成一层 provide 才让「面板 + Ctrl/Cmd+F」不依赖顶栏——此前二者揉在一个组件里，隐藏顶栏的 `notion` preset 连快捷键都注册不上。

---

## Capability Registry

**唯一能力真相源**，替代：

- `resolveExtensionGates.ts`
- `resolveInlineExtensionGates`
- `editorCapabilityMap.ts`
- `coreExtensions.ts` / inline 独立 builder

每条 capability 定义：

```ts
{
  id: 'table',
  tier: 'content',
  order: 40,                    // ProseMirror 扩展顺序
  featureKey: 'table',
  schemaSignature: () => 'table',   // 影响 schema，变化需 rebuild
  extensions: (ctx) => [...],
  fullToolbarSlugs: ['table'],
  inlineToolbarSlugs: ['table'],
  chrome: ['tableToolbar'],
}
```

### `buildExtensions` 规范实现（Normative）

```ts
// capabilities/buildExtensions.ts
export async function buildExtensions(
  host: EditorShellHost,
  ctx: BuildExtensionsCtx,
): Promise<Extension[]> {
  const enabled = resolveEnabledCapabilities(host, ctx.gates, CAPABILITIES);

  const builtIn: Extension[] = [];
  for (const cap of enabled) {
    const resolved = (await cap.extensions(ctx)) as Extension[];
    if (cap.tier === "interaction") {
      builtIn.push(...resolved.map((ext) => withTransactionGuard(ext, ctx.isEditable)));
    } else {
      builtIn.push(...resolved);
    }
  }

  let result: Extension[] = builtIn;
  if (ctx.extraExtensions?.length) {
    const seenPluginKeys = new Set<string>();
    const probedBuiltIn = collectBuiltInPluginKeysProbe(builtIn, seenPluginKeys) as Extension[];
    const guardedExtras = resolveAndGuardExtraExtensions(
      ctx.extraExtensions,
      builtIn,
      ctx.isEditable,
      seenPluginKeys,
    ) as Extension[];
    result = [...probedBuiltIn, ...guardedExtras];
  }

  result.push(createReadonlyTransactionGuardExtension(ctx.isEditable));

  if (ctx.hostEditorProps) {
    result.push(
      HostEditorPropsBridge.configure({
        getHostProps: ctx.hostEditorProps,
        isEditable: ctx.isEditable,
      }),
    );
  }

  return result;
}
```

此函数同时服务 Full / Inline，通过 `host` 过滤 capability、通过 `tier` 决定是否包装守卫，**禁止在 Full / Inline 各自维护独立的扩展 builder**。

扩展实现（含自定义节点扩展如 `TableCellWithBackground`）放在 `extensions/`，禁止 `extensions/` import `@/components/`。

### Inline gates 推导规则（Normative）

Full 编辑器的 `gates: ExtensionGates` 由 `profile.features` 推导。**Inline 编辑器没有 `features` prop**，gates 来源是 `toolbar: InlineToolbarConfig` 配置。为避免在 Full / Inline 之间维护两套判断逻辑，统一在 Capability Registry 中声明 `inlineToolbarSlugs`，并由 `resolveInlineGates` 推导出 gate 对象：

```ts
interface CapabilityDefinition {
  // ...
  /** Full 编辑器下用 features[featureKey] 推导 gate；Inline 不使用 */
  featureKey?: keyof FeatureConfig;
  /**
   * Inline 编辑器下用 toolbar 的这些 slug 中任一为 true 时 gate 开启；Full 不使用。
   * 实现（`capabilities/types.ts`）里的声明类型是 `ReadonlyArray<string>`，
   * 但取值必须是 `InlineToolbarConfig` 的键——消费方 `resolveInlineGates` /
   * `resolveShowInlineToolbar` 都按该键去查 toolbar。
   */
  inlineToolbarSlugs?: ReadonlyArray<string>;
  // ...
}

// core/runtime/resolveInlineGates.ts
function resolveInlineGates(
  toolbar: InlineToolbarConfig,
  capabilities: ReadonlyArray<CapabilityDefinition>,
): ExtensionGates {
  const gates = {} as ExtensionGates & Record<string, boolean>;

  for (const cap of capabilities) {
    if (!cap.inlineToolbarSlugs?.length) continue; // 仅声明 inline slug 的 capability 参与

    // ① 每个 slug 自身也写成 gate key —— buildExtensions 的 inline 分支与
    //    inline-starter 内部（g.heading / g.list / g.textFormat ...）直接读它们
    for (const slug of cap.inlineToolbarSlugs) {
      gates[slug] = toolbar[slug as keyof InlineToolbarConfig] === true;
    }

    // ② capability 级 gate：任一 slug 为 true 即开启
    const enabled = cap.inlineToolbarSlugs.some(
      (slug) => toolbar[slug as keyof InlineToolbarConfig] === true,
    );
    if (cap.featureKey) {
      gates[cap.featureKey] = enabled;
    } else if (!cap.id.startsWith("inline-")) {
      // inline-* capability 不再额外写 id gate（其 slug gate 已足够）
      gates[cap.id] = enabled;
    }
  }

  return gates;
}
```

> 注意 ①：`buildExtensions` 的 inline 分支判断的是 `ctx.gates[slug]`（slug 级），不是 capability id；`inline-starter` 还会读 `gates.heading` / `gates.list` / `gates.textFormat` / `gates.undoRedo` 决定 StarterKit 内部子扩展开关。因此 slug 级 gate 是必需的，不能只写 capability 级。

**单一规则**：`gates[capability]` 在 Full 下由 `profile.features[featureKey]` 决定，在 Inline 下由 `toolbar[inlineToolbarSlugs].some(true)` 决定；除此之外**不得**存在第三种 gate 推导路径。`computeSessionKey` 接收的 profile 在 Inline 路径下应已经过 `resolveInlineGates` 写入 `profile.gates`，因此 `sessionKey` 计算逻辑保持 host 无关。

### `BuildExtensionsCtx` 中的 stale-closure 约定（B1 修订）

`BuildExtensionsCtx` 中所有可能在运行期变化（不进 sessionKey）的入参，**一律用 getter 函数包装**，避免扩展闭包持有旧引用：

```ts
// capabilities/types.ts（此处与实现逐字对齐：公共基础服务 + Full 专属可选扩展服务）
export interface BaseBuildExtensionsCtx {
  /** 当前实例的完整消息对象（静态快照，非响应式；locale 在 sessionKey 中，切换会 rebuild） */
  locale: TiptapLocale;
  /** 由 profile.features（Full）或 resolveInlineGates（Inline）推导 */
  gates: ExtensionGates;
  /** 响应式可编辑标志，interaction 扩展在 DOM 事件入口检查；withTransactionGuard 也消费它 */
  isEditable: Readonly<Ref<boolean>>;
  /** 媒体上传回调 — getter 模式，每次调用现取最新引用，避免 stale closure */
  upload?: {
    image: () => MediaUploadHandler | undefined;
    video?: () => MediaUploadHandler | undefined;
    maxImageBytes?: () => number | undefined;
    registerSessionBlobUrl?: (blobUrl: string) => void;
  };
  /** `@` 提及候选项 — getter 模式；返回 undefined / 空数组时展示本地化「无匹配结果」，严禁回退硬编码假数据 */
  mentionItems?: () => MentionItem[] | undefined;
  /** 实例级动态占位符 getter（免 Session 重建） */
  placeholder?: () => string | undefined;
  /** 实例级动态字素簇上限 getter（免 Session 重建） */
  maxLength?: () => number | undefined;
  onMaxLengthExceed?: (payload: MaxLengthExceedPayload) => void;
  /** 实例级 overlay portal 元素 getter（供统一图片上传管线挂载提示） */
  overlayPortal?: () => HTMLElement | null;
  /** 宿主安全 `editorProps` 动态 getter（由队尾 `HostEditorPropsBridge` 后置委托，免 Session 重建） */
  hostEditorProps?: () => SafeHostEditorProps | Record<string, unknown> | undefined;
  /** 兼容旧调用方的静态 inlinePlaceholder */
  inlinePlaceholder?: string;
  extraExtensions?: ReadonlyArray<ExtraExtensionEntry>;
}

/** Full 文档宿主专属的可选扩展服务（Inline 外部拼装无需手填假桩） */
export interface FullOnlyBuildExtensionsCtx {
  blockMenuHost?: BlockMenuHost;
  galleryImages?: () => GalleryImage[];
  officePaste?: {
    onPasteFromOfficeWithImages: () => (() => void) | undefined;
  };
  outline?: {
    scrollParent: () => HTMLElement | null;
    bindScrollParent: (el: HTMLElement | null) => void;
  };
  aiConfig?: () => YanivEditorAiConfig | undefined;
}

export interface BuildExtensionsCtx extends BaseBuildExtensionsCtx, FullOnlyBuildExtensionsCtx {}
```

> **约定**：
>
> - `ctx.locale` 是**静态快照**（非 Ref），在 sessionKey 时点冻结；locale 变化会触发 session rebuild，扩展将重新创建并获得新快照。
> - `ctx.upload.image()` / `ctx.galleryImages()` 等 getter 每次调用现取 `integrationProps` 最新值，不缓存。
> - **扩展内部禁止 `import { t } from "@/locales"`**，一律通过 `ctx.locale.xxx` 读取文案，保证多实例 locale 隔离。

扩展内部使用示例：

```ts
extensions: (ctx) => [
  YanivPlaceholder.configure({
    // 按节点类型返回不同占位；ctx.locale 是静态快照，直接读
    placeholder: ({ node }) =>
      node.type.name === "heading"
        ? ctx.locale.placeholder.heading
        : ctx.gates.slashCommand
          ? ctx.locale.placeholder.paragraphWithSlash
          : ctx.locale.placeholder.paragraph,
  }),
  DragHandleExtension.configure({
    // 实现里是 dot-path 解析（"dragMenu.deleteBlock" → ctx.locale.dragMenu.deleteBlock），
    // 查不到时原样返回 key
    getMenuLabel: (key: string) => resolveDotPath(ctx.locale, key),
    onOpenInsertMenu: (context) => {
      if (!ctx.isEditable.value) return; // ← 事件入口守卫
      ctx.blockMenuHost.openInsert(context);
    },
  }),
];
```

### Outline `scrollParent` 注入（实现对齐）

outline capability 定义在 `capabilities/registry.ts`（无独立 `outline.ts`）。Workspace 挂载前 `.document-container` 尚不可用，故采用 **getter + command 绑定** 混合策略：

```ts
// capabilities/registry.ts — outline capability（basic 默认关闭 → 必须动态 import）
{
  id: "outline",
  tier: "chromeCoupled",
  order: 60,
  featureKey: "outline",
  schemaSignature: () => "outline",
  fullToolbarSlugs: ["outline"],
  chrome: ["outlinePanel"],
  extensions: async (ctx) => {
    const [{ default: UniqueID }, { default: TableOfContents }, { createOutlineScrollParentBinder }] =
      await Promise.all([
        import("@tiptap/extension-unique-id"),
        import("@tiptap/extension-table-of-contents"),
        import("@/extensions/outlineScrollParentBinder"),
      ]);
    return [
      UniqueID.configure({ types: ["heading"] }),
      TableOfContents.configure({
        anchorTypes: ["heading"],
        // getter：bind 前 fallback 到 window，避免 null 导致 TOC 初始化失败
        scrollParent: () =>
          ctx.outline.scrollParent() ??
          (typeof window !== "undefined" ? window : (null as unknown as Window)),
      }),
      // 工厂函数：把 bindScrollParent 注入进去，暴露 bindOutlineScrollParent command
      createOutlineScrollParentBinder({ bindScrollParent: ctx.outline.bindScrollParent }),
    ];
  },
}
```

> **禁止**：在 outline 扩展 `configure` **求值阶段**直接调用 `ctx.outline.scrollParent()`；只能放进 getter 里、运行时再取。

> **单一存储：写读都走 `ctx.outline`（实例作用域）。**
> `createOutlineScrollParentBinder({ bindScrollParent })` 由 registry 注入
> `ctx.outline.bindScrollParent`；`EditorWorkspace` mount 后调用
> `editor.commands.bindOutlineScrollParent(el)` 写入，registry 的 `scrollParent`
> getter 从同一处读取，未绑定前回退 `window`。扩展 `onDestroy` 时归还 `null`。
>
> 早期版本曾用 `outlineScrollParentBinder.ts` 的模块级 `boundScrollParent` 存储，
> 与 getter 读的 `ctx.outline` 互不相通（导致 scrollParent 恒为 `window`），
> 且同页多个开启 outline 的编辑器会互相覆盖 —— 该模块级单例已删除。

### AI 配置的响应式下发路径（Normative）

AI 扩展（CustomAiExtension / ContinueWritingExtension 等）的 `apiKey` / `model` / `endpoint` / `timeout` 在 sessionKey 之外可变（不进 sessionKey，避免改 model 就 rebuild 整个 session）。但 Tiptap 的 `.configure(options)` 是 static 选项——如果在 `extensions: (ctx) => [...]` 时点把 `ctx.aiConfig()?.apiKey` 写死，后续宿主改 aiConfig 不会生效。

**规范**：AI 扩展的所有动态配置**通过函数形式声明**，扩展内部在调用点（如发请求时）才 invoke：

```ts
// capabilities/registry.ts — ai capability
{
  id: 'ai',
  tier: 'content',
  featureKey: 'ai',
  schemaSignature: (profile) => profile.gates.ai ? 'ai' : '',
  // 实现里是 `async (ctx) => { const {...} = await import("@/features/ai"); return [...] }`
  // （ai 在 basic 下默认关闭，必须动态 import）；此处省略以突出 getter 写法
  extensions: (ctx) => [
    CustomAiExtension.configure({
      // ✅ 全部 getter 形式，且**直透宿主原值、不填兜底**（见下方「兜底只能有一处」）
      getProvider: () => ctx.aiConfig()?.provider,
      getApiKey:   () => ctx.aiConfig()?.apiKey,
      getModel:    () => ctx.aiConfig()?.model,
      getEndpoint: () => ctx.aiConfig()?.endpoint,
      getTimeout:  () => ctx.aiConfig()?.timeout,
      getStorageMode: () => ctx.aiConfig()?.storageMode,
      // ❌ 禁止：apiKey: ctx.aiConfig()?.apiKey        （静态取值）
      // ❌ 禁止：getProvider: () => ... ?? 'openai'     （填兜底 → 回退链失效）
    }),
    // ...
  ],
}
```

**禁止**在 AI 扩展 setup 时 capture aiConfig 原始值；所有内部 fetch / SDK 调用必须现取 `this.options.getXxx()`（实现见 `features/ai/shared/extensionOptions.ts` 的 `createConfiguredAiClient`）。

`ai` gate 本身（开 / 关）仍进 sessionKey（关闭后扩展卸载），但 gate 开启状态下的 config 字段变化不触发 rebuild。

> **兜底只能有一处：`getAiConfig()`。**
> `client.ts` 的 `getAiConfig()` 是配置解析的唯一入口，命中即返回，四级依次为：
> ① `resolveConfig()`（宿主 `ai-config`，实例作用域）→ ② `getAiRequestConfig()`
> （宿主托管副本，否则 localStorage；内部校验 `enabled` / `apiKey`）→ ③ `getHostAiConfig()`
> （②因校验不过而落空、但确实登记过宿主配置时的兜底，**不再**下沉到 `.env`）→
> ④ `loadAiConfig()`（`VITE_AI_*`）。它靠 override 返回值**是否带 provider**判断"宿主已托管"。
> ②③ 用的是无 owner 的查询，同页多个传 `ai-config` 的实例时都会落空（见不变量 15）。
>
> 因此上游各层（registry getter、`resolveAiExtensionOptions`）**禁止**填兜底值：
> 早期 `getProvider` 写了 `?? "openai"`，使 override 恒带 provider，后两级回退永远走不到，
> AI 设置弹窗存进 localStorage 的配置完全不生效。现在 getter 一律直透宿主原值，
> `resolveAiExtensionOptions` 在无 provider 时返回 `null`。
>
> 缺省值（provider 默认 endpoint / model、`timeout` 60s）统一在 `getAiConfig()` 内补齐。
> 回归护栏见 `src/features/ai/aiConfigResolution.test.ts`。

---

## 国际化（Scoped Locale）

消灭 `locales/manager.ts` 模块级 `currentLocale` 写竞争：

- `provideEditorLocale` + `useEditorLocaleContext()` — 每 EditorShell 实例独立 locale
- Chrome（Vue 组件）通过 `inject(EditorLocaleKey)` 读取实例 locale，禁止调用全局 `t()`
- 删除 Inline `:key="localeEpoch"` 与 `localeEpoch` 导出

### Tiptap 扩展（非 Vue 组件）的 locale 集成

Tiptap 扩展无法使用 Vue `inject`，通过 `buildExtensions` 的 `ctx.locale` 传入**已解析的消息对象**（静态快照，见 BuildExtensionsCtx 章节）。

`locales/manager.ts` 中的全局 `t()` 函数**保留但仅供 SSR/非组件场景兜底**，编辑器内部所有路径禁止直接调用全局 `t()`。

---

## Appearance 实例隔离（B5 修订）

**不变量 5**：`customAppearances` Map 与 `activeCustomAppearanceName` 禁止作为模块级单例。重构后移入 `useEditorAppearance` composable 的实例作用域，通过 provide/inject 下发；同页多编辑器各自维护独立的自定义外观状态，互不干扰。

### `useEditorAppearance` 职责

```ts
// appearance/useEditorAppearance.ts
function useEditorAppearance(options: UseEditorAppearanceOptions): UseEditorAppearanceReturn {
  // 实例作用域的自定义外观 Map（不是模块级单例）
  const customAppearances = new Map<string, Record<string, string>>();
  let activeCustomName = "custom";

  // ...

  // 通过 watch + onWatcherCleanup 自动管理 watchSystemColorMode 生命周期
  // Shell 无需手动调用 stopWatchColorMode()
  watch(
    () => options.colorMode.value,
    (mode) => {
      // onWatcherCleanup 在 watch 重新触发或 composable unmount 时自动取消旧监听
      if (mode === "auto") {
        const cleanup = watchSystemColorMode(applyColorMode);
        onWatcherCleanup(cleanup);
      }
    },
    { immediate: true },
  );

  return {
    resolvedMode,
    /** provide 出去的 appearance context（含 registerCustom） */
    appearanceContext,
    /** 注册自定义外观（实例方法，不影响其他编辑器实例） */
    registerCustomAppearance: appearanceContext.registerCustom!,
  };
}
```

> **Breaking**：模块级 `registerAppearance(name, vars)` 函数从公共 API 删除（违反实例隔离原则）。
>
> **迁移方式**（宿主 public API）：通过 props 注入自定义 CSS 变量；`YanivEditorExpose` 不暴露 appearance 方法：
>
> ```vue
> <YanivEditor appearance="custom" :custom-appearance-vars="{ '--ye-primary': '#6366f1' }" />
> ```
>
> `useEditorAppearance` 返回的 `registerCustomAppearance` 仅供 Shell 内部 / fork 集成，非组件 expose。
>
> 详见 `CHANGELOG.md` 迁移指引。

---

## 宿主组件形态

重构后 `YanivEditor.vue` / `YanivInlineEditor.vue` 为**薄壳**（script 目标 <80 行），分别绑定物理拆分的独立宿主壳层 `FullEditorShell.vue` 与 `InlineEditorShell.vue`（底层共享无 UI 内核 `useEditorKernel.ts`）：

```vue
<!-- YanivEditor.vue -->
<FullEditorShell :full-props="props" @update="$emit('update', $event)" ... />

<!-- YanivInlineEditor.vue -->
<InlineEditorShell :inline-props="props" @update:content="$emit('update:content', $event)" ...>
  <template #toolbar="{ editor, config }">
    <slot name="toolbar" :editor="editor" :config="config">
      <InlineToolbar v-if="editor && config" :editor="editor" :config="config" />
    </slot>
  </template>
</InlineEditorShell>
```

`FullEditorShell` 内部按 `chromePolicy` 渲染 `EditorEditChrome` / `EditorWorkspace` / `EditorStatusChrome`；`InlineEditorShell` 通过 `#toolbar` 与 `#inline-chrome` slot 挂载轻量工具栏与评论浮层，零导入 Full 专属模块。

共享内核 `useEditorKernel` 的 `host` 类型：

```ts
type EditorShellHost = "full" | "inline";
```

`host` 影响：① ContentAdapter 使用 JSON 还是 HTML 协议；② sessionKey 计算逻辑（Full 含 extensionGates 签名，Inline 含 toolbar 签名）；③ `buildExtensions` 过滤仅 inlineToolbarSlugs 的能力。

- Full：受控内容协议 `v-model:content`（固定 `contentFormat` 默认 `"json"`，可选 `"html"`；兼容非受控 `initialContent` + `@update` + 按需惰性 `@update-html`）
- Inline：受控内容协议 `v-model:content`（固定 HTML 字符串）
- 共用 `useEditorRuntime` + `useEditorSession` + `useControlledContent` + `ContentAdapter`

### ContentAdapter 容错策略（B4 修订 — 与实现对齐）

Inline 编辑器对外 props **仅接受 HTML**（`content?: string`，`v-model:content`）；Full 编辑器使用 JSON（`initialContent` + `@update`）。`ContentAdapter.setContent` 统一处理两种输入：

1. **HTML 字符串**（Inline 主路径 / Full 也可传 HTML）：`DOMParser.fromSchema(view.state.schema).parse(...)`。Inline schema 是 Full 子集；不识别的 mark/node **静默丢弃**（保留文字，丢失格式）。**Inline toolbar 关闭某类格式 = 对应 mark/node 不被保留**。
2. **JSON 对象**（仅 Full 受控回写 / session rebuild 路径）：先 `adaptJsonToSchema(content, schema)`（剥离未知 mark；未知节点提升子内容并 `coalesceInlines`），再 `schema.nodeFromJSON(...)`。`prepareEditorContent` 在 `new Editor` 前对 JSON 做同样清洗。Inline 公共 API 不接受 JSON；库内**未**实现 `generateHTML(json, fullExtensions)` 自动降级。若宿主需向 Inline 传入 Full 专有节点（Table、Math 等），须自行先用 Full schema 序列化为 HTML，或改用 Full 编辑器。
3. **解析失败**：任何解析异常均 fallback 到空段落，并 `console.warn("[ContentAdapter] Failed to parse content, using empty doc")`，不抛出。

---

## 目录结构

```
src/core/
  runtime/           resolveEditorProfile, resolveChromePolicy, computeSessionKey,
                     mergeFeatures, resolveInlineGates, useEditorRuntime,
                     useInlineEditorRuntime, editorRuntimeContext, types
  session/           useEditorSession, useControlledContent, applyPhaseTransition,
                     contentAdapter, types
  shell/             useEditorKernel, FullEditorShell, InlineEditorShell,
                     EditorEditChrome, InlineEditChrome, EditorWorkspace,
                     EditorStatusChrome, useBlockMenuHost, exposeTypes
  infra/             useEditorLocale
  editorContext.ts   provideYanivEditor / provideEditorRoot / provideOverlayPortal
  overlayPortal.ts   overlay portal 的 DOM 约定（无 Vue 依赖）
  overlayFeedback.ts Toast / Notice（替代 antd 静态 message/notification）
  aiContext.ts       provide/inject「是否显示 AI 设置入口」
  editorTypes.ts     Full Editor 对外类型
  useEditorPagination.ts
  useYanivAiConfig.ts
  YanivEditor.vue
  YanivInlineEditor.vue
src/capabilities/
  registry.ts
  buildExtensions.ts
  resolveEnabledCapabilities.ts
  extraExtensionsGuard.ts
  transactionGuard.ts
  applyGatesToToolbarConfig.ts
  resolveShowInlineToolbar.ts
  types.ts
src/components/primitives/
  useResolvedPortalTarget.ts  双模安全 Portal 挂载目标（守卫 isConnected，禁回退 body）
  useEditorFocusRestore.ts    五态焦点与选区恢复状态机
  YeDialog.vue / YeAlertDialog.vue / YePopover.vue / YeDropdownMenu.vue / YeSelect.vue / YeTooltip.vue ...
src/content/
  YanivContentView.vue        同构零编辑器内核静态展示组件
  sanitize.ts / transformStaticHast.ts / enhanceHast.ts / toPortableHtml.ts
  security/                   自包含 safeUrl 与 stylePolicy
src/locales/
  manager.ts         加载（含失败缓存自愈）+ 全局兜底 t()
src/appearance/
  useEditorAppearance.ts   (实例作用域，含 Shadcn 双色值模式与宿主明暗单源同步)
  applyAppearance.ts       (纯函数，无模块级单例，支持旧内联 key 清理)
src/shared/
  icons/                   65 枚单文件无状态函数式纯 SVG 图标
  gatedAsyncComponent.ts   门控组件的异步加载包装（失败时留诊断）
```

---

## Public API（Breaking）

| 变更                       | 说明                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yanivjs/yaniv-editor/ai` | AI 从主入口拆出                                                                                                                                                                 |
| 删除                       | 主入口 `export * from "./features/ai"`                                                                                                                                          |
| 删除                       | `resolveExtensionGates` / `isFeatureEnabled` / `applyExtensionGatesToToolbarConfig` 或改为 registry API                                                                         |
| 删除                       | `buildEditorExtensions`（旧 Full builder）→ 由 `capabilities/buildExtensions` 取代                                                                                              |
| 删除                       | `buildInlineExtensions` / `resolveInlineExtensionGates` / `hasInlineToolbarItems`（旧 Inline builder）→ 统一入 registry                                                         |
| 删除                       | `registerAppearance`（模块级全局 API）→ 改为 `:custom-appearance-vars` prop（见 CHANGELOG #3）                                                                                  |
| 不再 export                | `localeGeneration`（旧 `:key="localeEpoch"` 已废，无需外部读取）                                                                                                                |
| 新增导出                   | 见 `CHANGELOG.md`「新增导出」：`EditorRuntimeProfile`、`ResolvedChromePolicy`、`SessionStatus`、`EditorShellHost`、`resolveEditorProfile`、`buildExtensions`、`CAPABILITIES` 等 |
| **CSS Breaking**           | 删除 `.is-preview` class，外部宿主如有基于 `.is-preview` 的自定义样式覆盖，须迁移到 `[data-phase="preview"]` 选择器                                                             |
| **Preset Breaking**        | `basic` 默认能力收紧（去掉 `table` / `video`），详见"Preset 默认能力映射"章节                                                                                                   |
| **Capability Breaking**    | 关闭 capability 后，未知节点经 `adaptJsonToSchema` 剥离结构并提升子内容（如关闭 table 后 table 结构消失，单元格文本保留为段落）                                                 |
| **Inline schema Breaking** | Inline toolbar 关闭某格式 = 对应 mark/node 不被保留，不再"序列化为 `<p>`"                                                                                                       |

同步更新：`package.json` exports、`vite.config.ts` 多入口、`CHANGELOG.md`。

> **CHANGELOG 迁移指引**（必须包含）：
>
> 1. `.is-preview .my-class { ... }` → `[data-phase="preview"] .my-class { ... }`
> 2. `registerAppearance('mybrand', vars)` → `<YanivEditor appearance="custom" :custom-appearance-vars="vars" />`
> 3. `basic` preset 不再默认开启 `table`/`video`，需显式 `:features="{ table: true, video: true }"`
> 4. Inline 编辑器内容中不支持的 mark/node 会在解析时丢弃（非保留为 `<p>`）
> 5. `outlinePanel.visible` → `outlinePanel.expanded`（API rename）；v0.1.1 起默认 `false`，可用 `:default-outline-expanded="true"` 恢复展开
> 6. Session 层 `PhaseChangeEvent` 新增 `reason: 'mode-change' | 'ready'` 且 `from` 可能为 `null`；宿主切换 phase 用 `:mode` prop（`YanivEditorExpose` 不暴露 `getPhase` / `onPhaseChange`）

### 内部 `.is-preview` 样式迁移

库内部样式中的 `.is-preview` 选择器分两类处理，不可一刀切删除：

| 旧选择器用途                                                      | 处理方式                                                                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 纯视觉性（去掉编辑边框、隐藏 placeholder dot、调整背景等）        | **保留语义，仅迁移选择器** `.yaniv-editor.is-preview` → `.yaniv-editor[data-phase="preview"]`                      |
| 隐藏交互组件（`.is-preview .drag-handle { display: none }` 这类） | **整条删除**，由 `chromePolicy.showBlockPicker` / `v-if` 或 `ctx.isEditable` 守卫接管，**不允许靠 CSS 隐藏交互层** |
| `classList.toggle('is-preview')` 命令式写入                       | **整段删除**，phase attribute 通过 `<div :data-phase="profile.mode">` 声明式绑定                                   |

> **验证（已完成）**：`rg "\.is-preview" src/` 为零命中；仅存在 `[data-phase="preview"]` 形式。

---

## 历史迁移（已完成）

旧 API 与实现模式的删除/替换记录见 [CHANGELOG.md](./CHANGELOG.md)。`src/` 中上述旧符号已无引用；日常回归以 `pnpm run verify` 为准。

---

## 架构不变量

1. **DOM** — 根 class 只来自 Vue `:class`；data attribute 只来自 Vue `:attr` 声明式绑定；`applyAppearanceToElement` 只写 `data-color-mode` 与 CSS vars；**禁止**命令式 `setAttribute` 或模块级全局 appearance 状态。根节点的 data attribute 规范：
   - `data-color-mode="light|dark"`：由 `applyAppearanceToElement` 写入
   - `data-phase="edit|preview"`：由 EditorShell 模板 `:data-phase="profile.mode"` 声明式绑定，随 props 响应式更新；宿主可用 `[data-phase="preview"]` 替代已删除的 `.is-preview` 做样式覆盖
2. **Session** — 仅 sessionKey 触发 rebuild；先快照 → loading → nextTick → destroy → create；content 快照在 watcher 回调的同步部分完成（`flush: 'pre'`，getJSON/getHTML 早于任何 await）。
3. **Chrome** — 显隐只读 chromePolicy；单一 `v-if`，仅 session loading 骨架允许 `v-show`；`v-show` 内子组件必须能处理 `editor === null`。`outlinePanelExpanded` 不进 chromePolicy，由 `provideOutlinePanel` 直接持有。
4. **Provide** — 核心 context 挂在 EditorShell 根，不沉入会被 preview 卸载的子树；`provideOutlinePanel` 与 `provideFindReplacePanel` 必须提升至 EditorShell 根（前者持有大纲展开态，后者让「面板 + Ctrl/Cmd+F」与顶栏按钮解耦）。
5. **Appearance 实例隔离** — `customAppearances` Map 与相关状态禁止作为模块级单例，移入 `useEditorAppearance` 实例作用域；`watchSystemColorMode` 生命周期由 composable 内部 `onWatcherCleanup` 自动管理，Shell 无需手动 teardown。
6. **ContentAdapter 原子性** — 所有**受控内容写入**（`initialContent` / `v-model:content` 回写、session 重建灌入）一律走 `ContentAdapter` 的 raw transaction + `BYPASS_GUARD_META`（字符串常量 `"yaniv:bypassGuard"`，见不变量 #36），`ContentAdapter` 内部禁止出现 `editor.commands.setContent`；phase 切换的清理命令在 `editable=true` 时刻执行（先 emit 再 setEditable）。用户主动触发、本就该进 undo 栈且本就该在 preview 下被守卫拦掉的整文档替换不受此约束——如 Word 导入（`wordImport.ts` 的 `commitImportedWordHtml`）通过前后 `closeHistory` 封口的单笔可撤销替换事务写入并校验 `committed` 真实提交回执，不走 `ContentAdapter` 的清栈受控同步通道。
7. **Locale 实例隔离** — 扩展层 / Chrome 组件禁止 `import { t } from "@/locales"`；扩展走 `ctx.locale` 静态快照，Vue 组件走 `inject(EditorLocaleKey)`；全局 `t()` 仅作 SSR/非组件兜底。
   既拿不到 `ctx.locale` 也拿不到 inject 的模块（`config/useAiConfig.ts` 这类纯 composable / 纯函数）**只返回语言包 key**，由上层持有解析器的组件翻译；需要自己产出文案的模块（`features/ai/client.ts`）通过入参接收实例解析器（`createAiClient({ getLocaleText })`），并只在解析器缺席时退回英文兜底串。**禁止**在这类模块里写中文常量。
   用**独立 `createApp`** 挂载的浮层（如 v0.4.x 历史版 `aiSuggestionManager` 的 AI 弹层；v0.5.0 起已重构为实例级声明式 `<YanivAiHost>` 见不变量 #77）继承不到 EditorShell 的 provide，必须把 `t` 作为**显式 prop** 传入，**禁止**自铺一份 `provide(editorLocaleKey)`——那样 `locale` / `messages` 只能填假值，读它们的组件会拿到与实例不符的语言。被这样挂载的组件同时保留 `useEditorT()` 回退，以兼容宿主在组件树内直接使用。
   **语言包是异步加载的，实例 locale 只有一个加载方**：`provideEditorLocale` 的 watch 里 `await` 的结果
   必须过陈旧守卫（`onCleanup` 置位后丢弃），否则快速切换 locale 时先发起的那次会「后发先至」覆盖新结果，
   界面语言与 `locale` 对不上且不会自愈。EditorShell **禁止**另起 watch 再加载一份语言包——
   两份状态会各自竞态到不同结果；需要 `messages` 时直接用 `provideEditorLocale` 返回的 `ctx.messages`。
   实例 `t()` 不做跨语言兜底（未命中返回 key），因此**禁止**为「兜底」额外预载 en-US 包：没有读取方，
   且内置两包的 key 集合由 `localeParity.test.ts` 保证一致，兜底包不可能补上缺失的 key。
   带 `{占位符}` 的文案统一由 `interpolate`（`locales/resolveMessage.ts`）替换，全局 `t()` 与实例 `t()`
   共用同一份实现，**禁止**在调用点手写 `.replace("{x}", …)`；漏传 params 由 `localeParams.test.ts` 静态拦截。
8. **零顶层 DOM 副作用** — `runtime/` 与 `capabilities/registry.ts` 模块顶层禁止访问 `window` / `document`；扩展内部 DOM 操作限于 ProseMirror Plugin view 阶段。
9. **Phase 入口单一** — Shell 与扩展**禁止**直接调 `editor.setEditable`；一律通过 `useEditorSession.requestPhaseTransition(nextPhase)`；Session 层负责 buffer（editor 未 ready 时）与首次 `reason: 'ready'` 同步 emit。
10. **Inline gates 单一来源** — Inline gates 仅由 `resolveInlineGates(toolbar, capabilities)` 推导；除此之外不得存在 toolbar→gate 的第二条路径。Full gates 仅由 `profile.features` 推导。
11. **chromeCoupled DOM 注入** — outline 滚动容器在 Workspace mount 后经 `editor.commands.bindOutlineScrollParent(el)` 注入，写读统一走 `ctx.outline`（实例作用域，禁止模块级单例）；`TableOfContents` 的 `scrollParent` 必须是 getter（`ctx.outline.scrollParent() ?? window`），**禁止**在 configure 求值阶段直接取值。
12. **AI config 动态化** — AI 扩展的所有运行时配置（apiKey / model / endpoint / timeout）必须通过 `getXxx: () => ctx.aiConfig()?.xxx` getter 形式声明，**禁止**在 configure 阶段静态取值。
13. **浮层与 z-index** — 全局浮层（bubble menu、BlockPicker、mention、AI popover、Ant Design Dropdown/Select/Popover/Modal/Tooltip、自建 Toast/Notice 等）必须挂载在 `EditorShell` 内的 `.yaniv-editor__overlay-portal`，**禁止** teleport / appendTo / `getPopupContainer` / `getContainer` 回退到 `document.body`（HTML5 drag preview 与隐藏 file input 除外）；**禁止** Ant Design 静态 `message` / `notification`（全局单例 + body）。`--ye-z-*` token 仅定义在 `.yaniv-editor`，`zIndexBase` prop 写入 `--ye-z-base`；JS 通过 `getYeZIndex(token, root)` 读取 portal token，**禁止** `:root` fallback。统一入口：`useOverlayMountTarget`（`src/composables/useOverlayMount.ts`）、`useOverlayBubbleMenu`（`src/composables/useOverlayBubbleMenu.ts`）、`useOverlayFeedback` / `showOverlayToast` / `showOverlayNotice`（`src/core/overlayFeedback.ts`）。
14. **能力按 gate 代码分割** — `capabilities/registry.ts` 中**默认 preset（`basic`）关闭的能力一律 `await import()`**，只有 `basic` 已开启的（core / image）才允许静态 import。gate 必须同时决定「运行时是否注册」与「是否进入 bundle」；否则 `preset` / `features` 只是运行时开关，接入方仍要下载全部能力。同理，`ToolbarNav` / `EditorEditChrome` 中由 gate 控制显隐的组件必须用 `defineAsyncComponent`。CI 有产物断言守着（主 chunk 不得出现 `dragHandle` / `slashCommand` / `searchReplace` / AI 适配器的特征串）。
15. **禁止模块级可变状态** — 库需支持同页多实例，`let x = ...` 形式的模块级配置会让实例互相覆盖。所有实例相关状态走 provide/inject 或 **owner 键控注册表**（每实例一个 `Symbol`）。历史事故：outline `scrollParent`、AI `hostConfig`（未传 `ai-config` 的实例会静默复用另一实例的密钥）、已移除的历史单例 `aiSuggestionManager` 的构建期 `bindLocale`。无 owner 的查询在存在多个登记方时必须**显式返回 null 并告警**，不得任选其一——任选其一正是缺陷本身。**例外清单以静态护栏 `src/moduleLevelState.test.ts` 为准**：那里逐条登记了当前 22 处模块级可变状态（`locales/manager` 的语言包缓存与全局默认、`translateStore` 的翻译目标语言、`features/ai/config` 的用户 AI 配置等）以及**它们为什么不该按实例隔离**；新增一处未登记的就会转红，清单里留下已删掉的条目同样转红。
    若历史或后续确有跨 session 存活的外部协调对象（如 v0.4.x 时代的 `aiSuggestionManager`，v0.5.0 已彻底去单例化并迁移至 `AiSessionExtension` 存储的实例级 `AiSessionController`），**清理必须由它自己订阅 `editor.on("destroy")` 触发，并持有显式反订阅句柄**（换实例时先摘旧监听）：Session 层只 destroy editor，不会通知功能层；而反过来让 Session 层去调功能层的 `destroy()` 会把门控能力拉回主 chunk，违反不变量 14。同理，凡触碰 editor 的方法都要经存活判断取用（`liveEditor()`），异步回调必须在**回调发生时**重取——销毁后 `editor.state` 仍可读，但凡走到 `editor.view` 的一律抛错。
16. **HTML 入口惰性解析** — 传入的 HTML 字符串必须经 `DOMParser.parseFromString(..., "text/html")` 解析（惰性文档，无 browsing context）。**禁止** `element.innerHTML = html`：那样节点建在活动文档中，`<img onerror>` / `<svg onload>` 会立即执行、外链资源会真实请求。Inline 的 `v-model:content` 直接接收宿主 HTML，是 UGC 场景的存储型 XSS 面。
17. **URL 白名单单一入口** — 链接走 `normalizeSafeUrl`、图片/视频走 `normalizeSafeMediaUrl`、iframe 走 `normalizeSafeFrameUrl`（比链接更严格：仅 http/https，且不做 `https://` 自动补全）。节点属性（如 `embed.provider`）**不构成安全边界**——它可由粘贴的 JSON 直接指定，域名判断只是选择渲染形态，真正的边界永远是白名单函数。iframe 必须带 `sandbox`，`allow` 按需最小化。
    **白名单必须落在「属性进入文档」处，而不只是 DOM 边界**：节点的 `parseHTML` / `renderHTML` 只覆盖「从 HTML 解析进来 / 渲染成 DOM 出去」，JSON 内容与 `setImage()` / `setVideo()` / `insertContent()` 这两条路径根本不经过 DOM——`renderHTML` 会把输出洗干净，于是危险值虽然进了 `attrs`，`getHTML()` 却看不出来，而 `getJSON()`（公开 API）会把它原样交给宿主。因此媒体 src 的强制点有三处，缺一不可：① 节点 `parseHTML` / `renderHTML`；② `adaptJsonToSchema`（所有 JSON 内容的唯一漏斗）逐节点调 `sanitizeMediaSrcAttrs`；③ `createMediaSrcGuardPlugin` 的 `appendTransaction` 事务级兜底。见 `src/utils/mediaSrcPolicy.ts` 与 `src/utils/mediaSrcPolicy.test.ts`（四条入口逐一断言）。
    **链接 href 同理**：`createLinkExtension()` 的 `isAllowedUri` 只覆盖 HTML 解析 / 粘贴 / 自动链接 / `setLink()`，JSON 内容这条不经过它。危险 href 落进 mark attrs 后，TipTap 在 renderHTML 侧会把输出洗成 `href=""`，`getHTML()` 看不出异常，而 `getJSON()` 会把 `javascript:alert(1)` 原样交给宿主；编辑器自身的链接气泡「打开链接」读的也是 `attrs.href`（`window.open("javascript:…")` 会执行）。强制点同样三处：① `isAllowedUri`；② `adaptJsonToSchema` 调 `sanitizeLinkHrefMarks`；③ `createLinkHrefGuardPlugin` 的 `appendTransaction`。处置与 HTML 路径一致——**丢掉整个 link mark、保留文字**，且合法 href 不做归一化改写。见 `src/utils/linkHrefPolicy.ts`。
    凡是「从 attrs 取 URL 再交给浏览器」的调用点（`window.open` / `location.href` / `<a href>` 手工赋值）都必须再过一次白名单：attrs 可能来自宿主注入的 JSON。
18. **无障碍基线** — 交互元素一律用原生语义标签（`div` + `@click` 会被 `eslint-plugin-vuejs-accessibility` 拦下，例外须写明理由）；图标按钮必须有 `aria-label`（`a-tooltip` 的 `title` 只进浮层，不构成可访问名称）；切换按钮用 `aria-pressed`，下拉用 `aria-haspopup` / `aria-expanded`。`role="toolbar"` 按 WAI-ARIA APG 收敛为**单一 tab stop**，内部方向键移动（`useRovingTabindex`）。焦点留在正文的弹层（斜杠命令、提及）用 `listbox` / `option` + 正文上的 `aria-activedescendant`（`useVirtualFocusPopup`），关闭时必须清除引用。容器上监听子元素聚焦须用会冒泡的 `focusin` / `focusout`，`focus` / `blur` 不冒泡。
19. **流式响应必须跨 chunk 缓冲** — `ReadableStream` 的分片边界与数据的语义边界（字符、行）无关，
    网络分片位置不可预测。解码一律 `decoder.decode(value, { stream: true })`，让解码器把跨 chunk
    劈开的多字节字符续上；按 `\n` 切分时最后一段可能是**半行**，必须留在缓冲区等下一个 chunk 拼接，
    流结束后再冲刷无换行的残行。历史事故：三个 AI adapter 各写一份 SSE 解析、同一个 bug 复制三遍，
    实测表现不是「多字节字符变 �」而是**整段增量凭空消失**。统一实现见
    `features/ai/adapters/readStreamLines.ts`，**禁止**在 adapter 里另写一份切分逻辑；
    回归用例必须按**字节**切分构造 chunk，按整行切分覆盖不到这条路径。
20. **节点位置一律从选区推导** — **禁止**拿节点**对象**去 `doc.descendants` 里反查位置。两个原因：
    「复制块」走 `node.copy(node.content)`，副本与原块**共享同一批子节点实例**，文档里两处节点
    真的 `===`；而 `descendants` 回调返回 `false` 只表示「不再向下递归」、**并不终止遍历**，
    用它做「找到就停」会拿到最后一个匹配。位置要从选区推出：`NodeSelection` 直接取 `$anchor.pos`，
    否则 `nodeAfter` 起于 `$anchor.pos`、`nodeBefore` 止于 `$anchor.pos`。参照实现见
    `components/tools/video-toolbar/VideoToolbar.vue` 与 `components/tools/image-toolbar/imageToolbarActions.ts`。
    同一节点内的位置算术用 `$pos.end(depth)` 表示内容末尾，**禁止** `$pos.start(depth) + parent.nodeSize`
    ——`nodeSize` 含首尾两个标记、比 `content.size` 大 2，选区会越过本块伸进下一个。
21. **序列化标签必须与 schema 的 inline/block 一致** — 声明为 `inline: true` 的节点只会出现在段落等
    inline 容器里，其 `renderHTML` **必须**输出 phrasing content（`span` / `a` / `code` 等），
    **禁止**按属性切成 `div` / `p` 这类块级标签。否则 `getHTML()` 产出 `<p><div …></div></p>`
    这种非法 HTML，回读时解析器会在该处劈开父段落——本库 HTML 是一等内容通路
    （`setHtml` / `v-model:content` 都收 HTML 串），于是每存读一轮就多出两个空段落并逐轮累积，
    公式插在句中还会把整句拦腰截断。历史事故：`MathExtension` 的块级公式。
    「块级展示」由 NodeView 的 class + CSS `display` 表达，与序列化标签无关；
    `parseHTML` 可以保留旧的块级标签变体，以便读回已落库的历史内容。
22. **节点视图必须渲染「当前」节点** — `update(updatedNode)` 返回 `true` 等于告诉 ProseMirror
    「已自行处理」，PM 就不再重建视图；此时渲染若仍读创建时捕获的 `node`，新属性**永远**画不出来，
    且不会自愈。ProseMirror 只在本节点属性变化时才调 `update()`（无关按键与选区变化都不会），
    因此在 `update()` 里无条件重渲是安全的，**不需要**为了省事沿用旧闭包。写法：视图内持有
    `let currentNode = node`，`update()` 里先推进它再渲染。参照实现见 `extensions/video.ts`、
    `extensions/resizableImage.ts`、`extensions/toggle`、`extensions/callout`。
    历史事故：`EmbedExtension` 的两个渲染函数都读旧 `node`，改 `url` / 切 `provider` 后
    页面纹丝不动。包裹元素上的属性镜像同理，且属性被清空时必须 `removeAttribute`。
23. **读「本次更新刚渲染出的 DOM」的 watcher 必须 `flush: "post"`** — Vue 默认的 `pre` 时机跑在
    组件重渲**之前**，此刻 DOM 还是上一版：本次新增的元素尚未创建，`ref` 也可能还是 `null`。
    这类 watcher 通常还带「值没变就提前返回」的去重守卫（`id === prevId`），于是**下一轮补不回来**，
    副作用被永久跳过。历史事故：`OutlinePanel` 的高亮项自动滚动——新敲出的标题按钮在 watcher
    执行时还不存在，`scrollIntoView` 一次都没调用，直到用户把光标移到别的标题上。
24. **组件订阅编辑器事件时，换实例必须退订「上一个」实例** — `watch(editor, cb)` 的回调触发时
    `editor.value` **已经是新实例**，在回调里读它去 `off()` 只会打在刚换上的实例上（那上面还没有监听），
    旧实例的监听一个也摘不掉。一律用 watch 的第二个参数：
    `watch(editor, (next, prev) => { detach(prev); attach(next); }, { immediate: true })`。
    另一种正确写法是 `watch(editor, (e, _prev, onCleanup) => { e.on(...); onCleanup(() => e.off(...)) })`
    ——`onCleanup` 的闭包捕获的是**当次**实例。参照实现见 `OutlinePanel` / `ZoomBar`（prev 参数）
    与 `HeadingControl` / `useControlledContent`（onCleanup）。这与不变量 15 的单例清理是同一条
    原则在组件层的投影：**谁订阅谁按被订阅对象的身份退订**。
    该形状一次性存在过 4 处，静态护栏见 `composables/editorListenerScope.test.ts`。
    同理，**订阅不要放进 `nextTick`**：退订跑在它之前会摘空，随后又把监听挂到已被弃用的实例上。
    还要覆盖**组件卸载**这一半：只处理 `prev` 参数的写法在组件卸载时不会跑（watcher 只是停止），
    监听就永久留在那个仍然活着的编辑器上。因此**首选 `onCleanup`**——它换实例和卸载都会触发；
    用 `prev` 参数的必须另配 `onBeforeUnmount` 退订。`ZoomBar` 踩过：底栏在 `mode` 切到 preview
    时卸载（`resolveChromePolicy` 的 `showFooter`），而 `computeSessionKey` **不含 mode**、
    编辑器不重建，实测 edit↔preview 每来回一次监听数 4 → 6 → 8 单调增长。
25. **节点属性不得裸用 HTML 全局属性名** — Tiptap 的默认属性渲染把属性原样写成同名 HTML 属性。
    名字撞上 `id` / `class` / `style` 时，文档内容会溢出到宿主页面的语义层：`id` 重复或与宿主
    元素撞车会劫持 `getElementById` / `:target`，`class` 覆盖节点视图自己的类名，`style` 等于
    让内容注入任意 CSS。这类属性**必须**自带 `renderHTML` 显式选定输出名（本仓库约定 `data-*`），
    `parseHTML` 相应地读同一个名字。历史事故：`MentionExtension` 的 `id` / `label` 走默认渲染，
    同一页面被提及两次即产生重复 DOM id。静态护栏见 `extensions/nodeAttributeNames.test.ts`。
26. **token 表必须完整，不能靠继承或特异性巧合补齐** — 三种失效形状，都不会报错、只会悄悄画出错误的颜色：
    ① **派生 token 在声明处求值**。自定义属性的 `var()` 在**声明它的元素**上替换，不是在使用处。
    `:root` 上写 `--ye-table-border: var(--ye-border)`，`var()` 就在 `:root` 上算成浅色字面量再继承下来；
    编辑器根节点的 `[data-color-mode="dark"]` 再改 `--ye-border` 已经晚了。因此 `:root` 里凡是值形如
    `var(--ye-X)`、而 `--ye-X` 在深色段被改写的 token，**必须在深色段原样再声明一遍**。
    ② **外观浅色段盖住全局深色段**。`.yaniv-editor.appearance-X`（0,2,0）比 `[data-color-mode="dark"]`
    （0,1,0）特异性高，外观浅色段声明过的 token，全局深色那份永远轮不上；需要深色下保持浅色值
    （Notion 的透明引用块、Word 蓝）也**必须显式写进外观自己的深色段**，把意图落到纸面上。
    ③ **派生 token 只在 `:root` 上求值，跟不上实例作用域的覆盖**（形状 ① 的浅色 / 外观版本）。
    改基础 token 的三条路径全都落在**编辑器根节点**这一个元素上——外观类
    （`.yaniv-editor.appearance-word`）、深色属性（`[data-color-mode="dark"]`）、以及
    `appearance="custom"` 的内联变量（`applyCustomAppearanceToElement` 用
    `target.style.setProperty` 直接写在该元素上）。而别名声明在 `:root`（= `<html>`，祖先元素），
    `var()` 在那里就替换掉了。深色路径当时没暴露，正是因为形状 ① 已在深色段补过一遍。
    因此 `:root` 上的纯别名**必须在 `.yaniv-editor` 实例作用域再声明一次**——与 z-index 用
    `.yaniv-editor` 承载 `--ye-z-base` 派生是同一个道理。

    浏览器实测：形状 ① 补齐前，深色下 `--ye-table-border` 解析为 `rgb(233, 234, 236)`，三套外观的
    表格网格线在深色底上全是接近纯白；`appearance-word` 的行内代码是 `#333` 压在 `#2d2d2d` 上
    （对比度约 1.06:1）。形状 ③ 补齐前，`appearance-word` **浅色**下 `--ye-border` 已是 word 的
    `#d4d4d4`，而 `--ye-table-border` 仍解析为全局 `#e9eaec`（单元格边框实测 `rgb(233, 234, 236)`），
    `--ye-caret` 是全局 `#3370ff` 而非 word 的 `#0078d4`，`--ye-link-hover` 是 `#1456f0` 而非
    `#106ebe`；word 与 notion 合计 19 个 token 断在这里，`appearance="custom"` 则是**全断**。
    补齐后实测：word 浅色单元格边框 `rgb(212, 212, 212)`，custom 内联 `--ye-border: #ff0000`
    时 8 个派生 token 全部跟着变红；深色三套与 default 浅色一处未变。
    静态护栏见 `styles/darkTokenAliases.test.ts`。

27. **`appearance: none` 必须配套重置 `background`** — 它只关掉原生控件绘制，**不会**清掉 UA 样式表的
    `button { background-color: ButtonFace }`。浏览器实测：只写 `appearance: none` 的 `<button>`
    计算出的 `background-color` 仍是 `rgb(239, 239, 239)`，补 `background: none` 才变透明。
    `TemplateButton` 的 `.template-card` 漏过这条——注释写着「需重置浏览器默认按钮样式」，
    却只重置了 `font` / `color` / `text-align` / `appearance`，于是深色下卡片标题 `#e0e0e0`
    压在 UA 灰底 `#efefef` 上，对比度约 1.15:1。静态护栏见 `styles/uaResetScope.test.ts`。
28. **浮层容器的基础皮肤属于结构层，不能整个推给 appearance** — 拖拽块菜单、斜杠命令菜单、
    浮动工具栏这些浮在正文之上的不透明面板，必须在自己的结构层样式表里就用 `--ye-*` token
    给出一套所有外观都能用的皮肤；appearance 只在需要**偏离 token** 时覆盖。
    `drag-handle.css` / `block-picker.css` 的文件头一度写着「视觉皮肤见 appearance/styles/」，
    而 `appearance-word` 一条 chrome 样式都没写——浏览器实测 word 外观下这两个菜单的
    `background-color` 都是 `rgba(0, 0, 0, 0)`，即透明面板压在正文上，`.drag-handle__dot`
    也没有背景色、六个拖拽点整个看不见。同时 `appearance-default` 那两份副本与 token 基础层
    **逐字相同**，等于把同一份皮肤抄了三遍还漏了一遍。静态护栏见 `styles/overlayBaseSkin.test.ts`。

    附带一条注意：浮层元素自身带 `data-color-mode`（`DragHandleExtension` 命令式复制，
    Vue 浮层用 `:data-color-mode` 绑定），因此全局 `[data-color-mode="dark"]` 的 token 表会
    直接落在**浮层元素本身**上，盖过从编辑器根节点继承来的 appearance 深色 token。
    实测 word 深色下菜单文字取到全局的 `#e5e5e5` 而非 word 的 `#d4d4d4`——差异极小，
    但意味着浮层用的是全局深色调色板；appearance 若要浮层完全跟随自己的主题，
    必须写 `.x.appearance-y[data-color-mode="dark"]` 复合规则（notion 就是这么做的）。

29. **`@media` 块必须写在它想覆盖的基础规则之后** — 媒体查询只是条件包裹，**不提升特异性**。
    同选择器、同特异性时只看源码顺序，媒体块写在前面就会被后面的基础规则整块盖掉，
    而 stylelint 只管属性顺序、devtools 也只在真正切到该断点时才看得出来。
    `toolbar-dropdown.css` 曾把窄屏压缩块放在文件开头：浏览器实测 375px 视口下
    `matchMedia("(max-width: 768px)")` 命中，但下拉按钮算出的仍是 `height: 32px` /
    图标 `18px` / 文字 `14px`（媒体块想要的是 28 / 14 / 12），三条声明整块失效。
    「同值」的媒体声明同样按死代码处理——留着只会让人误以为窄屏做了特化。
    静态护栏见 `styles/mediaQueryOrder.test.ts`。
30. **SFC 编译期伪类只能写在 `<style scoped>` 里** — `:deep()` / `:slotted()` / `::v-deep`
    不是 CSS 规范里的东西，是 `@vue/compiler-sfc` 在编译 **scoped** 样式时消费掉的标记。
    写进普通 `.css`（经 `index.css` `@import`）或没带 `scoped` 的 `<style>` 就没人转换它，
    会原样打进 `dist/style.css`，浏览器当成未知伪类**丢弃整条规则**，连 CSSOM 都进不去。
    `table.css` 曾有 12 条带 `:deep()`：浏览器实测 `document.styleSheets` 的 829 条 style rule 里
    **一条都找不到**，`table.table-border-outer` 想要的 `border: 2px solid #333` 算出来是 `0px none`。
    其中 `table-border-*` 三组全仓零引用直接删，两条图标字号压缩改回普通后代选择器。
    `/deep/` 与 `>>>` 是 Vue 2 遗留写法，Vue 3 已移除，一并禁用。
    静态护栏见 `styles/scopedPseudoScope.test.ts`。
31. **深色规则里 `.yaniv-editor` 不能写成 `[data-color-mode]` 的后代** — 该属性由
    `applyAppearanceToElement` 写在**编辑器根节点自身**上，因此只有两种正确形态：
    `[data-color-mode="dark"] .某个编辑器内部后代`，或 `.yaniv-editor[data-color-mode="dark"] …`。
    写成 `[data-color-mode="dark"] .yaniv-editor …` 等于要求另有一个外层祖先持有该属性——
    宿主页面不在契约里，实际永远匹配不到。`image-toolbar.css` 曾有一条：深色 resize handle
    想要 `#1f1f1f`，浏览器实测算出的一直是 `rgb(26, 26, 26)`（即 `--ye-bg`，本就已是正确深色，
    该规则删除即可）。这类错误不变量 26 的同值检查抓不到——它压根匹配不上浅色规则。
    静态护栏见 `styles/darkOverrides.test.ts`。
32. **`String.replace` 的替换串不得是运行时变量** — 字符串形式的替换参数里 `$&`、`` $` ``、
    `$'`、`$1` 是**替换模式**而非字面量，会被展开。替换串来自选项或宿主输入时，攻击面就是
    「把刚摘掉的原文再塞回去」：`replaceImageWithPlaceholder` 把公开选项 `imagePlaceholderHtml`
    直接当替换串，宿主传 `<span>$&</span>` 时实测 `<img src="secret.png">` 变成
    `<span><img src="secret.png"></span>`——占位彻底失效。写成函数形式（`() => placeholder`）
    没有任何展开语义，是根因修法。静态护栏见 `utils/htmlRegexSafety.test.ts`。
33. **用正则从 HTML 摘标签时属性区必须引号感知** — 朴素的 `[^>]*` 在**引号内**的第一个 `>`
    处收尾：`<img alt="a>b" src="x.png">` 只匹配到 `<img alt="a`，剩下的 `b" src="x.png">`
    作为**可见文本**留在文档里（实测），既是脏内容，也会把 Word 图片的本地路径
    （`file:///C:/Users/…`）泄漏成正文。统一用 `src/utils/htmlTagPattern.ts` 的 `TAG_INNARDS`
    拼属性区。静态护栏见 `utils/htmlRegexSafety.test.ts`。
34. **外部输入驱动的结构生成必须钳制取值范围** — 剪贴板与宿主传入的数值直接驱动建树循环时，
    畸形值等于拒绝服务。`transformLists` 用 `mso-list` 里的 `level{N}` 直接跑
    `while (level > stack.length)` 建嵌套列表，`level5000` 实测创建 5000 层嵌套 `<ul>`，
    序列化时 parse5 递归**爆栈抛 `RangeError`**（耗时 2.4s）；而 `transformPastedHTML`
    抛异常会让整次粘贴失败。按业务上限钳制（Word 列表最深 9 级），越界收敛而不是照单全收。
35. **设计 token 只能由 CSS 分层写，JS 不得内联覆盖** — `--ye-*` 由 `variables.css` 给基础值、
    `appearance/styles/*.css` 三套外观各自覆盖；元素上的内联 style 优先级高于**任何**选择器，
    JS 写一次就把整套外观按死。`useEditorPagination.initPageCssVariables()` 曾把 A4 常量
    （794 / 96 / 96 / 931）写到 `.document-container` 上，浏览器实测三套外观的文档尺寸
    **全部失效**：default 的 900px 页宽被压成 794px、48px 内边距被压成 96px，
    notion 的 708px 同样被压成 794px，连 word 自己的 939px 最小高度也被改成 931px。
    该函数已删除；正当的写入路径只有两条——custom 外观的变量注入，
    以及 `--ye-z-base`（公开 prop `zIndexBase` 的实现）。
    静态护栏见 `styles/designTokenWriteScope.test.ts`。
36. **ProseMirror 的 meta 键不能用 `Symbol()`** — 存取实现是
    `this.meta[typeof key == "string" ? key : key.key]`：symbol 走后一支，而 symbol
    没有 `.key` 属性，于是**所有** symbol 键共用 `meta["undefined"]` 这一个槽。
    实测任意 symbol、任意没有 `.key` 的裸对象、乃至字符串 `"undefined"` 都能读写它——
    `BYPASS_GUARD_META` 原本是 `Symbol()`，意味着只读事务守卫可被**任何**第三方 meta
    意外解除，而它还是公开导出的 API。改成带命名空间前缀的字符串（`"yaniv:bypassGuard"`）后
    类型也变诚实了：调用点不再需要 `as unknown as string`。

37. **`transaction` 是 `update` / `selectionUpdate` 的超集，同一个 handler 不得重复订阅** —
    实测（tiptap 3）：插入文本三个事件各发 1 次；只改选区发 `transaction` + `selectionUpdate`；
    `toggleBold` 发 `transaction` + `update`；纯 meta 事务只发 `transaction`；
    **唯一的例外是 `setEditable`——它不产生事务，只 emit `update`**。
    因此「同一 handler 既订 `transaction` 又订 `update` / `selectionUpdate`」在除
    `setEditable` 外的每一次编辑里都会白跑一到两遍。`OutlinePanel` 曾三个都订，
    每次按键 `syncItems` 跑 3 次、每次对所有标题 `getBoundingClientRect()`（三倍强制回流）。
    真要覆盖 `setEditable` 就用**另一个** handler 单独订 `update`。
    护栏 `composables/editorListenerScope.test.ts`。

38. **编辑器销毁时的清理要写在扩展的 `onDestroy`，不能写在 plugin view 的 `destroy`** —
    ProseMirror 在**插件集合变化**时会销毁并重建全部 plugin view
    （`updatePluginViews` → `destroyPluginViews`），而 `editor.registerPlugin()` 就走这条路
    ——`@tiptap/vue-3` 挂气泡菜单时正好会调它。实测把「通知外部浮层关闭」写进 plugin view 的
    `destroy` 会在每次注册插件时误发，把 `blockMenuHost` 缓冲的 `pendingOpen` 清掉，
    斜杠菜单再也弹不出来。`editor.isDestroyed` 不能用来区分：它在 plugin view 的 `destroy` 里
    三种路径下都还是 `false`。扩展的 `onDestroy` 只在 `editor.destroy()` 时触发一次
    （`registerPlugin` / `unregisterPlugin` / `setEditable` / `setOptions` 均不触发）。
    只有**归扩展自己所有、随编辑器一起消失**的状态（storage、装饰）才可以在 view 里清；
    通知活在编辑器之外的浮层必须走 `onDestroy`。

39. **command 里组合多个候选必须用注入的 `commands`，不能写 `editor.commands.x()`** —
    后者各自**立即 dispatch** 一个独立事务，而外层 `chain` / `first` 还持有一个基于**旧 state**
    的 tr，收尾 dispatch 它就抛 `RangeError: Applying a mismatched transaction`。
    `ListShortcuts` 的 `Shift-Enter` 曾这样写：代码块内每按一次就抛一次，
    而换行本身是成功的（第一个命令已独立 dispatch 过），异常也不冒泡到按键处理器
    ——文档完全看不出问题，只会变成一条未捕获错误刷控制台、被宿主的错误监控当成线上故障。
    正确写法：`editor.commands.first(({ commands }) => [() => commands.a(), () => commands.b()])`。

40. **antd 组件上的状态样式要按 `:where(…):not(:disabled):hover` 的 (0,3,0) 来算** —
    antd v5 是 CSS-in-JS，规则**不在** `dist/style.css` 里，只看本仓库 CSS 会把
    `.ye-dropdown-btn.is-active:hover` 误判成与 `.is-active` 重复的死声明。
    实际 `:where()` 特异性为 0、`:not(:disabled)` 计一个伪类，antd 的
    `.ant-btn-text:not(:disabled):hover` 是 (0,3,0)，**高于** `.is-active` 的 (0,2,0)；
    要压住它必须同为 (0,3,0) 且排在 antd 样式表之后。
    判定办法：起 examples dev server，把 `:hover` 等价替换成一个类（特异性不变）后做删 / 留对照。

41. **ESM 产物不压缩，但只有「附着在被输出节点上」的注释才进产物** —
    `vite.config.ts` 的 `minify: "terser"` 只对 CJS 生效：Vite 的 `vite:terser` 插件对
    `build.lib && format === "es"` 直接 `return null`（有意设计，保留 `/*#__PURE__*/`
    标注让接入方自行压缩）。CI 量的正是 `dist/useEditorKernel*.js` 这个 **ESM** 主内核文件（以及 Full 壳层 + 共享内核总和）。
    但「不压缩」**不等于**「每行注释都进产物」：Rollup 重新生成代码时只保留挂在输出
    AST 节点上的 leading comment，语句与语句之间的游离注释会被丢掉。第 11 棒实测
    （同一次 build 内做过有效性对照——把一个运行时字符串加长 40 字符，hash 变、
    gzip +5B，证明构建确实响应源码改动）：

    | 注释位置                         | 30 行中文注释的代价 | 文本进产物 |
    | -------------------------------- | ------------------: | ---------- |
    | `.ts` 语句之间                   |             **0 B** | 否         |
    | `.vue` `<script setup>` 语句之间 |             **0 B** | 否         |
    | 对象字面量的属性上               |           **209 B** | 是         |

    所以吃预算的是 `addAttributes()` / `addKeyboardShortcuts()` 这类**返回对象字面量**
    里逐属性写的注释（`lineHeight.ts` 就是这种），普通的函数体内、语句间注释是免费的。
    ⚠️ 本条原先记作「每行注释都原样进产物，10 行吃掉 471B」，是**错误归因**：
    同一条里就写着「单独还原 `listShortcuts.ts` 只差 2B」——那 471B 来自整批的**代码**
    改动，被算到注释头上了。定位涨幅不能只还原单个文件（chunk 划分是全局优化结果），
    但也不能因此把整批的差额归给其中任意一项，**必须逐项单独验证**。

42. **定义了的 `--ye-*` token 必须有人 `var()` 引用** — 零消费方的 token 不报错、
    没有任何视觉表现，只会一直躺在 `variables.css` 里冒充「设计系统」，
    还会诱导后来者去覆盖它——覆盖一个没人读的自定义属性完全没有效果。
    一次扫出 16 个，三类都不是笔误而是「写了一半」：**同名近似的重复定义**
    （`--ye-table-selected` / `--ye-outline-offset`，真正在用的是 `*-bg` / `--ye-media-*`）、
    **成套定义但整套没用**（`--ye-spacing-xs/sm/md/lg/xl` 全部零引用，间距一律硬编码）、
    **配了值却没写规则**（`--ye-border-focus` 三套外观各配了色而编辑区有意 `outline: none`；
    `--ye-selection` 配了亮/暗两套却没有任何 `::selection` 规则）。
    判据双向：CSS 的 `var()` 与 JS 里字符串形式的读写都算消费；
    扫描范围含 `examples/`——demo 是宿主用法的正式示范，被它用到就有对外价值
    （`--ye-radius-lg` 正是这种情况）。护栏 `styles/tokenConsumers.test.ts`。
    ⚠️ **消费方只认代码里的引用，注释与测试都不算。** 「JS 字符串读写」那一条的正则
    带反引号（``/["'`](--ye-[\w-]+)["'`]/``），而本仓库的中文注释通行写法正是
    Markdown 风格的 `` `--ye-x` ``——注释里提一句就被当成了消费方。第 13 棒因此
    漏掉了 `--ye-caret`：它按形状 C 在三处分层声明好了，全仓却没有任何规则读它，
    而 `variables.css` 的一段注释里恰好写着 `` `--ye-caret` ``。
    测试文件同理：断言正则里出现一次 `var(--ye-x)` 就能让死 token 永久免检。
    扫描器现已先掩注释、并整体跳过 `*.test.ts`。

43. **编辑器的持久状态不得存在组件本地 ref 里** — 工具栏组件会被卸载重挂，而编辑器实例
    与它的历史栈、选区、内容都活得更久。把「编辑器发生过什么」记在组件本地，重挂一次就归零，
    UI 于是与编辑器真实状态脱节。`UndoRedoButton` 曾用一个 `hasRealEdit`
    （首次收到 `update` 才置 true）与 `can().undo()` 相与，本意是挡「初始化时的误判」——
    而那个场景根本不存在：空文档、带 `content`、带多段内容三种建法下
    `can().undo()` 初始都是 `false`。它挡住的反而是真场景：`mode` 在 edit / preview
    之间往返会把整个编辑 chrome 卸载重挂（`showEditChrome = mode === "edit"`，
    而 `sessionKey` **不含** `mode`，编辑器实例与历史原样活着），
    重挂出来的撤销按钮却因为标记归零而变灰，用户撤销不了自己刚写的东西。
    按钮可用性这类派生 UI 状态**只能**从编辑器当场问出来（`can()` / `isActive()`），
    组件本地 ref 只配缓存那次询问的结果，不能参与判定。
    反例辨析：`LinkBubbleMenu` 换实例时关掉 modal、`useControlledContent`
    换实例时清空内容签名，重置的都是**瞬态 UI / 新实例的新基线**，不是编辑器的持久事实。

44. **`rebuild()` 一旦把旧编辑器从 `editor.value` 摘下来，就要对它负责到底** —
    摘走之后除了这一次 rebuild 再没有人持有它：更新的那次 rebuild 读到的
    `editor.value` 已是 `null`，`onScopeDispose` 同理。因此**取内容快照**与
    **销毁旧实例**都必须由 rebuild 自己完成，且不能写在取消检查（`myGen !== generation`）
    之后——切换语言时两次 rebuild 必然重叠（语言**代码**同步变、语言**包**异步落地），
    被取代的那次直接 `return`，曾因此留下 `isDestroyed === false` 的完整编辑器，
    带着 ProseMirror 插件、DOM 监听与扩展定时器常驻，每切一次语言泄漏一个。
    快照同理：它曾是「调用方先设好、rebuild 再读」的隐含契约，三个调用点只有一个遵守，
    于是切语言时用户内容整份丢失。**`await nextTick()` 也必须在 `try` 内**：
    它交出的是当次 flush 的 promise，这一轮里任何组件更新抛错都会让它 reject，
    而调用点是 `void rebuild()`——异常无人接管，`status` 永久停在 `"loading"`（白屏骨架）。
    建不出来是允许的，但必须落到 `"error"` 这个确定终态并让用户能重试。
    ⚠️ 当初击中它的那个渲染错误后经真实浏览器复验，是 **jsdom 特有**的
    （见不变量 45 的更正）。但**错误处理的完整性与触发源是什么无关**：
    rebuild 不该因为任何一个异常就永久停在 `"loading"`，本条独立成立。

45. **把 DOM 搬进 overlay portal 的浮层，其「编辑器是否存在」的条件要在父级判一次** —
    `bubble-menu` 系组件（`ImageToolbar` / `VideoToolbar` / `LinkBubbleMenu` /
    `TableToolbar` / `FloatingMenu`）通过 `appendTo` 把自己的 DOM 移到 portal，
    Vue 的 vnode 树却仍以为它在原位。session 重建时 `EditorEditChrome` 的
    `:key` 变化与 `editor` 置 null 同时发生，若让 chrome 带着 `editor === null`
    再渲染一帧，这些浮层要在**已被摘走的容器**上补插 `v-if` 的注释占位符，
    抛出 `Cannot read properties of null (reading 'insertBefore')`。
    这一帧本就没有意义——`EditorEditChrome` 里每个子节点都写着 `&& editor`，
    说明整个组件都依赖它，条件应该提到父级判一次，而不是在 9 个子节点各写一遍。

    ⚠️ **更正（第 13 棒实测）**：上面这个 `insertBefore` 错误**只在 jsdom 里出现，
    真实浏览器（Chromium）不发生**。第 13 棒补 e2e 时做了对照——把本条修复回退掉，
    在真实浏览器里切 locale 往返 3 轮、切 mode 往返 3 轮，
    `error` / `unhandledrejection` / `console.error` 全部为空，编辑器也从未卡在骨架屏。
    所以本条的价值不是「修了浏览器里的崩溃」，而是**消除一个本就没有意义的渲染帧**
    ——这个判断独立成立，修复保留。
    **教训：jsdom 里观察到的渲染错误，必须在真实浏览器里复验后才能称为「缺陷」。**
    jsdom 没有真实布局、patch 时序也不同，它报的错可能是它自己的。

46. **文本编辑的视觉反馈（选中底色、光标色）必须跟着外观的品牌主色走** —
    `--ye-selection` 与 `--ye-caret` 都在三套外观 × 明暗两态各有一份值，
    RGB 恒等于同一作用域的 `--ye-primary`，只有透明度分档（选中底色亮 30% / 暗 40%，
    深色底上同样的半透明色看起来更弱，要给得更足）。
    写**字面值**而不是 `color-mix(… var(--ye-primary) …)`：构建 target 是
    chrome105 / safari16 / firefox110，都低于 color-mix 的支持线。
    代价是与主色脱钩——改了主色忘了改选中色不会报错，只会露出一抹旧品牌色，
    这份「本该由 var() 保证的一致性」由 `styles/selectionColor.test.ts` 补上。
    `::selection` **只设 `background-color`、不设 `color`**：压掉文字色会把代码块的
    语法高亮、链接色、AI 高亮一起抹平。浏览器实测六种组合的选中文字对比度
    7.08~~13.92，全部远超 WCAG AA 的 4.5；真正卡住取值的是「选中背景 vs 正常背景」
    的可辨识度（30/40% 下为 1.45~~1.97）。
    `::selection` 不继承，必须同时写根节点自身与后代两条选择器；
    且规范只保证它认得 color / background-color / text-decoration / text-shadow，
    不能用 `background` shorthand。

47. **`setContent` 换掉整份文档时，撤销历史要跟着清空** — 替换后那些历史步骤指向的是
    另一份内容，撤销回去没有意义；prosemirror-history 也确实做不到——整文档替换会把
    已有步骤全部 rebase 成空，撤销时文档一动不动。但它的**事件计数还在**，于是
    `can().undo()` 仍返回 `true`：撤销按钮亮着、点一次毫无反应、再看才变灰。
    按钮在说谎，这不是可以接受的小瑕疵。
    重置走的是 prosemirror-history 留给自己 undo/redo 命令的入口
    （`tr.setMeta(historyKey, { historyState })`），干净的 `HistoryState` 从一个
    **只装 history 插件**的临时 `EditorState` 里取——`EditorState.create` 会重新
    init 插件，拿到的正是初始态；只放这一个插件是为了不触发其他插件 init 的副作用。
    全程公开 API，不碰未导出的 `HistoryState` / `Branch`。
    `@tiptap/pm/history` 没有导出 `historyKey`，只能按插件 key 名（`history$`）
    从 `state.plugins` 里认；认不出来就当宿主关掉了撤销能力，静默跳过。
    推送**之后**用户新写的内容必须照常可撤销——这是判断实现对不对的关键用例。

48. **间距不做 token 化，改用棘轮护栏挡熵增** — 真正需要随外观变化的间距早就是
    token 了（`--ye-doc-page-padding` / `--ye-doc-padding-top` 等，三套外观各配各的）；
    剩下 400 余处硬编码全是组件内部实现细节（工具栏按钮 padding、下拉 gap），
    既不随外观变，宿主也没有覆盖它们的需求。再包一层 `var()` 只是多一层间接、
    多吃产物预算，换不来任何可覆盖性——正是不变量 42 要防的那种「冒充设计系统」。
    间距真实的风险是**熵增**：随手写下的 `5px` / `11px` 会长期留下，
    久而久之同类元素各不相同而无人察觉。
    护栏 `styles/spacingScale.test.ts` 锁住**值的集合**（常用阶梯
    0/1/2/4/6/8/10/12/14/16/24 + 16 条带理由的例外），写出集合外的新值就转红，
    逼作者回到清单确认「能不能复用已有档位」。
    ⚠️ 例外清单里的值**不要凭「看着不齐」去改**：逐处核对过，`-1px` 是边框补偿、
    `36/28/22/18` 是 default 外观标题的递减节奏、`40px` 是给代码块语言标签让位、
    `11px` 是对齐 antd 组件自身尺寸。改它们需要设计依据。

49. **要把一个模块移出主 chunk，它的静态引用必须一个不剩** — 只要还有任意一处
    `import X from "…"`，Rollup 就把 X 留在主 chunk，其他地方的 `defineGatedAsyncComponent`
    等于白写。实测 `ColorPicker`：只把 `ToolbarNav` 改成异步，主 chunk 只掉 **33B**；
    连 `FloatingMenu` 一起改掉，掉 **3109B** 并生成了独立 chunk。
    ⚠️ 还要注意 **barrel 的连带**：动态 import 若写成
    `import("@/components/editor/color").then((m) => m.ColorPicker)`，
    而同一个 barrel 里的 `ColorIcons` 是静态引用（图标画在按钮上，首屏就要），
    整个 barrel 连同 ColorPicker 都会留在主 chunk。**动态 import 要指向具体文件。**
    改完必须 `pnpm run build` 复量，并确认 `dist/` 里真的多出了那个独立 chunk
    ——「省了几十字节」就是没分割成功的信号。

50. **改块类型要搬运行内内容，不能按 `textContent` 重建** — 用文字重建会把 mark
    （加粗、斜体、链接的 `href`）、行内节点（换行、mention）全部丢掉，多块源
    （列表、表格、引用）还会把各块的文字粘成一段。正确做法是取源块的行内 `Fragment`
    按源块切分，逐个包进目标块类型。两个例外要单独处理：
    - `codeBlock` 的 content 是 `text*`、`marks: ""`，只能收纯文本，换行用 `\n`；
    - 反过来，从 `codeBlock` 出来的文本里带字面 `\n`，搬进段落/标题前必须换成
      `hardBreak`——实测 `<p>a\nb</p>` 经 `getHTML()` → `setContent()` 往返一次
      就变成 `<p>a b</p>`，换行**永久丢失**（HTML 解析把换行当普通空白折叠）。

51. **指针落在自己弹出的浮层上时，不得按指针坐标重新做元素命中** — 浮层往往比
    触发它的元素高一个数量级（实测：段落 26px、块菜单 139px、块选择器 340px），
    按指针 Y 去探内容会命中浮层**下方**的元素，于是「鼠标刚移向菜单，菜单就没了」。
    判定「是不是自己的浮层」要把这条链上的每一层都算进去——触发器、菜单、菜单唤起的
    二级面板都算。`DragHandleExtension` 的 `isPointerOverOwnSurfaces` 是这条的实现，
    `mousemove` / `mouseleave` / `mousedown` 三条路径共用同一个判据。

52. **挂到 `document.body` 的临时 DOM，必须由创建者持有引用并在销毁时收回** —
    它不在编辑器根节点内，编辑器卸载不会带走它。用 `document.querySelectorAll(...)`
    全局清理有两个毛病：销毁路径上没人调用时会永久泄漏，而同页多实例时又会误删
    别的实例正在用的那一份。实测 `.drag-handle__drag-image`（整个块的深拷贝）两种
    都中了。持引用后 `dragend` / 停止交互 / `destroy()` 三处收敛到同一个 `remove`。

53. **控制器里的异步句柄，结束时要按身份清，不能无条件置空** — v0.4.x 的历史单例
    `aiSuggestionManager` 曾只存一个 `AbortController`（v0.5.0 已迁移至实例级
    `AiSessionController`，同理适用于 `WordButton` 并发导入等异步控制器）。换流的时序是：
    新流设句柄 → 旧流被 abort → 旧流的 fetch 以 `AbortError` 走 `onError` / `finally` 并在那里清句柄，
    而此刻句柄已经是**新流**的。无条件置空等于把新流的取消能力或加载锁定一起扔掉。
    正确写法是按身份匹配（`this.abortController === 传入的` / `activeImportController === controller`
    才清空）。已立护栏禁止 `setAbortController(null)` 出现在源码里。

54. **持久化用户选择要存标识符，不要存界面文案** — 显示名随 locale 变，标识符不变。
    翻译目标语言曾经存的是标签（如「英语」），切换编辑器语言后按钮显示成
    「Translate to 英语」、菜单里的选中标记也反查不到，而且这份配置是持久化的，
    错乱会一直跟着用户走。判据：**这个值是拿来"记住用户选了什么"的，还是拿来"给人看"的**
    ——前者一律存 code，显示时再 `t()`。

55. **失败路径必须有用户可见的反馈，而且要覆盖每一条** — 媒体上传把
    `show-upload-list` 关掉之后，antd 把文件标成 error 用户根本看不见，`catch` 里
    只有 `onError?.(e)` 就等于完全无声：弹窗照常关闭、内容没插入、界面上什么也没有。
    `messages.imageUploadFailed` 这条文案**早就写好、零消费**——文案存在而无人使用，
    是「有人要了但没接上」的信号（不变量 26 的同型）。
    ⚠️ 同一个返回值不要同时表示「用户取消」和「操作失败」：调用方分不开，
    失败就会被当成取消静默掉。分不开时，提示要放在最靠近失败点、还知道原因的地方。

56. **组件卸载时要清掉自己排的定时器，判据看「这一个」而不是「总数」** —
    关菜单时清、卸载时不清，是同一个清理只做了一半（`ToolbarDropdownButton` 的
    子菜单延时收起）。⚠️ 验证时不能断言 `vi.getTimerCount()` 的**总数**下降——
    卸载时 antd 与 Vue 自己也会清一批，总数无论如何都会掉，没写清理照样绿。
    盯组件排的那一个（按它独有的延时值认出来），看它的 id 有没有被 `clearTimeout`。

57. **可访问名承诺了什么，键盘就要能做到什么** — `MathNodeView` 的公式是个
    `<button aria-label="编辑公式">`，而键盘激活它只会选中节点：真正的编辑入口
    只有 `dblclick`，**双击没有键盘等价物**。空公式的占位文案也一直写着
    「点击编辑公式」，而单击同样不进编辑。补键盘路径（Enter / Space）比改文案彻底：
    改文案只是不再说谎，键盘用户依然没有入口。
    ⚠️ 同类问题还有 Vue 模板的 `.ctrl` 修饰符——它不匹配 Mac 的 Cmd，
    要 `.ctrl` 与 `.meta` 各写一条（tiptap 侧的 `Mod-` 前缀自带这个映射，模板侧没有）。

58. **命令实现只能写自己那条 transaction，不许在里面再调 `editor.commands.*`** —
    tiptap 的 `CommandManager` 在 `editor.commands` 这个 getter 里就按当前 state
    造好一条 tr，命令回调返回后**无条件派发**（不看它有没有内容）。于是
    「命令里再调命令」会排成：外层 tr 先造好（带着那一刻的选区）→ 内层现造一条、
    立刻派发、改掉选区 → 外层随后派发，把旧选区原样盖回去。doc 没变，
    因此连 `Applying a mismatched transaction` 都不会报，只表现为「点了没反应」。
    历史事故：`searchReplace` 的 `focusSearchHit` 这么写，导致查找面板的
    「上一处 / 下一处 / 替换」选区一动不动（真实 Chromium 实测，命中在 263–268，
    光标停在 1）。正确写法是往 props 给的 `tr` 上写，或用 props 的 `chain` / `commands`
    （它们共享同一条 tr）；DOM 焦点这类非事务副作用放到 tr 落地之后的下一帧。
    静态护栏：`src/extensions/commandTransactionScope.test.ts`（跟随同文件的辅助函数，
    因为事故正是藏在辅助函数里）。

59. **可选 Peer 依赖必须采用函数内纯动态导入并执行运行时导出符号守卫** —
    `katex`、`docx`、`mammoth`、`file-saver` 等 `optional peerDependencies` 严禁在任何模块
    （哪怕是动态加载的子 chunk）顶层出现静态 `import`，也严禁在产出的 `.d.ts` / `.d.cts`
    中泄漏其类型引用；否则未安装可选包的消费端在 `vite build` 或 `tsc`（`skipLibCheck: false`）
    阶段会直接构建失败。同时 Vite 生产构建会将未安装 optional peer 的动态 `import("pkg")`
    替换为返回空对象 `{}` 的 shim（不触发 `catch`），因此 `await import(...)` 后必须显式校验
    目标导出符号（如 `typeof api?.renderToString === "function"`），缺包仅在对应功能级降级或通过实例
    `overlayFeedback` 提示，绝不得将已就绪的编辑器 Session 置为 `"error"`。

60. **同构展示层 `/content` 严守零编辑器内核与零浏览器 DOM 自包含边界** —
    `src/content/`（对应公开子路径 `@yanivjs/yaniv-editor/content` 与 `content.css`）的源码闭包、
    构建产物 chunk 闭包与 `.d.ts`/`.d.cts` 类型闭包禁止引入任何 `@tiptap/*`、`prosemirror-*`、
    `reka-ui` 或 `src/` 下其他编辑器层模块，也禁止依赖浏览器 `DOMParser`、`window`、`document`
    或 Node 专属 `node:*` 内置模块。HTML 解析、清洗与序列化统一采用纯数据 WHATWG HTML5 AST
    流水线内聚编译，保证 Node 22 SSR（无全局 DOM）、Edge Workers 与浏览器 ESM/CJS 输出逐字节一致。

61. **样式属性与 URL Sink 白名单必须贯通 Schema、JSON 适配与事务补偿三道防线** —
    URL 校验必须先剥离全部 ASCII 控制字符（防 `java\tscript:` 折叠绕过）、拒绝 `/\` 等反斜杠伪相对路径
    并以固定安全 base 经 WHATWG `new URL()` 验证同源不逃逸，且严格按 `a:href`、`img:src`
    （禁 `data:image/svg+xml`）、`video:src`、`video:poster`、`iframe:src` 分级校验（静态展示面默认禁 `blob:`）。
    一切会拼入 `style` 字符串的编辑器节点/Mark 属性（如 `fontSize`、`lineHeight`、`color`、`backgroundColor`、
    `fontFamily`、`textAlign`、媒体 `width`/`height`/`align`）及 `Embed` 节点属性，必须同时在
    `parseHTML`/`renderHTML`、`adaptJsonToSchema` 与 `appendTransaction` 补偿插件三处强制执行单属性文法与数值上限校验，
    严防外部 JSON 通过属性值拼接多重 CSS 声明（如 `"14px; position:fixed; inset:0"`）劫持宿主界面。

62. **全仓零重型 UI 组件库依赖与单文件纯函数式 SVG 图标契约** —
    编辑器及演示宿主严禁引入 `ant-design-vue`、`@ant-design/icons-vue` 等带全局样式/运行时状态的重型组件库
    （护栏：`src/noAntdDependency.test.ts`）。所有交互控件统一基于标准上游无头原语 `reka-ui` 与
    `--ye-*` 设计 token 封装于 `src/components/primitives/`；所有图标必须以独立单文件无状态纯函数组件
    存放于 `src/shared/icons/<IconName>.ts`（确保按 chunk 精确 Tree-shake），且模态框必须携带 `aria-modal="true"`
    与必填本地化 `closeLabel`（严禁硬编码英文无障碍回退）。

63. **双模安全 Portal 挂载守卫（`isConnected === true`）与零 `document.body` 逃逸** —
    所有 `reka-ui` `*Portal`（`DialogPortal`、`PopoverPortal`、`TooltipPortal`、`SelectPortal`、`DropdownMenuPortal`）
    必须通过 `useResolvedPortalTarget` 解析目标容器，且模板必须同时绑定 `:to="portalTarget"` 与
    `v-if="portalTarget..."` 门控（护栏：`src/portalOwnership.test.ts`）。`useResolvedPortalTarget`
    必须校验目标元素 `el instanceof HTMLElement && el.isConnected === true`：在 `EditorShell` 内绑定至实例
    `.yaniv-editor__overlay-portal`；在独立 `createApp` 浮层（如 AI 建议框）接受显式 `portalTarget`；
    脱离 `EditorShell` 独立使用时回退至组件本地零尺寸锚点 `localHostRef`（继承当前 DOM 作用域 token），
    任何生命周期阶段均 100% 阻断 `reka-ui` 默认回退 `"body"`。

64. **针对标准上游 `reka-ui` 的五态编辑器焦点与选区恢复状态机** —
    严禁依赖任何针对 `reka-ui` 的私有 patch。浮层交互由 `useEditorFocusRestore` 统一协调五种焦点迁移意图：
    ① 打开浮层前记录触发器与 ProseMirror `SelectionBookmark`；② 执行编辑器命令关闭时，先恢复选区并将焦点移入
    `editor.view.dom` 再执行命令与关闭，并拦截 `onCloseAutoFocus` 防止触发器抢回焦点；③ 按 `Esc` 或取消关闭时
    将焦点归还触发器按钮；④ 点击浮层外部关闭时放行用户真实点击落点，不强拉焦点；⑤ 非模态浮动面板（如查找替换）
    允许面板输入框与正文交替聚焦而不误清搜索高亮。

65. **`appearance="shadcn"` 双代色值模式、明暗单源观测与自有内联变量精确回收** —
    `appearance="shadcn"` 通过 `shadcnColorFormat` 同时支持 Tailwind v4 完整颜色值（`"css-color"`，默认）
    与 v3 裸 HSL 通道（`"hsl-channels"`）。`colorMode="auto"` 由 `useResolvedColorMode` 单源驱动：优先沿宿主祖先链
    （跳过编辑器根自身防自环）通过 `MutationObserver` 监听 `.dark` / `.light` / `[data-color-mode]` / `[data-theme]`，
    无宿主标记时才回退 `prefers-color-scheme`；当显式指定 `light`/`dark` 且与宿主作用域相反时，设置
    `data-shadcn-explicit-override="true"` 启用权威内置调色板以阻断宿主反向变量污染。`applyAppearance.ts`
    通过元素非枚举 `Symbol("yanivOwnedCustomAppearanceVars")` 追踪编辑器写入的内联 CSS 变量，在删减键名或切换外观时
    精确移除旧内联属性且不触碰宿主自有 `style`。

66. **Full / Inline / Static 三份样式入口根作用域互斥与任意加载顺序不变性** —
    Full 文档排版（`.yaniv-editor.document-layout .ProseMirror`）、Inline 紧凑评论排版（`.yaniv-inline-editor .ProseMirror` / `.ProseMirror.inline-prose`）
    与静态零内核展示排版（`.yaniv-prose`，源文件 `src/styles/prose-entry.css` → `dist/content.css`）构成三条互不重叠的根作用域。
    编辑态块级样式（`callout.css`、`toggle.css`、`column.css`、`embed.css`、`mention.css`）严禁书写裸类名或裸 `[data-color-mode="dark"]`，
    静态展示表 `.yaniv-prose` 严禁混入任何编辑态交互控件样式（如 `.column-resize-handle`、`.table-bubble-menu`），且必须在 `.yaniv-prose`
    根节点重声明全部纯别名 token。同页按任意顺序共存加载三份 CSS 时，`getComputedStyle` 必须 100% 恒定（E2E 护栏：`e2e/css-coexistence.spec.ts`）。

67. **`@yanivjs/yaniv-editor/content` 自包含零编辑器内核闭包与三阶段 HAST 来源隔离** —
    `src/content/` 源码及其编译产物 `dist/content.{esm.js,cjs,d.ts,d.cts}` 严禁引用 `src/content/` 外部编辑器模块、
    `@tiptap/*`、`prosemirror-*`、`reka-ui`、`node:*` 内置模块或顶层静态导入 optional peer（护栏：`src/content/contentEntryZeroEditorKernel.test.ts`）。
    展示渲染强制遵循三阶段单向隔离流水线：阶段 A 先经 HAST 白名单剥离一切危险标签/属性与用户伪造的 `.katex*`/`.hljs*` 生成树；
    阶段 B 补齐标题安全前缀锚点、Callout 独立图标与纵向 `.callout-block__body`、原生 `<details.toggle-block>`、Embed 默认书签卡（受控白名单才允许沙箱 `<iframe>`）
    与只读 `taskList`；阶段 C 仅消费阶段 A+B 产出的干净 `data-latex` 与代码块纯文本，在函数内动态加载 `katex`（强制 `trust: false`、每次全新空 `macros: {}`、
    几何白名单沙箱）与 `lowlight`，辅以有界 LRU 缓存与组件 `generation` 并发取消保护。

68. **`toPortableHtml` 结构化 HAST 样式合并与有损降级显式诊断契约** —
    跨端便携 HTML 生成（`"web-portable" | "wechat-mp"`）必须在阶段 A+B 清洗后的 HAST 树上做结构化键值 `style` 合并
    （保留图片/文本既有合法 `width`/`height`/`color`/`text-align` 并结合 `<colgroup>`/`colSpan`/`rowSpan` 二维网格计算表格跨列像素宽度），
    严禁使用正则表达式拼接或替换 HTML；目标平台发生任何交互或语义有损展开（如 `<details>` 展开、外链剥离、复选框转符号）必须通过返回值的
    `warnings` 数组如实汇报代码与次数，且便携输出严禁回写覆盖规范编辑源。

69. **Registry 显式宿主声明、`ui-only` 隔离与结构化确定性 `sessionKey` 单一真源** —
    每条 `CapabilityDefinition` 必须显式声明非空 `hosts: ReadonlyArray<"full" | "inline">` 与可选 `kind: "extension" | "ui-only"`，
    禁止靠 `id.startsWith("inline-")` 字符串前缀猜宿主；`resolveEnabledCapabilities(host, gates, capabilities)` 为驱动 `buildExtensions` 与
    `computeSessionKey` 的唯一真源（`ui-only` 能力如 `inline-emoji` 仅驱动工具栏显隐、不注册空扩展、不抖动 `sessionKey`）。`computeSessionKey`
    必须采用递归对象键排序的 `stableJsonStringify` 确定性序列化，杜绝 `|` / `,` 分隔符碰撞；`src/inline.ts` 禁止对重型可选评论积木做顶层静态重导出
    （护栏：`src/capabilities/capabilityHostMatrix.test.ts`、`src/core/runtime/sessionSignatureDeterminism.test.ts`）。

70. **固定实例级 `contentFormat`、`doc.eq` 语义短路受控同步与 IME 合成期缓冲** —
    受控编辑器在实例生命周期内固定 `contentFormat`（Full 默认 `"json"`，Inline 固定 `"html"`，禁止每帧靠 `typeof` 猜格式或运行期篡改格式），
    显式区分 `content === undefined`（非受控）与 `content === ""`（受控清空为空段落文档）。外部受控输入解析为 `targetDoc` 后必须先检查
    `editor.state.doc.eq(targetDoc)`：相等时零事务直接返回（不 `dispatch`、不动光标位置、不清 Undo 历史、零回声）；不等时派发携带递增
    `EXTERNAL_CONTENT_META` 的替换事务并抑制回声；中文 IME `compositionstart` 至 `compositionend` 期间必须缓冲外部受控修订防打断组词；
    Full 的 `@update-html` 仅在宿主实际监听或 `contentFormat === "html"` 时按需惰性序列化。

71. **两阶段 `lastGoodSnapshot` 恢复、`extraExtensions` 递归子树守卫与关闭 gate 原子节点防静默蒸发** —
    `useEditorSession` 仅在新 `Editor` 构造、`onReady` 与初始 `phase` 全部提交成功且 `generation` 有效后才推进 `lastGoodSnapshot`；
    任何构建期或初始化失败强制 `destroy()` 半成品实例、保留既有 `lastGoodSnapshot` 并输出细化错误诊断（`dependency-missing` /
    `extension-conflict` / `content-incompatible` / `runtime-error`）。`extraExtensions` 支持 `{ key, revision, create }` 稳定描述符，
    构建期递归遍历 `addExtensions()` 子树前置检测扩展重名与具名 `PluginKey` 冲突并统一挂载 `preview` 只读事务守卫；运行时关闭能力 gate
    若将导致当前编辑快照中已有的无子原子节点（`image`、`video`、`math`、`embed`、`mention` 等）丢失，必须显式触发 `content-incompatible` 拒绝静默蒸发数据。

72. **Mention 实例级键盘所有权零假数据与统一受控图片导入管线** —
    `Mention` 候选浮层的键盘导航（`ArrowUp`/`ArrowDown`/`Enter`/`Escape`）必须收敛于所属聚焦且 `editable` 实例的 ProseMirror `handleKeyDown`
    插件（过滤 `event.isComposing`），严禁在组件内绑定 `window` 全局 `keydown` 监听；未注入或传空 `mentionItems` 时一律返回 `[]` 显示本地化「无匹配结果」，
    严禁回退任何硬编码业务假数据。图片本地选择、拖拽（`handleDrop`）与粘贴（`handlePaste`）统一收口至 `executeImageUploadWorkflow`，
    执行光栅图片 MIME 白名单（拒绝 `image/svg+xml`）与字节上限校验、实时事务映射插入锚点、绑定 `(editor, isEditable)` 取消保护并校验插入命令真实返回值，
    未配置 `uploadImage` 时仅允许 `blob:` 会话预览提示，严禁向文档直塞 Base64 DataURL。

73. **前后端同构 `Intl.Segmenter` 字素簇 `maxLength` 零静默裁剪与动态免重建 `placeholder` / `editorProps`** —
    Full 与 Inline 共用 `countGraphemes` / `countDocumentGraphemes`（基于 `Intl.Segmenter` 字素簇计数，ZWJ 组合 Emoji 与行内原子节点均计为 `1`）；
    `MaxLengthGuard` 绝不静默裁剪历史超长旧文档（允许用户删减并放行外部权威受控同步，仅拦截继续变长的用户输入）。`maxLength`、`placeholder`
    （`""` 显式禁用占位）与安全 `SafeHostEditorProps`（深合并保留核心布局类名，事件钩子由队尾 `HostEditorPropsBridge` 后置动态委托）均支持运行期动态更新且零 Session 重建。

74. **双宿主壳层物理隔离、四层固定 DOM 时序与 `/inline` 零 Full 静态启动闭包契约** —
    Full 与 Inline 宿主物理拆分为独立的 `FullEditorShell.vue` 与 `InlineEditorShell.vue`，底层共享无 UI 内核 `useEditorKernel.ts`（旧单体 `EditorShell.vue` 已删除）。
    双宿主根节点必须严格保持四层固定 DOM 挂载顺序：`1. Overlay Portal`（先于 Chrome 挂载，供子组件 `setup` 期读取）→ `2. Chrome 容器`（`v-show="sessionStatus !== 'loading'"`，严禁改 `v-if`；编辑工具层以 `chrome.showEditChrome && editor` 双重守卫）→ `3. Loading Skeleton` → `4. Error & Retry`。
    `useEditorKernel` 在根 `setup` 同步阶段一次性完成 `provideEditorRoot`、`provideOverlayPortal`、`provideSessionBlobRegistry`、`--ye-z-base` 写入、`provideEditorLocale`、`useEditorAppearance` 与 `provideYanivEditor`；`FullEditorShell` 在根 `setup` 同步调用 `provideOutlinePanel`、`provideFindReplacePanel`、`provideBlockMenuHost`（绝不下沉至 `v-if` 子树）。
    `BuildExtensionsCtx` 拆分为 `BaseBuildExtensionsCtx` 与可选 `FullOnlyBuildExtensionsCtx`（Inline 外部拼装零假桩）；`src/inline.ts` 及 `dist/inline.{esm.js,cjs}` 的静态启动闭包严禁触达任何 Full 专属壳层、分页、面板或预设配置模块（护栏：`src/capabilities/capabilityHostMatrix.test.ts`、`src/core/shell/editorShellSplit.test.ts`、`scripts/check-dist-entries.mjs`）。

75. **`ResizeObserver` 单帧页码估算、缩放逆变换坐标系、`DragHandle` 映射书签与原生菜单 ARIA 状态机契约** —
    `useEditorPagination` 严禁在每次击键的 `editor.on("update")` 中同步测量 DOM，必须通过绑定会话 `generation` 的 `.ProseMirror` `ResizeObserver` + 单帧 `requestAnimationFrame` 合并计算（`offsetParent === null` 或 `clientHeight === 0` 时跳过更新保留上次有效页数，分母经 `Math.max(1, A4_HEIGHT_PX - paddingY)` 守卫，卸载同步 `disconnect` + `cancelAnimationFrame`）。
    凡处于 `transform: scale()` 缩放工作区内的绝对定位控件（`DragHandleExtension`、`CodeBlockLanguageBadge`）及位移交互（`ResizableImage` Pointer Events + `setPointerCapture`）必须统一经 `src/utils/zoomCoordinates.ts` 执行视口视觉坐标 ↔ 局部布局坐标逆变换；所有 `position: fixed` 浮层定位必须经 `src/utils/floatingMenuPosition.ts` 兼容 `visualViewport` 与 transformed 外层包含块。
    `DragHandleExtension` 打开块菜单或 `+` 插入选择器时必须在实例 Plugin State（`dragHandleKey`）中锁定目标书签并随每笔 `tr.mapping` 实时映射及执行 `node.eq(initialNode)` 身份复核（目标被覆盖、整文档替换或删除时立即关闭浮层，严禁闭包持有过期静态整数偏移）；隐藏态手柄必须保持 `tabindex="-1"`、`aria-hidden="true"` 与 `visibility: hidden` 退出 Tab 序，动态原生块菜单严禁嵌套 `<button>` 并须提供完整 WAI-ARIA Menu 键盘状态机；所有 `rAF`、`setTimeout` 与 `ResizeObserver` 句柄必须在销毁时按具体 ID 显式释放（护栏：`src/extensions/asyncHandleLeakGuard.test.ts`、`e2e/zoom-and-handle-governance.spec.ts`）。

76. **同构双向 Markdown AST 转换引擎、`allowDangerousHtml: false` 安全沙箱与多源剪贴板优先级路由契约** —
    公开子入口 `@yanivjs/yaniv-editor/markdown`（`src/markdown/`）提供零 DOM 依赖、ESM/CJS 同构双向转换管线（`parseMarkdownToDoc` / `parseMarkdownToSlice` / `serializeDocToMarkdown`）与多源剪贴板路由（`classifyClipboardForMarkdown` / `MarkdownPaste`）。
    安全与 Schema 硬约束：① 强制 `allowDangerousHtml: false`，原始 HTML 标签一律按纯文本保留，写出严禁回退吐出原始 HTML；② 顶层块级公式 `$$...$$` 必须包裹进 `paragraph` 生成 `math({ latex, block: true })`，严禁将 `inline: true` 的 `MathExtension` 直接作为 `doc` 顶层块节点插入；③ 图片与媒体 URL 统一经静态安全白名单 `normalizeSafeMediaUrl(..., { surface: "static" })` 校验（拒绝 `blob:`、`javascript:`、`data:image/svg+xml`），`profile: "ai-strict"` 下强制剥离一切自动加载媒体；④ 未注入受权 `mentionResolver` 时严禁从普通 `@handle` 文本伪造 `Mention` 节点与用户 ID；⑤ 所有不可逆样式/结构展平（合并带底色表格、Toggle、分栏、Video/Embed、纯视觉 Marks）必须返回结构化 `warnings` 诊断。
    剪贴板优先级与历史封口：`MarkdownPaste`（`priority: 90`）必须严格礼让 `data-pm-slice`、媒体文件、`OfficePaste`（`1000`）、`PasteImage`（`100`）、`codeBlock`/行内 `code` 上下文、`Cmd/Ctrl+Shift+V` 纯文本粘贴以及真实网页渲染语义富文本 HTML（仅在纯 `text/plain` 或代码编辑器语法高亮包装壳命中高置信度 Markdown 评分时自动转换，支持 `markdownPaste` prop 免重建动态开关与显式 `insertMarkdown` / `pasteAsMarkdown` 命令）；所有 Markdown 插入必须硬校验 `isEditable` 并前后以 `closeHistory` 封口单事务提交，保证 1 次 `Undo` 完整回退（护栏：`src/markdown/markdownEngine.test.ts`、`src/markdown/clipboardRouting.test.ts`、`scripts/check-dist-entries.mjs`、`e2e/markdown-engine.spec.ts`）。

77. **AI 子系统三层实例级解耦、`DecorationSet` 六态状态机、Plugin View 重建不断流与零外链防外带沙箱契约** —
    AI 子系统彻底物理废除模块级单例 `aiSuggestionManager`、独立 `createApp` 挂载与持久化 Schema `AiHighlightMark`（流式过程严禁向文档 AST 写入任何临时 Mark 或提前插入空格占位，杜绝污染宿主 `update` JSON 与 `Undo` 复活临时标记），正交拆分为三层：
    ① 实例级 `AiSessionController`（每 `Editor` 实例独占绑定，零模块级可变状态，支持同页多编辑器并发流式生成互不干扰；**严守不变量 #38：严禁在 ProseMirror Plugin `view.destroy()` 中 `abort()` 在途请求**，仅在编辑器真正 `destroy`、切入 `mode="preview"`、目标 `conflict` 或同实例主动取消/新开会话时中止；每个异步流回调严格校验 `(editor, generation, sessionId, requestId)` 四元组并按身份 `clearAbortController`）；
    ② 不可变插件状态 `aiSessionPluginKey` + `DecorationSet`：表达 `idle` / `prompting` / `streaming` / `ready` / `stashed`（保留 `data-ai-session-id` 装饰与无障碍可聚焦 `.ye-ai-stash-pin` 按钮，支持点击或 `Mod-Shift-a` 重开）/ `conflict` 六态，覆盖 `replace`、`continue`（`Decoration.widget` 幽灵续写预览）与 `custom` 双阶段交互；`apply(tr)` 同时执行逐笔 `StepMap` 区间触碰检测与 `doc.slice(from, to).eq(originalSlice)` 指纹核验，外部编辑平滑映射坐标，内部任何修改（含等长替换）立即转入 `conflict` 阻断覆盖；
    ③ 声明式 `<YanivAiHost>`（按需挂载于 `FullEditorShell` 编辑态 Chrome 子树，并支持外部自定义 Shell 独立挂载）：浮层预览与 `accept` 采纳强制启用 `ai-strict` 最严零媒体防外带沙箱（物理剥离一切 `<img>` / `<video>` / `<iframe>` / `<svg>` / `Embed` / CSS `url(...)`，实现渲染与采纳全程 **0 意外媒体或外链网络请求**）；`accept` 硬校验 `isEditable` 与父容器 `contentMatch` 结构化 Slice fitting，前后以 `closeHistory` 封口单事务提交；历史遗留 `span.ai-highlight` / `aiHighlight` 在 `ContentAdapter`、`/content`、`/markdown` 全链路静默无损解包（护栏：`src/features/ai/session/aiSessionArchitecture.test.ts`、`src/features/ai/shared/abortControllerHandoff.test.ts`、`e2e/ai-suggestion.spec.ts`）。

78. **受限安全 DOCX 导入、Schema `JSONContent` 直出高保真 OOXML 导出与超长粘贴前置拦截原子提交契约** —
    ① **DOCX 导入（`docxZipGuard.ts` / `wordImport.ts` / `WordButton.vue`）**：在进入 `mammoth` 前必须执行纯 TS 零依赖 ZIP 预扫描（校验 EOCD / Central Directory / Local File Header 交叉解压字节上限 `64MB`、条目数上限 `2000`、异常压缩比炸弹，以及 `word/media/*` 嵌入图片单图 `<= 25MP` / 整包 `<= 120MP` 真实像素头上限）；通过 `mammoth.images.imgElement` 按并发上限 `3` 接入实例统一上传管线（配置 `uploadImage` 则托管上传并经 `normalizeSafeMediaUrl` 校验，未配置则生成受控会话 `blob:` URL 并登记至 `registerSessionBlobUrl`，单图异常降级告警不阻断正文）；产出的 HTML 统一过同构 `sanitizeHtmlToHast` 清洗后再精准还原本次受信任会话 `blob:`；异步解析期间通过显式绑定的目标实例监听 `transaction.docChanged`，若用户并发编辑了正文必须弹 `YeDialog` 冲突二次确认框严禁静默覆盖，最终走前后 `closeHistory` 封口单步可撤销事务并校验真实 `committed` 回执。
    ② **Schema `JSONContent` 直出高保真 OOXML 导出（`wordExport.ts`）**：确立 `exportDocJsonToWord(doc, options)` 为唯一 OOXML 组装核心，返回 `{ blob, warnings }`（兼容旧入口 `exportToWord(html)` 经同构 HAST `htmlToDocJson` 委派至此核心，零双套实现）；显式配置 A4 Section（`11906 × 16838` twips）与严格 `px -> twip / half-point` 单位换算（拒绝 `em`/`rem`/`%` 盲算）；支持全组合 Marks（6 位 RGB、高保真 `w:shd` 底色、`aiHighlight` 静默忽略）、跨行列合并/底色/列宽表格、独立重启与自定义 `start` 有序列表、任务项、Callout、Toggle/分栏/Video/Embed 降级告警与 Math；媒体 Resolver 执行同 URL Promise 单飞去重、超时/单图/累计字节上限与真实字节魔数校验（PNG/JPG/GIF/BMP 直出，WebP/AVIF 浏览器端安全转码 PNG，SVG 严格剥离脚本/外链并按 `docx@9.7.1` `SvgMediaOptions` 携带必填真 PNG fallback，单图失败降级可读占位绝不中断导出）。
    ③ **超长粘贴前置拦截与单事务原子提交（`largePastePipeline.ts` / `officePaste.ts`）**：在 `OfficePaste`（`priority: 1000`）的 `handleDOMEvents.paste` 原生事件入口执行 O(1) 大文档阈值判定（默认 `64KB`），超阈值时同步快照剪贴板数据、捕获实时映射 `SelectionBookmark` 并 `preventDefault()` 毫秒级返回（绕开 `prosemirror-view` 同步 `parseFromClipboard` 长任务阻塞）；在实例 `.yaniv-editor__overlay-portal` 内以纯内联 `var(--ye-*)` 样式渲染可取消进度浮层（零全局 `style.css` 体积增量），后台按 `<= 12ms` 时间片编译不可拆分的顶层完整块（整张 `<table>` 与整棵 `<ul>/<ol>` 保持跨行合并与嵌套列表 100% 闭合），中途取消/切只读/销毁时立即丢弃内存 `Slice`（文档 0 脏数据、宿主 0 残缺 `update`）；完成后硬校验存活与 `isEditable`（若正处 IME `composing` 则延后至 `compositionend`），以前后 `closeHistory` 封口的唯一事务原子提交，保证跨越 `newGroupDelay = 500ms` 后仍满足 1 次 `Undo` 完整撤回、1 次 `Redo` 完整重做（护栏：`src/components/editor/word/{wordImport.test.ts,wordExport.test.ts,WordButton.test.ts}`、`src/extensions/office-paste/largePaste.test.ts`、`e2e/large-paste-atomic.spec.ts`）。

79. **桌面 Word / WPS 剪贴板 `HTML + RTF` 逻辑图片归并、受限解析与保守恢复契约（`v0.5.1`）** —
    在 `handleDOMEvents.paste` 原生事件入口同步快照 `text/html`、`text/plain`、`text/rtf` / `application/rtf` 与 `files/items`，并与超长粘贴异步单事务管线统一收口（严守不变量 #38：在途任务清理置于扩展 `onDestroy()` 而非 `Plugin.view().destroy()`；`schema.nodes.image` 缺失时禁止解码上传；切只读 via `update` 回调与任意后续新粘贴立即中止前序任务并回收 `blob:`）：
    ① **线性引号感知逻辑槽位归并（`officeImageSlots.ts`）**：在破坏性清洗前以纯 `O(N)` 状态机扫描 HTML（零二次回溯正则与属性走私），跳过 `<style>`/`<script>`/普通注释，直接剥离列表项目符号区（`!supportLists` 与支持嵌套的 `mso-list:Ignore`）装饰 `<img>`（同时 `lists.ts` 使用离屏 `ownerDocument` 创建 `<li>` 根除主文档 DOM XSS），将正向 VML 条件块 + `!vml` `<img>` + 表格隐藏零尺寸 `class=shape` 影子合并为单一逻辑槽位（支持多 `<v:shape>` 拆分并保留 `<v:textbox>` 正文），对含 `&amp;` 的合法安全 `http(s):` 外链解码保留；
    ② **受限迭代栈 RTF 图像解析器（`rtfImageParser.ts`）**：强制总字节/最大分组深度/括号平衡/`\binN` 负值越界熔断/单图与累计解码字节及像素头上限（共享 `src/utils/imageBytesProbe.ts` 真实字节魔数与像素头 Fail-Closed 校验）；排除一切未知 `{\*\...}` 目的组（如 `mmathPict`/`background`）、页眉页脚/脚注/`listpicture`/`nonshppict`/`shprslt`/`fIsBullet=1`/`fillBlip` 与 `{\upr}` 旧分支；支持 `shppict`、裸 `\pict` 及浮动 `\shpinst` `pib` 继承正整数 `\shplid`，遇到 `\emfblip`/`\wmetafile`/`\macpict` 保留 `vector` 拓扑槽位防后续错位；
    ③ **保守恢复与随机 `nonce` 防伪造（`officeImageRecovery.ts`）**：仅当全局无重复的 `o:spid === \shplid` 精确命中或严格无歧义等长匿名拓扑时才经实例统一上传管线（支持内容哈希去重、并发上限 3、单图/总字节限额与 `AbortSignal` 竞速取消回收 `blob:`）写入安全 URL；凡数量失配、重复主键、矢量图或单图上传异常一律就地占位并返回结构化 `warnings`，严禁顺延猜绑；占位物化强制校验本轮随机 `nonce` 阻断外部剪贴板手写伪造 `data-ye-office-*`（护栏：`src/extensions/office-paste/__fixtures__/*.json`、`src/extensions/office-paste/rtfImageRecovery.test.ts`、`e2e/office-rtf-paste.spec.ts`）。

80. **长文档 `StepMap` 增量安全守卫、顶层块增量占位、静态 ReDoS 拦截与惰性序列化契约（`v0.5.2` · `G6`）** —
    ① **增量安全守卫 Fail-Closed（`src/utils/changedRanges.ts`）**：媒体 `src`、链接 `href` 与样式/属性三套 `appendTransaction` 补偿守卫必须通过 `forEachChangedNode` 仅扫描经全步 `tr.mapping` 映射且外扩 1 格边界的变更区间（按 `pos` 去重）；非 `StepMap` 步仅放行显式校验 `stepType` 的内置步（`addMark`/`removeMark` 取 `from..to`、`attr`/`addNodeMark`/`removeNodeMark` 取 `pos..pos+1`、`docAttr` 跳过），严禁按裸属性 duck-typing 推断，任何未知自定义 `Step` 或覆盖率 ≥75% 的大范围变更一律 Fail-Closed 回退全树 `doc.descendants`，在保证长文档局部打字 O(1) 复杂度的同时 100% 维持不变量 #17/#61 零安全漏扫；
    ② **顶层块增量占位（`src/extensions/yanivPlaceholder.ts`）**：通过 `Plugin<PlaceholderState>` 维护 `DecorationSet`，按 `isDocEmptyFast` O(1) 判空、`init` 期依据 `editor.options.editable` 避免冷缓存穿透、`prev.deco.map(tr.mapping, next.doc)` 映射并经 `collectTopLevelBlockRanges` 仅重算受变更/焦点影响的完整 depth-1 顶层块（严格按 `d.from >= b.from && d.to <= b.to` 清理旧装饰防误删相邻块）；
    ③ **可选正则静态 ReDoS 防护与运行期熔断（`src/extensions/search-replace/searchReplace.ts`）**：严格按 ECMAScript 词法（`[]`/`[^]` 立即闭合）拒绝超长模式、超大有界量词、任意可变宽量词嵌套重复（含 `?`/`{m,n}`）、重复组内零宽断言/空分支、大小写折叠与转义解码（`\xHH`/`\uHHHH`/`\u{...}`）后前缀重叠的重复交替组、带量词反向引用（含多位数 `\10`）及有界/无界可变宽重复链；运行期按正则 `16ms` / 字面量 `200ms` 预算与动态迭代/命中上限熔断并通过 `FindReplaceDialog` 展示本地化提示（遵守不变量 #55）；
    ④ **按监听惰性序列化（`useControlledContent.ts`）**：未监听 `@update`/`@updateOnce` 且非 JSON 受控态时零 `getJSON()` 调用；严禁对可变 `JSONContent` 对象做引用 `===` 短路（防原地突变漏更新/绕过清洗），仅对不可变原始 HTML 字符串保留专属 `lastEmittedHtmlDoc` 快路径并在未产出 HTML 或切回非受控态时显式失效缓存；`package.json#scripts` 禁止随包发布 `preinstall`/`install`/`postinstall`/`prepare` 钩子以消除下游 `pnpm@10+` `Ignored build scripts` 警告（护栏：`src/utils/changedRanges.test.ts`、`src/extensions/yanivPlaceholder.test.ts`、`src/extensions/search-replace/searchReplace.test.ts`、`src/core/session/stage3ControlledAndSession.test.ts`、`scripts/check-dist-entries.mjs`）。

---

## CSS 分层

样式分为 token、结构、功能 chrome、appearance 四层（详见 `docs/contributing/project-structure.md`）：

| 层          | 位置                                                   | 职责                                                                                                  |
| ----------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Token       | `src/styles/variables.css`                             | `--ye-*` 设计 token；颜色字面量在 `:root`，**派生别名与 z-index 在 `.yaniv-editor`**（见不变量 26 ③） |
| 结构        | `content.css` / `table.css` / `code-block.css`         | ProseMirror 边框、背景、交互语义                                                                      |
| 功能 chrome | `src/styles/*.css`、工具组件 CSS、`overlay-portal.css` | 工具栏、菜单、拖拽手柄、浮层挂载容器等                                                                |
| Appearance  | `src/appearance/styles/*.css`                          | 仅 token 与排版（margin / font-size / padding）                                                       |

- 三个 CSS 入口（`src/styles/index.css` → `dist/style.css`、`src/styles/inline.css` → `dist/inline.css`、`src/styles/prose-entry.css` → `dist/content.css`）均以各自作用域的 token 起点开头；`inline.css` 只引 Inline 用得到的子集与轻量主题 token（`inline-appearances.css` + `shadcn.css`），`prose-entry.css` 自包含覆盖 `.yaniv-prose` 静态排版与全部五种外观主题，三份 CSS 同页任意正/逆序加载零互相覆盖。
- 唯一的排序硬约束：`content.css` 必须排在 `appearance/styles/*.css` 之前。
- appearance 禁止对结构层已声明的选择器使用 `border` / `background` shorthand 重声明。
- `block-hover.css` 打入 Full 包，选择器限定 `.appearance-notion`（Notion 块 hover 高亮）。
- 浮层 z-index 基准 `--ye-z-base` 默认 `1000`，由 `zIndexBase` prop 写入根节点；详见 `docs/guide/z-index.md`。

---

## 测试与验收

架构重构已于 2026-05 完成。功能验收与 demo 手验记录见下方清单；旧符号 grep 复查已通过 `pnpm run verify`。

### 最小测试集

本节列出的是**架构层的必备用例**，不是全部测试：下面这四个文件覆盖它们，此外仓库里还有
三十多个测试文件覆盖扩展、组件、无障碍、公开 API 表面与安全边界。以
`pnpm run test` / `pnpm run test:coverage` 的实际结果为准（覆盖率阈值见 `vitest.config.ts`）。

| 组                                   | 文件                                            |
| ------------------------------------ | ----------------------------------------------- |
| 1–5 runtime 纯函数                   | `src/core/runtime/runtime.test.ts`              |
| 6–7 ContentAdapter + 守卫            | `src/core/session/contentAdapter.test.ts`       |
| 8 applyPhaseTransition 顺序          | `src/core/session/applyPhaseTransition.test.ts` |
| 9–10 Session buffer / 竞态 / dispose | `src/core/session/useEditorSession.test.ts`     |

> 下面的代码块是**用例意图的示意**（部分为伪代码，如 `useEditorSessionForTest()`），
> 真实断言以上表四个文件为准。

```ts
// 1. resolveEditorProfile：三个 preset × override 合并表
test("basic preset 默认关闭 table", () => {
  expect(resolveEditorProfile({ preset: "basic" }).gates.table).toBe(false);
});
test("features.table=true 覆盖 basic preset 默认值", () => {
  expect(resolveEditorProfile({ preset: "basic", features: { table: true } }).gates.table).toBe(
    true,
  );
});
test("features.table=undefined 不覆盖 full preset 默认值", () => {
  expect(resolveEditorProfile({ preset: "full", features: { table: undefined } }).gates.table).toBe(
    true,
  );
});

// 2. resolveChromePolicy：edit/preview × outline gate × showOutlineRail 矩阵
test("preview 模式 showOutlineRail=false", () => {
  const profile = resolveEditorProfile({ preset: "full", mode: "preview" });
  const policy = resolveChromePolicy({
    profile,
    layout: fullLayout,
    gates: profile.gates,
    uiFlags: { linkBubble: true, tableTools: true, image: true, video: true, floatingMenu: true },
    host: "full",
  });
  expect(policy.showOutlineRail).toBe(false);
});
test("edit 模式 + outline gate 开 → showOutlineRail=true", () => {
  const profile = resolveEditorProfile({ preset: "full", mode: "edit" });
  const policy = resolveChromePolicy({
    profile,
    layout: fullLayout,
    gates: profile.gates,
    uiFlags: { linkBubble: true, tableTools: true, image: true, video: true, floatingMenu: true },
    host: "full",
  });
  expect(policy.showOutlineRail).toBe(true);
});
// outlinePanelExpanded 不在 chromePolicy 中
test("chromePolicy 不含 outlinePanelExpanded", () => {
  const profile = resolveEditorProfile({ preset: "full", mode: "edit" });
  const policy = resolveChromePolicy({
    profile,
    layout: fullLayout,
    gates: profile.gates,
    uiFlags: { linkBubble: true, tableTools: true, image: true, video: true, floatingMenu: true },
    host: "full",
  });
  expect("outlinePanelExpanded" in policy).toBe(false);
});

// 3. computeSessionKey：幂等性 + 不同输入不同 key
test("相同输入 sessionKey 幂等", () => {
  expect(computeSessionKey(p, "full", "zh-CN", CAPS)).toBe(
    computeSessionKey(p, "full", "zh-CN", CAPS),
  );
});
test("不同 locale 产生不同 sessionKey", () => {
  expect(computeSessionKey(p, "full", "zh-CN", CAPS)).not.toBe(
    computeSessionKey(p, "full", "en-US", CAPS),
  );
});

// 4. mergeFeatures：undefined 不覆盖
test("features[key]=undefined 不覆盖 preset 默认值", () => {
  expect(mergeFeatures({ ...PRESET_DEFAULT_FEATURES.full }, { table: undefined }).table).toBe(true);
});
test("features[key]=false 覆盖 preset 默认值", () => {
  expect(mergeFeatures({ ...PRESET_DEFAULT_FEATURES.full }, { table: false }).table).toBe(false);
});

// 5. resolveInlineGates：toolbar 推导 gate
test("Inline toolbar.link=true → gates.link=true", () => {
  expect(resolveInlineGates({ link: true }, CAPS).link).toBe(true);
});
test("Inline toolbar.link 未传 → gates.link=false（opt-in）", () => {
  expect(resolveInlineGates({}, CAPS).link).toBe(false);
});

// 6. ContentAdapter：raw dispatch 在 editable=false 下生效
test("ContentAdapter.setContent 在 editor.setEditable(false) 后仍能写入", async () => {
  const editor = createTestEditor({ extensions: buildWithGuard() });
  editor.setEditable(false);
  ContentAdapter.setContent(editor, {
    type: "doc",
    content: [/* ... */],
  });
  expect(editor.getJSON()).toMatchObject({
    type: "doc",
    content: [/* ... */],
  });
});
test("普通业务 commands 在 editable=false 下被守卫拦截", () => {
  const editor = createTestEditor({ extensions: buildWithGuard() });
  editor.setEditable(false);
  const before = editor.getJSON();
  editor.commands.setContent("<p>hi</p>"); // 不走 ContentAdapter
  expect(editor.getJSON()).toEqual(before); // 被 filterTransaction 吞
});

// 7. applyPhaseTransition：调用顺序
test("edit → preview：先 emit 再 setEditable(false)", () => {
  const calls: string[] = [];
  const editor = { setEditable: () => calls.push("setEditable") } as unknown as Editor;
  const emitter = { emit: () => calls.push("emit") } as PhaseChangeEmitter;
  applyPhaseTransition(editor, "edit", "preview", emitter);
  expect(calls).toEqual(["emit", "setEditable"]);
});
test("preview → edit：先 setEditable(true) 再 emit", () => {
  const calls: string[] = [];
  const editor = { setEditable: () => calls.push("setEditable") } as unknown as Editor;
  const emitter = { emit: () => calls.push("emit") } as PhaseChangeEmitter;
  applyPhaseTransition(editor, "preview", "edit", emitter);
  expect(calls).toEqual(["setEditable", "emit"]);
});

// 8. requestPhaseTransition：editor=null 时 buffer，rebuild 完 flush
test("session 未 ready 时 phase 切换被 buffer，rebuild 后回放", async () => {
  const session = useEditorSessionForTest();
  session.requestPhaseTransition("preview");
  expect(session.editor.value).toBeNull();
  await session.completeRebuild();
  expect(session.editor.value!.isEditable).toBe(false);
});

// 9. generation 双重检查：stale resolve 不赋值
test("stale buildExtensions resolve 后不创建 editor", async () => {
  const session = useEditorSessionForTest();
  session.triggerRebuild(); // gen=1，await 中
  session.triggerRebuild(); // gen=2，覆盖
  await session.flushAllPending();
  expect(session.editor.value).not.toBeNull(); // 只有 gen=2 的 editor 存在
  expect(session.editorCreations).toBe(1); // 不是 2
});

// 10. unmount 后 in-flight resolve 不创建孤儿 editor
test("onBeforeUnmount 后 buildExtensions resolve 被 discard", async () => {
  const session = useEditorSessionForTest();
  session.triggerRebuild();
  session.unmount();
  await session.flushAllPending();
  expect(session.editor.value).toBeNull();
});
```

---

## 验收清单

**功能**（2026-05-22 验收：`pnpm run verify` + demo 手验 `http://localhost:9527`）

- [x] preview ↔ edit：Chrome 正确、内容不丢、无 ghost DOM — demo `#/full-editor`：`data-phase` 随模式切换；preview 下顶栏/底栏隐藏、`contenteditable=false`
- [x] 冷启动 preview → edit：DragHandle / Slash 可用 — `useEditorSession` rebuild 后 `requestPhaseTransition` flush；BlockPicker `registerInstance` 重绑
- [x] edit → preview：BlockPicker 已关闭；preview 下光标可点击选中文字 — `onPhaseChange` + `blockMenuHost.hide()`；扩展层 `ctx.isEditable` 守卫（DragHandle DOM 仍挂载，交互被守卫拦截）
- [x] edit → preview：SearchReplace / FormatPainter 状态已清 — 扩展在 plugin `view.update` 中检测 editable 变化自清（demo 手验：带搜索词切 preview 后 `.search-result` 装饰数归零）
- [x] preset / features 快速切换：无竞态，内容保留（content 快照正确） — `useEditorSession` generation + `flush:'pre'` 快照
- [x] Inline toolbar 变化：扩展同步更新 — demo `#/inline-editor` toolbar 开关与 `resolveInlineGates` / `sessionKey` 联动
- [x] 同页两编辑器不同 locale：互不覆盖 — demo `#/multi-instance`：A 顶栏中文 / B 顶栏 English
- [x] 同页两编辑器各自 custom appearance：CSS vars 互不覆盖，切换一个不影响另一个 — demo `#/multi-instance`：A `#6366f1`+light / B `#059669`+dark 实时探测
- [x] colorMode=auto：正确跟随系统亮暗，切换不影响其他编辑器实例 — `useEditorAppearance` + `onWatcherCleanup`（手验可在 `#/multi-instance` 将单实例设为 auto）
- [x] ContentAdapter 受控回写在 preview 模式下正常生效（不被守卫拦截） — vitest `contentAdapter.test.ts`
- [x] `applyPhaseTransition` 顺序正确（edit → preview 先 emit 再 `setEditable(false)`） — vitest `applyPhaseTransition.test.ts`
- [x] edit → preview 清理命令（cancelFormatPainting / 清空搜索词）正常执行 — 由扩展自身在 `view.update` 触发
- [x] upload / gallery 回调在不重建 session 情况下变化后，下次上传/打开图库使用新引用 — `buildCtx` getter 模式
- [x] **mode=preview 初始挂载**：editor 创建后 editable=false，无 NPE，无未捕获 phase 切换 — `new Editor({ editable: profile.mode === 'edit' })` + `pendingPhase` buffer
- [x] **同时改 preset + mode**：session loading 期间 phase 切换被 buffer，rebuild 完成后正确生效 — `pendingPhase` + rebuild flush
- [x] **session ready 后自动派发 `reason: 'ready'`**：auxiliary 扩展能完成初始化（idempotent） — `phaseEmitter.emit({ reason: 'ready' })`
- [x] **`props.initialContent` 受控回写**：父组件接收 emit 后回写同样内容，编辑器不再次 setContent，光标稳定 — `useControlledContent` 签名去重
- [x] **outline 面板跟随滚动**：Workspace mount 后大纲高亮与点击跳转正常 — `OutlinePanel` 的 `:scroll-parent` prop 路径
- [x] outline 扩展 scrollParent late-binding — `createOutlineScrollParentBinder` 写回 `ctx.outline`，单测见 `outlineScrollParentBinder.test.ts`
- [x] **AI config 热更新**：宿主修改 `aiConfig.model` 后下次发请求使用新 model，无需重建 session — registry `getModel: () => ctx.aiConfig()?.model`
- [x] **BlockPicker 卸载→重建**：preview → edit 切换后 `host.registerInstance` 重新绑定，SlashCommand 可弹出菜单 — `BlockPickerMenu.vue` `onBeforeUnmount → registerInstance(null)`

**无尾巴（合并门槛，已完成）** — 2026-05-22 验收时旧 API grep 均为零命中；日常以 `pnpm run verify` 为准。

---

## 不在范围

- SSR / Shadow DOM 全面适配（注：`@yanivjs/yaniv-editor/content` 与 `@yanivjs/yaniv-editor/markdown` 已 100% 支持无 DOM Node 22 同构 SSR）
- 协同编辑 / Yjs
- Playwright E2E 全量覆盖 —— 目前有 `e2e/` 下 **15 个 Chromium E2E spec**（`smoke`、`notion-features`、`drag-handle`、`overlay-z-index`、`find-replace`、`resize-image`、`session-rebuild`、`css-coexistence`、`stage3-inline-and-controlled`、`stage4-enterprise-demos`、`zoom-and-handle-governance`、`markdown-engine`、`ai-suggestion`、`large-paste-atomic`、`office-rtf-paste`，共 57 条用例，CI 独立 job 全量运行），覆盖真实浏览器布局几何、缩放、浮层层级、双实例并发 AI 防外带、Markdown 剪贴板路由、超长粘贴与桌面 Word/WPS 样本原子 Undo/Redo；其余纯逻辑仍以 Vitest 单测为主
