# Project Structure

Main source directories:

- `src/core` — public editor components (`YanivEditor` / `YanivInlineEditor`), two-phase `useEditorSession`, semantic `useControlledContent`, and physically split `FullEditorShell` / `InlineEditorShell` backed by headless `useEditorKernel`.
- `src/core/runtime` — pure `resolveEditorProfile` / `resolveChromePolicy` / `computeSessionKey` derivation and host-decoupled `useEditorRuntime` / `useInlineEditorRuntime`.
- `src/capabilities` — unified host capability registry (`hosts` / `kind: "ui-only"`), `buildExtensions`, `extraExtensionsGuard`, and read-only transaction guard.
- `src/components/primitives` — headless `reka-ui`-based primitives (`useResolvedPortalTarget`, 5-state `useEditorFocusRestore`, `YeDialog`, `YePopover`, `YeDropdownMenu`, `YeSelect`, `YeTooltip`, etc.).
- `src/components/editor` & `src/components/tools` — reusable editor controls (including code-split `emoji` / `image` / `mention`) and contextual toolbars.
- `src/content` — **100% self-contained zero-editor-kernel** isomorphic static display subpackage (`<YanivContentView>`, 3-stage HAST sanitizer/enhancer, `toPortableHtml`, and standalone `security/`), built as `@yanivjs/yaniv-editor/content`.
- `src/extensions` — Tiptap extensions (`MaxLengthGuard`, `YanivPlaceholder`, `MentionExtension`, `PasteImage`, etc.).
- `src/appearance` — five appearances (`default` / `word` / `notion` / `shadcn` / `custom`) and single-source light/dark sync.
- `src/shared/icons` — 65 single-file stateless functional SVG icons for clean tree-shaking.
- `src/styles` — three explicit CSS build entries (`index.css` → `dist/style.css`, `inline.css` → `dist/inline.css`, `prose-entry.css` → `dist/content.css`).
- `src/utils` — per-sink `safeUrl.ts`, single-property CSS `styleValuePolicy.ts`, ordered batch `imageUploadWorkflow.ts`, `graphemeCount.ts`, and `zIndex.ts`.

Runtime architecture: [Architecture](./architecture.md). Full normative spec: root [`ARCHITECTURE.md`](https://github.com/YanivWang/yaniv-editor/blob/main/ARCHITECTURE.md).

## CSS Layers {#css-layers}

Styles split into tokens, content typography, editor chrome, and appearances:

| Layer             | Location                                                | Responsibility                                                                |
| ----------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Tokens            | `src/styles/variables.css` / `prose-entry.css`          | `--ye-*` tokens; base literals on `:root`, derived aliases & z-index on roots |
| Structure         | `src/styles/content.css`, `table.css`, `code-block.css` | Typography, Callout, Toggle, Embed, tables, and syntax highlighting           |
| Functional chrome | `src/styles/*.css`, `src/components/tools/**`           | Toolbars, headless popovers/dialogs, drag handle, column resize, outline      |
| Appearance        | `src/appearance/styles/*.css`                           | `default`, `word`, `notion`, and `shadcn` theme tokens & typography           |

Three disjoint root scopes guarantee order-independent CSS coexistence (verified by `e2e/css-coexistence.spec.ts`):

- `src/styles/index.css` → `dist/style.css` for `YanivEditor` (`.yaniv-editor.document-layout .ProseMirror`);
- `src/styles/inline.css` → `dist/inline.css` for `YanivInlineEditor` (`.yaniv-inline-editor .ProseMirror`);
- `src/styles/prose-entry.css` → `dist/content.css` for `<YanivContentView>` (`.yaniv-prose`).
