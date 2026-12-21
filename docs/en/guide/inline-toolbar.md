# Inline Toolbar

The Inline Editor controls both toolbar buttons and on-demand extension registration via `toolbar: InlineToolbarConfig`.

## Defaults

```ts
{ undoRedo: true, textFormat: true, link: true }
```

## All Switches (Including Code-Split Comment Extensions)

| Key           | Registered extensions / behavior                                     | Description                                               |
| ------------- | -------------------------------------------------------------------- | --------------------------------------------------------- |
| `undoRedo`    | StarterKit `undoRedo`                                                | Undo / redo                                               |
| `heading`     | StarterKit `heading` (levels 1–6)                                    | Heading levels                                            |
| `textFormat`  | StarterKit `bold` / `italic` / `strike` + `Underline`                | Bold, italic, underline, strikethrough                    |
| `list`        | StarterKit `bulletList` / `orderedList` + TaskList/TaskItem          | Ordered / unordered / task lists                          |
| `align`       | TextAlign (heading + paragraph)                                      | Text alignment                                            |
| `link`        | Link extension + link bubble (`showLinkBubble`)                      | Insert & edit links                                       |
| `clearFormat` | — (button only, shares `inline-starter`)                             | Clear formatting                                          |
| `font`        | TextStyle + FontFamily + FontSize                                    | Font family and size                                      |
| `codeBlock`   | `codeBlockLowlight` (lazy loaded)                                    | Syntax-highlighted code block                             |
| `emoji`       | **`ui-only`** (no dummy extension; lazy 2D keyboard accessible grid) | Insert Unicode / ZWJ emoji as single undoable step        |
| `image`       | `ResizableImage` + `PasteImage` + `showImageToolbar` (lazy)          | Unified `uploadImage` picker/drop/paste & image alignment |
| `mention`     | `MentionExtension` + `showMentionMenu` (lazy)                        | `@` mention popup & trigger button (pass `mentionItems`)  |

**Rules**:

- When `toolbar.x !== true`, the button is hidden and its extension chunk is neither statically imported nor registered in the ProseMirror schema.
- `emoji` is declared with `kind: "ui-only"` in the Capability Registry: passing `:toolbar="{ emoji: true }"` renders the inline toolbar cleanly without registering an empty extension.
- `placeholder` and `maxLength` update dynamically at runtime with **zero session rebuilds**.

## Comment Composer Example

```vue
<YanivInlineEditor
  v-model:content="html"
  mode="edit"
  appearance="shadcn"
  color-mode="auto"
  placeholder="Write a comment (@mention, emoji, images supported)…"
  :max-length="500"
  :mention-items="members"
  :upload-image="uploadToOss"
  :toolbar="{
    undoRedo: true,
    textFormat: true,
    emoji: true,
    mention: true,
    image: true,
    link: true,
    codeBlock: true,
  }"
/>
```

## Custom Slot & Read-Only Feeds

- Use the `#toolbar` slot to compose a custom toolbar layout — see [Inline Composition](./inline-composition.md).
- Under `mode="preview"`, `InlineChromePolicy` turns off `showInlineToolbar`, `showLinkBubble`, `showImageToolbar`, `showMentionMenu`, and `showCharacterCount`.
- Because `toolbar` scopes the editing schema on `<YanivInlineEditor>`, prefer zero-kernel `<YanivContentView>` when rendering published comment feeds (see [Static View & Portable HTML](./static-content.md)).
