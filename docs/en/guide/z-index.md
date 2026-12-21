# Z-Index & Overlay Mounting

All **visual overlays** (bubble menus, BlockPicker, mention suggestions, AI popovers, headless `reka-ui`-backed `YeDialog` / `YeAlertDialog` / `YePopover` / `YeDropdownMenu` / `YeSelect` / `YeTooltip`, and instance Toast / Notice elements) mount inside the `EditorShell` **overlay portal** (`.yaniv-editor__overlay-portal`) via `useResolvedPortalTarget`—**never** on `document.body`.

- **First-frame body-escape guard**: `useResolvedPortalTarget` checks `el.isConnected === true`, paired with positive `v-if="portalTarget..."` guards on every `*Portal` tag, preventing `Teleport` from falling back to `document.body` on initial render (enforced by `portalOwnership.test.ts`).
- **Standalone compatibility**: Primitives rendered outside `EditorShell` (e.g. standalone tool controls or isolated `createApp` AI suggestion popovers) accept an explicit `portalTarget` prop pointing to a connected host container.

Exceptions (transient native browser APIs, not UI overlays):

- HTML5 drag preview nodes (`setDragImage`, removed immediately on next frame / `dragend`)
- Hidden `<input type="file">` elements

## Host Configuration

Both `YanivEditor` and `YanivInlineEditor` accept `zIndexBase` (default `1000`), written declaratively to `--ye-z-base` on the editor root without triggering a session rebuild:

```vue
<YanivEditor :z-index-base="1500" />
<YanivInlineEditor v-model:content="html" :z-index-base="1500" />
```

### Stacking Guidance & Ancestor Clipping

| Scenario                                              | Suggestion                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------- |
| Editor is main content                                | Keep default `1000`                                             |
| Host has fixed header / sidebar (z-index ~100–500)    | Default is fine                                                 |
| Host global Modal / Drawer must cover editor overlays | Host layer > **1100** (see table), or lower editor `zIndexBase` |
| Editor nested inside a host Modal                     | Raise `zIndexBase`, or ensure host Modal is above backdrop      |

::: tip Ancestor `overflow` and `transform` boundaries
Because overlays stay inside `.yaniv-editor__overlay-portal` rather than escaping to `document.body`, avoid wrapping `<YanivInlineEditor>` tightly inside a small ancestor container with `overflow: hidden` or `transform` that would clip popovers extending beyond the editor box.
:::

## Token Ladder (`variables.css`)

Base color literals live on `:root`; **z-index and derived aliases live on `.yaniv-editor`** (see `ARCHITECTURE.md` invariant 26):

| Token                     | Value (base=1000) | Use                                        |
| ------------------------- | ----------------- | ------------------------------------------ |
| `--ye-z-content`          | `1`               | In-document base                           |
| `--ye-z-content-overlay`  | `2`               | Table selection, etc.                      |
| `--ye-z-content-control`  | `10`              | Image column handles, etc.                 |
| `--ye-z-editor-ui`        | `20`              | Drag handle                                |
| `--ye-z-editor-rail`      | `30`              | Outline rail                               |
| `--ye-z-chrome`           | `40`              | Header / footer                            |
| `--ye-z-overlay-backdrop` | `base`            | Block picker backdrop                      |
| `--ye-z-bubble-menu`      | `base + 10`       | Link / image / table bubble                |
| `--ye-z-floating-menu`    | `base + 20`       | Selection floating menu                    |
| `--ye-z-picker-menu`      | `base + 30`       | BlockPicker, mention, AI popover           |
| `--ye-z-drag-menu`        | `base + 40`       | Drag block menu                            |
| `--ye-z-drag-submenu`     | `base + 41`       | Drag submenu                               |
| `--ye-z-dropdown`         | `base + 50`       | `YeDropdownMenu` / `YeSelect` menus        |
| `--ye-z-popover`          | `base + 55`       | `YePopover` input & color popovers         |
| `--ye-z-tooltip`          | `base + 60`       | `YeTooltip` hover tooltips                 |
| `--ye-z-toast`            | `base + 80`       | Instance Toast / Notice                    |
| `--ye-z-modal`            | `base + 100`      | `YeDialog` / `YeAlertDialog` modal dialogs |

Order: `modal > toast > tooltip > popover > dropdown > drag-menu > picker-menu > floating-menu > bubble-menu > backdrop`.

## Toast / Notice

All feedback notifications mount inside the current editor instance's overlay portal:

| Context                | Entry point                              | How the portal is located                       |
| ---------------------- | ---------------------------------------- | ----------------------------------------------- |
| Vue components         | `useOverlayFeedback()`                   | `useOverlayMountTarget()` (injected portal)     |
| Tiptap extensions      | `showEditorToast` / `showEditorNotice`   | `resolveOverlayPortalFromNode(editor.view.dom)` |
| Portal already in hand | `showOverlayToast` / `showOverlayNotice` | pass the `HTMLElement` directly                 |

## Related

- [Integration Props](./integration-props.md)
- [Contextual UI](../features/contextual-ui.md)
- [Project Structure — CSS Layers](../contributing/project-structure.md)
