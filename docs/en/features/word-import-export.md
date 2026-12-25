# Word Import and Export

Word tools belong to the **full preset header**, independent of the `appearance="word"` visual skin.

Install the optional peers on demand when your app uses `.docx` import or export (omitting them never breaks Vite builds and surfaces a clean instance notice if clicked):

```bash
pnpm add mammoth          # required for .docx import
pnpm add docx file-saver  # required for .docx export
```

```vue
<YanivEditor preset="full" :upload-image="uploadImage" />
<YanivEditor preset="full" appearance="word" :upload-image="uploadImage" />
```

## Safe Bounded Import (`.docx`)

- **ZIP & Image Pixel Bomb Pre-Scan (`docxZipGuard`)**: Pure TypeScript zero-dependency pre-scanner runs before `mammoth` — blocks invalid ZIPs, entry count bombs (`> 2000`), cross-checked Central Directory / Local Header uncompressed byte explosions (`> 64MB`), suspicious compression ratios, and embedded `word/media/*` pixel bombs (`> 25MP` single / `> 120MP` total).
- **Bounded-Concurrency Managed Images**: Hooks `mammoth.images.imgElement` with concurrency `3` into the editor's image strategy — calls `:upload-image` (validated via `normalizeSafeMediaUrl`) when configured, or falls back to lifecycle-managed session `blob:` URLs registered with `EditorShell`; SVG and oversized images degrade gracefully into `warnings`.
- **Dual Import Modes (Insert at Cursor / Replace Document)**: Opening the import modal automatically defaults to **Insert at cursor** when the document already has content (preserving existing content and inserting full blocks at the snapshotted cursor/selection without an overwrite dialog) and **Replace document** on empty documents, with a one-click toggle inside the modal.
- **Isomorphic Sanitization & Single-Step Undo**: `mammoth` output passes through `sanitizeHtmlToHast` and commits via a `closeHistory`-bounded atomic transaction in both insert and replace modes so a single `Undo` restores the previous document.
- **Two-Stage Conflict Protection**: Prompts before replacing a non-empty document in replace mode, and prompts again with a **concurrent edit conflict dialog** if the document was edited while async parsing/uploading was running (automatically remapping the cursor selection via `transaction.mapping` in insert mode).

## High-Fidelity Schema JSON Export (`.docx`)

The single export core `exportDocJsonToWord(doc: JSONContent, options?)` compiles `editor.getJSON()` directly into OOXML (legacy `exportToWord(html)` delegates through isomorphic HAST conversion `htmlToDocJson` to the exact same core and returns `{ blob, warnings }`):

- **A4 Page & Strict Unit Conversion**: Explicit A4 section (`11906 × 16838` twips) and margins; converts strictly positive `px` values (`twip = px × 15`, `halfPoint = px × 1.5`) and refuses blind `em`/`rem`/`%` math.
- **Full Marks & Rich Blocks**:
  - Inline marks: 6-digit RGB text color, font family, font size, `w:shd` full-RGB highlight shading, bold/italic/underline/strike, sub/superscript, monospace inline code, safe `ExternalHyperlink`, and silent unwrapping of legacy `aiHighlight`;
  - Tables & lists: `rowSpan` (`w:vMerge`), `columnSpan` (`w:gridSpan`), scaled `colwidth`, cell shading, repeating header rows, nested bullet lists, independent ordered lists with custom `start`, and `☑ / ☐` task lists;
  - Containers & media: styled Callout boxes with icons, code blocks, inline/block Math LaTeX, Mentions; linear reading-order expansion for Toggle / Columns and link cards for Video / Embed with structured `warnings`.
- **Magic-Byte Media Pipeline**: Single-flight URL deduplication, timeout and per-image/total byte limits, and strict header magic-byte verification:
  - PNG / JPG / GIF / BMP: scaled to A4 content width directly into `ImageRun`;
  - WebP / AVIF: transcoded to PNG in browser via `createImageBitmap` / OffscreenCanvas (graceful text placeholder + `warnings` in headless Node);
  - SVG: strips `<script>`, `on*`, `<foreignObject>`, and external `href`/`url(...)`, paired with a real PNG fallback matching `docx@9.7.1` `SvgMediaOptions`;
  - CORS / 404 / timeout / invalid magic: degrades the failed image to `[Image: ...]` + `warnings` without aborting the `.docx` export.

## vs Office Paste

| Capability | Word import/export | Office paste       |
| ---------- | ------------------ | ------------------ |
| Control    | full header        | `officePaste` gate |
| Scenario   | Whole `.docx` file | Clipboard Ctrl+V   |
| notion     | ❌                 | ✅                 |

## Related

- [Office Paste](./office-paste.md)
- [Bidirectional Markdown Engine](./markdown.md)
