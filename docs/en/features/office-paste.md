# Office Paste

Controlled by `features.officePaste`, enhances content pasted from Word / Excel / WPS.

## Enable

```vue
<YanivEditor preset="full" />
<YanivEditor preset="notion" />
```

## Support

| Source            | Behavior                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| Word / WPS HTML   | Transform pipeline for lists, bookmarks, MSO style classes, line numbers, image placeholders, etc. |
| Excel             | Table structure transform with cell background, alignment, and text colors                         |
| Large document    | `handleDOMEvents.paste` O(1) interception + sliced background parsing + single-step atomic Undo    |
| Paste with images | Triggers `onPasteFromOfficeWithImages` host callback with safe placeholder fallback                |

## Large-Document Paste Interception (v0.5.0)

When pasted HTML or plain text exceeds the threshold (default `64KB`, configurable via `OfficePasteOptions.largePasteThresholdChars`):

1. Intercepts synchronously at **`handleDOMEvents.paste`** in O(1), snapshots clipboard data, and calls `preventDefault()` so the main thread never stalls inside synchronous `parseFromClipboard`;
2. Mounts a lightweight cancellable progress overlay inside `.yaniv-editor__overlay-portal` (pure inline `var(--ye-*)` styling) while parsing atomic top-level blocks in `<= 12ms` time slices — keeping merged `rowspan`/`colspan` tables and nested lists intact;
3. Clicking Cancel, switching to `mode="preview"`, or destroying the editor immediately discards the in-memory `Slice` with zero partial writes and zero partial `update` events;
4. Commits the completed `Slice` at the mapped `SelectionBookmark` in a **single `closeHistory`-bounded transaction**, guaranteeing 1-step full `Undo` and `Redo` even when parsing spans beyond `500ms`.

::: info Desktop Word/WPS Embedded RTF Image Recovery Scope
Safe placeholder fallback (`editor.officePasteImagePlaceholder` + `onPasteFromOfficeWithImages`) remains active in `v0.5.0`. Deterministic VML-to-RTF image recovery is intentionally gated until verified real desktop Word/WPS `HTML+RTF` paired clipboard fixtures are captured.
:::

## Usage

No extra setup: copy from an Office app and **Ctrl/Cmd+V** in the editor. When the gate is off, browser default paste is used.

## Configuration

The `OfficePaste` extension itself supports disabling individual HTML transforms (`htmlTransforms`: `lists` / `bookmarks` / `msoStyles` / `msoHtmlClasses` / `lineNumber` / `imagePlaceholder`, all on by default) plus an `excelTablePaste` switch.

However, the registry only passes `onPasteFromOfficeWithImages` plus a locale-aware `imagePlaceholderHtml`, and **`YanivEditor` exposes no prop to forward the remaining options**. Tuning the pipeline requires calling `OfficePaste.configure({ ... })` yourself and taking over extension registration (custom shell / fork). The individual transform functions are exported from `src/extensions/office-paste` to keep them unit-testable.

## Edge cases

Pasted content comes entirely from outside, so the pipeline clamps malformed input
(regressions live in `officePasteRobustness.test.ts`):

| Input                             | Behaviour                                                                   |
| --------------------------------- | --------------------------------------------------------------------------- |
| `mso-list:none`                   | Word's marker for "this paragraph is _not_ a list item"; kept as-is         |
| Unparseable list id / level       | Paragraph kept as-is — neither converted nor removed                        |
| Level beyond Word's limit (9)     | Clamped to 9, so deep nesting cannot blow the stack during serialization    |
| Hard-coded `color:black` / `#000` | Stripped, so text follows the theme (otherwise black-on-black in dark mode) |
| Images                            | Replaced by a placeholder whose copy follows the UI language                |

## Related

- [Table](./table.md)
- [Word Import and Export](./word-import-export.md)
