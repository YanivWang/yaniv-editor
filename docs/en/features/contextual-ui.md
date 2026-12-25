# Contextual UI

Beyond fixed header/footer, the editor shows contextual tools based on selection and preset.

## Fixed Layout (Layout Chrome)

Determined by preset `layout`. Header/footer/floating menu/shortcut hints **cannot** be re-enabled by `features` alone. The table context bar also requires `features.table` (`uiFlags.tableTools = layout.tableTools && gates.table`).

| Component               | basic | full | notion | Notes                                           |
| ----------------------- | :---: | :--: | :----: | ----------------------------------------------- |
| Header                  |  ✅   |  ✅  |   ❌   | preset layout                                   |
| Footer                  |  ✅   |  ✅  |   ❌   | preset layout                                   |
| Floating text menu      |  ❌   |  ✅  |   ✅   | preset layout                                   |
| Link bubble             |  ✅   |  ✅  |   ✅   | preset layout                                   |
| Table tools             | ❌\*  |  ✅  |   ✅   | needs `gates.table`; \*basic defaults table off |
| Keyboard shortcut hints |  ❌   |  ✅  |   ❌   | preset layout                                   |

\* basic also shows the table context bar when `:features="{ table: true }"` (layout already enables `tableTools`).

Footer (basic / full): zoom 50–200%, page count, character count (automatically switches to safe left alignment with horizontal scrolling on narrow viewports to avoid clipping); full includes keyboard shortcut hints.

## Floating Text Menu

Appears only when there is a **non-empty text selection** (`shouldShowFloatingTextToolbar`), positioned near that selection; an empty cursor does not trigger it. It is also suppressed when the selection is a NodeSelection, when the cursor is inside a code block / table / image / video / link, when the selection abuts a media node, or while a block drag is in progress (`isBubbleMenuBlocked`).

Contents: heading dropdown, bold/italic/underline/strike, text color and highlight, link, lists; plus `AiMenuButton` when the AI gate is on. It does **not** include alignment or clear formatting.

## Bubbles / Context Bars

| Selection type | UI                                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Link           | Link bubble — opens on a collapsed cursor click inside a link or text selection; edit URL, open in a new tab, remove link (`Cmd/Ctrl+Click` navigates safely in edit mode) |
| Image          | Image context bar — alignment, preview, delete (drag-resize comes from the block node handles, not this bar)                                                               |
| Video          | Video context bar — preview playback, delete                                                                                                                               |
| Table cell     | Table context bar — add/remove rows/cols, merge/split, header row/column, delete table (single-row compact capsule; multi-cell drag suppresses stray native carets)        |

## Block Menu

BlockPickerMenu triggered by slash command and drag handle (see [Block Editing](./block-editing.md)). Menus mount via the overlay portal and inherit `.yaniv-editor` z-index tokens.

## Overlay Mounting

Bubble menus, BlockPicker, mention suggestions, AI popover, etc. mount inside `.yaniv-editor__overlay-portal` on `EditorShell`—not on `document.body`. See [Z-Index & Overlays](../guide/z-index.md).

## Mobile & Narrow-Viewport Adaptation

When the viewport is ≤768px (`matchMedia("(width <= 768px)")`), `ToolbarNav` lazy-loads `toolbarOverflowController` to keep the primary bar on a single row and fold overflowing trailing tool groups losslessly into a right-side "More (`···`)" overflow tray:

- **Preserves every enabled capability**: enabled controls (table, find & replace, colors, Word, outline, etc.) are no longer dropped via a compact mask, while disabled capability gates remain unrendered (e.g. `preset="basic"` still hides AI).
- **Lossless restoration**: expanding past 768px restores folded groups in their original DOM order; the tray supports nested dropdowns and closes on `Esc`.

The inline toolbar (`InlineToolbar`) groups controls into 5 logical sections (history / heading & font / text format / list & align / insert) with lightweight vertical dividers that automatically omit empty groups and clip leading-edge dividers when wrapping onto new rows.

## Session Loading

During rebuild when `sessionKey` changes, a skeleton placeholder is shown to avoid chrome white-flash.

## Related

- [Preview Mode](../guide/preview-mode.md)
- [Architecture — ChromePolicy](../contributing/architecture.md#chromepolicy)
