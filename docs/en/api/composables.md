# Composables & Runtime Exports

Public composables and advanced runtime helpers are exported from the root package `@yanivjs/yaniv-editor`.

## Editor Context

```ts
import { provideYanivEditor, useYanivEditor } from "@yanivjs/yaniv-editor";
```

Use these when custom tool components need access to the active editor instance.

## Visual Context

```ts
import {
  loadAppearance,
  preloadAppearances,
  isLoadableAppearance,
  applyCustomAppearanceToElement,
  applyAppearanceToElement,
  getAppearanceClassName,
  resolveColorMode,
  useResolvedColorMode,
  watchSystemColorMode,
  useEditorAppearance,
  editorAppearanceInjectionKey,
  useInjectEditorAppearance,
  EDITOR_APPEARANCES,
} from "@yanivjs/yaniv-editor";
```

`EDITOR_APPEARANCES` lists the four stylesheet-backed appearances (`default` / `notion` / `word` / `shadcn`); `custom` is not included. See [Appearance & Color](../guide/appearance.md).

## Bubble Menu Helpers

```ts
import {
  isBubbleMenuBlocked,
  findLinkHrefInSelection,
  shouldShowFloatingTextToolbar,
  shouldShowImageBubbleMenu,
  shouldShowLinkBubbleMenu,
  shouldShowTableBubbleMenu,
  shouldShowVideoBubbleMenu,
  scrollEditorSelectionIntoView,
} from "@yanivjs/yaniv-editor";
```

## Overlay Mounting & Feedback

```ts
import {
  useOverlayMountTarget,
  useOverlayBubbleMenu,
  useOverlayFeedback,
} from "@yanivjs/yaniv-editor";
```

- `useOverlayMountTarget` / `useOverlayBubbleMenu` — Mount custom popovers or Tiptap `BubbleMenu` instances inside the per-instance overlay portal.
- `useOverlayFeedback` — Instance-scoped Toast / Notice notifications (never mounts to `document.body`).

See [Z-Index & Overlays](../guide/z-index.md).

## Editor State & Grapheme Counting

```ts
import {
  useEditorColorState,
  useFindReplaceHotkey,
  countGraphemes,
  areDocsSemanticallyEqual,
} from "@yanivjs/yaniv-editor";
```

- `countGraphemes(text)` — Pure `Intl.Segmenter` visible grapheme counter shared with `maxLength` and `getCharacterCount()`.
- `areDocsSemanticallyEqual(docA, docB)` — Compares ProseMirror documents for semantic equality (ignoring auto-derived `UniqueID`/`TableOfContents` anchor attributes) to power zero-transaction `v-model:content` short-circuiting.
- `useFindReplaceHotkey({ enabled, onOpen, target? })` — Instance-scoped `Ctrl/Cmd+F` listener on the editor root.

## Runtime & Capability Registry

```ts
import {
  resolveEditorProfile,
  mergeFeatures,
  resolveChromePolicy,
  computeSessionKey,
  resolveInlineGates,
  resolveEnabledCapabilities,
  buildExtensions,
  CAPABILITIES,
  applyGatesToToolbarConfig,
  resolveShowInlineToolbar,
  ContentAdapter,
  adaptJsonToSchema,
  parseContentToDoc,
  prepareEditorContent,
  applyPhaseTransition,
  BYPASS_GUARD_META,
} from "@yanivjs/yaniv-editor";
```

## Accessibility & Locales

```ts
import {
  useRovingTabindex,
  createI18n,
  useI18n,
  t,
  loadLocale,
  normalizeLocaleCode,
  ensureLocalesLoaded,
  BUILTIN_LOCALE_CODES,
} from "@yanivjs/yaniv-editor";
```

## Subpackages

- **Zero-kernel static display & portable HTML**: `@yanivjs/yaniv-editor/content` ([YanivContentView API](./yaniv-content-view.md))
- **Inline editor**: `@yanivjs/yaniv-editor/inline` ([YanivInlineEditor API](./yaniv-inline-editor.md))
- **AI extensions & UI**: `@yanivjs/yaniv-editor/ai` ([AI Config](./ai-config.md))
