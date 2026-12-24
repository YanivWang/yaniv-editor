# Office Paste

Controlled by `features.officePaste`, enhances content pasted from Word / Excel / WPS.

## Enable

```vue
<YanivEditor preset="full" />
<YanivEditor preset="notion" />
```

## Support

| Source               | Behavior                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Word / WPS HTML      | Transform pipeline for lists, bookmarks, MSO styles/classes, line numbers, VML slot folding & safe HTTP URLs        |
| Word / WPS RTF       | Bounded RTF parser + deterministic `spid/shplid` conservative image recovery with content-hash deduplication        |
| Excel                | Table structure transform with cell background, alignment, and text colors                                          |
| Large document       | `handleDOMEvents.paste` O(1) interception + sliced background parsing + single-step atomic Undo                     |
| Unrecoverable images | Vector graphics (EMF/WMF), count mismatches, or upload failures render placeholders + `onPasteFromOfficeWithImages` |

## Large-Document Paste Interception (v0.5.0)

When pasted HTML or plain text exceeds the threshold (default `64KB`, configurable via `OfficePasteOptions.largePasteThresholdChars`):

1. Intercepts synchronously at **`handleDOMEvents.paste`** in O(1), snapshots clipboard data, and calls `preventDefault()` so the main thread never stalls inside synchronous `parseFromClipboard`;
2. Mounts a lightweight cancellable progress overlay inside `.yaniv-editor__overlay-portal` (pure inline `var(--ye-*)` styling) while parsing atomic top-level blocks in `<= 12ms` time slices — keeping merged `rowspan`/`colspan` tables and nested lists intact;
3. Clicking Cancel, switching to `mode="preview"`, or destroying the editor immediately discards the in-memory `Slice` with zero partial writes and zero partial `update` events;
4. Commits the completed `Slice` at the mapped `SelectionBookmark` in a **single `closeHistory`-bounded transaction**, guaranteeing 1-step full `Undo` and `Redo` even when parsing spans beyond `500ms`.

## Desktop Word / WPS RTF Conservative Image Recovery (v0.5.1)

When pasting rich documents with embedded images from desktop Microsoft Word or WPS (clipboard carries both `text/html` and `text/rtf` / `application/rtf`):

1. **Logical slot folding**: Before destructive transforms run, a linear `O(N)` quote-aware scanner folds mutually exclusive VML (`<!--[if gte vml 1]>`) + `!vml` `<img>` + hidden zero-size `class=shape` shadow tags into a single logical image slot, strips list-bullet decorative `<img>` tags, and preserves valid `http(s):` external URLs (decoding entities such as `&amp;`);
2. **Bounded pure-TS RTF parsing**: An iterative-stack parser enforces total byte, nesting depth, balanced-group, `\binN` bounds, and real PNG/JPEG magic-byte & pixel-dimension limits while excluding headers/footers, footnotes, `listpicture`, `fIsBullet=1`, `nonshppict`, `shprslt`, `fillBlip`, and unknown `{\*\...}` destinations;
3. **Conservative binding & deduplicated uploads**: Only unique `o:spid === \shplid` matches or unambiguous equal-length anonymous topologies are uploaded through the host's `uploadImage` handler (falling back to session-revoked `blob:` URLs), deduplicated by content hash and committed atomically via the single `closeHistory` transaction pipeline;
4. **Never guess on ambiguity**: Count mismatches, duplicate keys, EMF/WMF vectors (`\emfblip`/`\wmetafile`), or single-image upload errors render explicit placeholders in place with structured `warnings` and invoke `onPasteFromOfficeWithImages`.

> **Desktop WPS on macOS (v0.5.2)**: When copying documents with images from WPS Office on macOS into browsers, the clipboard provides `text/html` with local `ksohtml` file paths and no `text/rtf`. The pipeline recognizes WPS markup, strips local `file://` paths into explicit placeholders with `onPasteFromOfficeWithImages`, and preserves tables and `class=15` lists cleanly (covered by 3 real sanitized WPS fixtures and Chromium E2E tests).

## Usage

No extra setup: copy from an Office app and **Ctrl/Cmd+V** in the editor. When the gate is off, browser default paste is used.

## Configuration

The `OfficePaste` extension itself supports disabling individual HTML transforms (`htmlTransforms`: `lists` / `bookmarks` / `msoStyles` / `msoHtmlClasses` / `lineNumber` / `imagePlaceholder`, all on by default) plus an `excelTablePaste` switch.

The capability registry automatically forwards `onPasteFromOfficeWithImages`, the locale-aware `imagePlaceholderHtml`, and the host's `uploadImage` / `maxImageSizeBytes` / session `blob:` registry to `OfficePaste`. To fine-tune `htmlTransforms`, `rtfLimits`, or large-paste thresholds, call `OfficePaste.configure({ ... })` in a custom shell. All slot-folding, RTF parsing, and recovery helpers are exported from `src/extensions/office-paste`.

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
