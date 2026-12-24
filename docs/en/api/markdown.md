# Markdown Subpackage API (`@yanivjs/yaniv-editor/markdown`)

DOM-free, dual-format (ESM/CJS) isomorphic bidirectional Markdown compiler and clipboard routing API.

## Core Imports

```ts
import {
  parseMarkdownToDoc,
  parseMarkdownToSlice,
  serializeDocToMarkdown,
  createDefaultMarkdownSchema,
  DEFAULT_MARKDOWN_SCHEMA,
  classifyClipboardForMarkdown,
  classifyClipboardHtml,
  computeMarkdownConfidenceScore,
  insertMarkdown,
  pasteClipboardAsMarkdown,
  MarkdownPaste,
} from "@yanivjs/yaniv-editor/markdown";
```

## Parsing & Serialization

### `parseMarkdownToDoc(markdown, options?)`

Parses Markdown into a ProseMirror `Node`, Tiptap `JSONContent`, and structured `warnings`:

```ts
const { doc, json, warnings } = parseMarkdownToDoc("# Title\n\n- [x] Done", {
  schema: DEFAULT_MARKDOWN_SCHEMA, // or pass editor.state.schema
  profile: "default", // "default" | "ai-strict"
  mentionResolver: (handle) => (handle === "ada" ? { id: "u-1", label: "Ada" } : null),
});
```

### `parseMarkdownToSlice(markdown, options?)`

Parses Markdown into a ProseMirror `Slice` ready for selection insertion (single plain inline paragraphs use `openStart = 1, openEnd = 1` for seamless inline blending).

### `serializeDocToMarkdown(docOrJson, options?)`

Serializes a ProseMirror `Node` or Tiptap `JSONContent` into canonical GFM + LaTeX + Callout Markdown along with structured lossy `warnings`:

```ts
const { markdown, warnings } = serializeDocToMarkdown(editor.getJSON(), {
  profile: "default", // "ai-strict" strips media and silently unwraps legacy aiHighlight
});
```

## Editor Commands & Extension

### `insertMarkdown(editor, markdown, options?)`

Inserts Markdown in a single `closeHistory`-bounded Undo step and returns `true` only when the document actually changed:

```ts
insertMarkdown(editor, "## Section\n\nBody text", {
  insertAt: pos, // safe block-boundary insertion without stepping into adjacent tables
  profile: "default",
  onWarnings: (warnings) => console.debug(warnings),
});
```

### `pasteClipboardAsMarkdown(editor, markdownText?, options?)`

Reads clipboard text (or uses `markdownText`), tracks `SelectionBookmark` mapping across async reads, inserts atomically, and surfaces a localized overlay notice if clipboard access fails or is empty.

### `MarkdownPaste` Extension Commands

When `MarkdownPaste` is registered:

- `editor.commands.insertMarkdown(markdown, options?)`
- `editor.commands.pasteAsMarkdown(markdown?, options?)`
