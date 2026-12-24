# Architecture

This page is a **reading guide** for [`ARCHITECTURE.md`](https://github.com/YanivWang/yaniv-editor/blob/main/ARCHITECTURE.md) (78 enforced architectural invariants). See the root document for full normative specifications.

## Layer Overview

```mermaid
flowchart TB
  subgraph shell ["Shell — Physically Split Host Shells & Headless Kernel"]
    YanivEditor
    YanivInlineEditor
    FullEditorShell
    InlineEditorShell
    useEditorKernel
  end
  subgraph runtime ["Runtime — Pure Derivation"]
    Profile["resolveEditorProfile"]
    Chrome["resolveChromePolicy"]
    SessionKey["computeSessionKey"]
  end
  subgraph session ["Session — Tiptap Lifecycle"]
    useEditorSession
    useControlledContent
    ContentAdapter
  end
  subgraph registry ["Capability Registry"]
    CAPABILITIES
    buildExtensions
  end
  subgraph staticContent ["Static Content — Zero-Kernel Subpackage"]
    YanivContentView
    HASTPipeline["3-Stage Isomorphic HAST Pipeline"]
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

| Layer              | Responsibility                                               | Forbidden                                              |
| ------------------ | ------------------------------------------------------------ | ------------------------------------------------------ |
| **Shell**          | Layout, slots, expose, overlay portal, BlockMenuHost         | Direct `new Editor`, scattered watches, `body` mounts  |
| **Runtime**        | props → profile / chromePolicy / gates / sessionKey          | Operating Tiptap instances, module-top DOM access      |
| **Session**        | Two-phase `lastGoodSnapshot` rebuild, phase, controlled sync | UI visibility logic                                    |
| **Registry**       | Unified `hosts`/`kind` capabilities → extensions + toolbars  | Importing NodeViews from `@/components`                |
| **Static Content** | Isomorphic HAST sanitize/enrich/enhance & `toPortableHtml`   | Any `@tiptap/*`, `prosemirror-*`, or `reka-ui` imports |

## ChromePolicy {#chromepolicy}

`resolveChromePolicy` returns a host-discriminated union: `FullChromePolicy` or `InlineChromePolicy` (explicitly governing `showInlineToolbar`, `showLinkBubble`, `showImageToolbar`, `showMentionMenu`, and `showCharacterCount`). Shell templates read `chromePolicy` exclusively without `mode === 'preview'` branches.

## Session, Deterministic `sessionKey` & Two-Phase Recovery

- **Triggers rebuild**: Enabled capability IDs (`resolveEnabledCapabilities`), `locale`, and the stable JSON signature of `extraExtensions`.
- **Rebuild-free dynamic props**: `mode`, `appearance`, `shadcnColorFormat`, `colorMode`, `placeholder`, `maxLength`, `editorProps`, `mentionItems`, `uploadImage`/`uploadVideo`, `galleryImages`, `aiConfig`, `markdownPaste`, `defaultOutlineExpanded`, `zIndexBase`.
- **Two-phase `lastGoodSnapshot` commit**: `lastGoodSnapshot` advances only after candidate `Editor` construction, content adaptation (including atomic-node incompatibility checks when narrowing gates), and initial phase transition all succeed under the active `generation`. Failed candidates are immediately `destroy()`ed and reported via `@session-error`.

## Phase Transition {#phase-transition}

Unified entry `requestPhaseTransition`:

- edit → preview: **emit cleanup first**, then `setEditable(false)`
- preview → edit: **`setEditable(true)` first**, then emit

`ContentAdapter` dispatches raw transactions tagged with `BYPASS_GUARD_META`, paired with `areDocsSemanticallyEqual` for zero-transaction `v-model:content` short-circuiting.

## Headless Primitives & Dual-Mode Safe Portal

- All UI primitives live under `src/components/primitives/` (built on standard `reka-ui` with zero `ant-design-vue` dependency);
- `useResolvedPortalTarget` enforces `el.isConnected === true` targeting `.yaniv-editor__overlay-portal`, preventing first-frame escapes to `document.body`. See [Z-Index & Overlays](../guide/z-index.md).

## Static Guardrails & Verification

- `src/noAntdDependency.test.ts`, `src/content/contentEntryZeroEditorKernel.test.ts`
- `src/capabilities/capabilityHostMatrix.test.ts`, `src/portalOwnership.test.ts`
- `src/core/runtime/sessionSignatureDeterminism.test.ts`, `src/content/sanitizerAndDisplayFidelity.test.ts`
- `e2e/css-coexistence.spec.ts`, `e2e/stage4-enterprise-demos.spec.ts`

Run: `pnpm run verify && pnpm run build:check && pnpm run test:e2e`
