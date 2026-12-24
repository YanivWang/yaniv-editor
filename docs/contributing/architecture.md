# 架构设计

本文档是 [`ARCHITECTURE.md`](https://github.com/YanivWang/yaniv-editor/blob/main/ARCHITECTURE.md)（共 78 条强约束架构不变量）的**阅读导读**。完整 normative 规范见仓库根目录原文。

## 分层总览

```mermaid
flowchart TB
  subgraph shell ["Shell — 双宿主物理隔离壳层与无 UI 内核"]
    YanivEditor
    YanivInlineEditor
    FullEditorShell
    InlineEditorShell
    useEditorKernel
  end
  subgraph runtime ["Runtime — 纯推导"]
    Profile["resolveEditorProfile"]
    Chrome["resolveChromePolicy"]
    SessionKey["computeSessionKey"]
  end
  subgraph session ["Session — Tiptap 生命周期"]
    useEditorSession
    useControlledContent
    ContentAdapter
  end
  subgraph registry ["Capability Registry"]
    CAPABILITIES
    buildExtensions
  end
  subgraph staticContent ["Static Content — 零内核同构子包"]
    YanivContentView
    HASTPipeline["HAST 三阶段清洗与增强"]
  end
  YanivEditor --> FullEditorShell
  YanivInlineEditor --> InlineEditorShell
  FullEditorShell --> useEditorKernel
  InlineEditorShell --> useEditorKernel
  FullEditorShell --> Profile
  useEditorKernel --> useEditorSession
  CAPABILITIES --> buildExtensions
  buildExtensions --> useEditorSession
  YanivContentView --> HASTPipeline
```

| 层                 | 职责                                                 | 禁止                                             |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------ |
| **Shell**          | 布局、slot、expose、overlay portal、BlockMenuHost    | 直接 `new Editor`、散落 watch、挂载到 `body`     |
| **Runtime**        | props → profile / chromePolicy / gates / sessionKey  | 操作 Tiptap 实例、顶层访问 `window`/`document`   |
| **Session**        | 两阶段 `lastGoodSnapshot` 重建、phase、受控内容      | UI 显隐逻辑                                      |
| **Registry**       | 统一 `hosts`/`kind` 能力 → 扩展 + toolbar 映射       | 从 `@/components` import NodeView                |
| **Static Content** | 同构 HAST 清洗、结构补齐、受限增强、`toPortableHtml` | 引入任何 `@tiptap/*`、`prosemirror-*`、`reka-ui` |

## ChromePolicy {#chromepolicy}

`resolveChromePolicy` 返回按 `host` 区分的判别联合类型：`FullChromePolicy` 与 `InlineChromePolicy`（管辖 `showInlineToolbar`、`showLinkBubble`、`showImageToolbar`、`showMentionMenu`、`showCharacterCount` 五项显隐）。Shell 模板**只读** `chromePolicy`，禁止写 `mode === 'preview'`。

## Session、确定性 `sessionKey` 与两阶段恢复

- **触发 rebuild**：启用的 capability ID 集合（单一真源 `resolveEnabledCapabilities`）、`locale`、`extraExtensions` 稳定签名（结构化确定性 JSON 序列化防分隔符碰撞）。
- **不触发 rebuild**：`mode`、`appearance`、`shadcnColorFormat`、`colorMode`、`placeholder`、`maxLength`、`editorProps`、`mentionItems`、`uploadImage`/`uploadVideo`、`galleryImages`、`aiConfig`、`markdownPaste`、`defaultOutlineExpanded`、`zIndexBase`。
- **两阶段 `lastGoodSnapshot` 提交**：仅在候选 `Editor` 构造、内容适配（含关闭 gate 时无子原子节点防静默蒸发校验）与初始 phase 全部成功且 `generation` 有效后才推进 `lastGoodSnapshot`；任何失败分支强制 `destroy()` 半成品实例并通过 `@session-error` 暴露分类诊断。

## Phase 切换 {#phase-切换}

统一入口 `requestPhaseTransition`：

- edit → preview：**先 emit 清理**，再 `setEditable(false)`
- preview → edit：**先 `setEditable(true)`**，再 emit

`ContentAdapter` 使用 raw transaction + `BYPASS_GUARD_META`（字符串常量），配合 `areDocsSemanticallyEqual` 实现受控 `v-model:content` 等价回传零事务短路。

## 无头原语与双模安全 Portal

- 全量 UI 原语位于 `src/components/primitives/`（基于标准 `reka-ui`，零 `ant-design-vue` 依赖）；
- `useResolvedPortalTarget` 严格守卫 `el.isConnected === true` 并绑定编辑器内的 `.yaniv-editor__overlay-portal`，彻底杜绝浮层首帧逃逸至 `document.body`。详见 [Z-Index 与浮层](../guide/z-index.md)。

## 静态架构护栏与测试

除常规单元与组件测试外，仓库内置 6 大静态/保真护栏与真实 Chromium E2E 套件：

- `src/noAntdDependency.test.ts`、`src/content/contentEntryZeroEditorKernel.test.ts`
- `src/capabilities/capabilityHostMatrix.test.ts`、`src/portalOwnership.test.ts`
- `src/core/runtime/sessionSignatureDeterminism.test.ts`、`src/content/sanitizerAndDisplayFidelity.test.ts`
- `e2e/css-coexistence.spec.ts`、`e2e/stage4-enterprise-demos.spec.ts` 等

运行：`pnpm run verify && pnpm run build:check && pnpm run test:e2e`
