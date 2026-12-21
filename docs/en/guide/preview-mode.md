# Preview Mode

`mode="preview"` is the read-only display phase of a mounted editor instance, not a separate branch architecture:

```vue
<YanivEditor mode="preview" preset="basic" :initial-content="html" />
<YanivInlineEditor :content="html" mode="preview" />
```

::: tip Prefer zero-kernel `<YanivContentView>` for read-only pages

- Use `:mode="isPreview ? 'preview' : 'edit'"` when the user toggles **in place between editing and previewing** the same mounted ProseMirror session.
- For **purely read-only surfaces** (storefront product details, public articles, SSR pages, or feeds of 100+ comments), prefer `<YanivContentView>` from `@yanivjs/yaniv-editor/content` (0 bytes of editor kernel, native Node SSR, zero-JS `<details>` toggles). See [Static View & Portable HTML](./static-content.md).
  :::

## Behavior

| Item                       | preview behavior                                                        |
| -------------------------- | ----------------------------------------------------------------------- |
| Content editing            | ❌ `editable=false` (enforced by always-on read-only transaction guard) |
| Header / footer            | ❌ hidden                                                               |
| Floating menu / block menu | ❌ hidden                                                               |
| Contextual edit bars       | ❌ hidden                                                               |
| Links                      | ✅ clickable                                                            |
| Video                      | ✅ playable                                                             |
| Scroll / selection         | ✅ normal                                                               |

## Implementation Notes

- `chromePolicy.showEditChrome=false`; edit chrome (header, footer, contextual bars, block menu, character counter) unmounts via `v-if`;
- The registered extension set **does not change** across phases; the always-on read-only transaction guard (covering built-in and `extraExtensions` subtrees) blocks unauthorized document mutations while allowing controlled `v-model:content` updates through `ContentAdapter`;
- `applyPhaseTransition` runs "edit → preview: emit first, then `setEditable(false)`; preview → edit: `setEditable(true)` first, then emit".

## CSS Selector

The root node declaratively binds `data-phase="preview"`:

```css
.yaniv-editor[data-phase="preview"] .my-overlay {
  display: none;
}
```

## Related

- [Static View & Portable HTML](./static-content.md)
- [Contextual UI](../features/contextual-ui.md)
- [Architecture — Phase Transition](../contributing/architecture.md#phase-transition)
