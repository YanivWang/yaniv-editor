# Appearance & Color

`YanivEditor`, `YanivInlineEditor`, and `<YanivContentView>` share a unified appearance and color-mode model:

- `appearance`: `default | word | notion | shadcn | custom`
- `colorMode`: `light | dark | auto`
- `shadcnColorFormat`: `css-color | hsl-channels` (applies when `appearance="shadcn"`, defaults to `"css-color"`)

```vue
<YanivEditor appearance="notion" color-mode="auto" />
<YanivInlineEditor v-model:content="html" appearance="shadcn" color-mode="auto" />
<YanivContentView :content="html" appearance="shadcn" color-mode="auto" />
```

`appearance="notion"` is purely visual, while `preset="notion"` controls block-editing capabilities. Combine them freely:

```vue
<YanivEditor preset="basic" appearance="notion" />
<YanivEditor preset="notion" appearance="shadcn" />
```

## Shadcn Design System Integration (`appearance="shadcn"`)

`appearance="shadcn"` maps host Shadcn UI CSS variables (`--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--muted`, `--accent`, `--border`, `--ring`, etc.) onto instance-scoped `--ye-*` tokens, with complete built-in light/dark fallback palettes when host variables are absent:

1. **Tailwind v4 / Modern Shadcn (`shadcnColorFormat="css-color"`, default)**: Consumes complete CSS colors (`oklch(...)`, `hsl(...)`, `#hex`) directly.
2. **Tailwind v3 / Legacy Bare HSL Channels (`shadcnColorFormat="hsl-channels"`)**: Wraps bare channel tokens (`--background: 0 0% 100%`) in `hsl(var(--background))` within the instance scope.

```vue
<!-- Tailwind v4 / full CSS color values (default) -->
<YanivEditor appearance="shadcn" color-mode="auto" />

<!-- Tailwind v3 bare HSL channels -->
<YanivEditor appearance="shadcn" shadcn-color-format="hsl-channels" color-mode="auto" />
```

## Single-Source Light/Dark Sync (`colorMode="auto"`)

Under `colorMode="auto"`, `useResolvedColorMode` derives a single reactive `resolvedMode` for both the root element and overlay portal:

1. Observes the nearest host theme scope (`.dark` / `.light` class or `data-color-mode` / `data-theme` attribute up to `<html>` / `<body>`) via `MutationObserver`;
2. Falls back to `window.matchMedia("(prefers-color-scheme: dark)")` when no explicit host theme marker is present.

Explicit `colorMode="light"` or `colorMode="dark"` always takes precedence.

## Custom Appearance (`appearance="custom"`)

Pass `customAppearanceVars` on the instance (removed keys are automatically cleaned up from inline styles without stale leftovers):

```vue
<YanivEditor
  appearance="custom"
  :custom-appearance-vars="{
    '--ye-primary': '#6366f1',
    '--ye-bg': '#f8fafc',
  }"
/>
```

Use `customAppearanceVars` for visual tokens only. For overlay stacking, use the `zIndexBase` prop instead of overriding `--ye-z-base`. See [Z-Index & Overlays](./z-index.md).

## Utilities

```ts
import {
  loadAppearance,
  preloadAppearances,
  applyCustomAppearanceToElement,
  resolveColorMode,
  useResolvedColorMode,
  watchSystemColorMode,
  EDITOR_APPEARANCES,
} from "@yanivjs/yaniv-editor";
```

`EDITOR_APPEARANCES` lists the four stylesheet-backed appearances (`default`, `notion`, `word`, `shadcn`).

## CSS Architecture

Content typography and editor-only interaction handles are cleanly separated so Full (`.yaniv-editor.document-layout .ProseMirror`), Inline (`.yaniv-inline-editor .ProseMirror`), and Static (`.yaniv-prose`) safely coexist on the same page. See [Project Structure — CSS Layers](../contributing/project-structure.md#css-layers).
