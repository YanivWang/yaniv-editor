# Block Editing

Notion-style block editing is driven by `slashCommand` and `dragHandle` capabilities, **enabled by default** on the `notion` preset.

```vue
<YanivEditor preset="notion" appearance="notion" />
```

You can also enable explicitly on other presets:

```vue
<YanivEditor preset="full" :features="{ slashCommand: true, dragHandle: true }" />
```

## Slash Command `/`

Type `/` at the **start of a block** to open the block type menu with search filtering.

The trigger condition is "the block text before the cursor is exactly `/` plus non-whitespace characters", so content may already follow the cursor — the line does not have to be empty. Deleting the `/`, moving the cursor out of that range, or making a non-collapsed selection closes the menu.

### Basic Blocks

Paragraph, headings H1–H3

### Lists

Ordered list, unordered list, task list

### Notion Blocks

| Block type   | Description                                                               | Shortcut                |
| ------------ | ------------------------------------------------------------------------- | ----------------------- |
| Callout      | Callout / tip box with interactive icon & color theme picker in edit mode | Type `> ` at line start |
| Toggle list  | Expandable / collapsible (`Enter` when collapsed inserts paragraph below) | Choose via `/`          |
| ColumnLayout | Two-column layout                                                         | Choose via `/`          |
| Embed        | External link bookmark card (single-click selects in edit mode safely)    | Choose via `/`          |
| Mention      | `@` user/entity (supports `#` filtering and appends a trailing space)     | Type `@`                |

#### Interactive Callout Icon & Color Theme Picker

In edit mode, clicking the leading Callout icon or the hover palette button at the top-right lazy-loads a popover inside `.yaniv-editor__overlay-portal` offering **16 curated document icons**, a reset-to-default icon action, and **10 light/dark-adaptive color themes**. Updates run as single-step undoable transactions, close on `Esc` or outside clicks, and are disabled in `mode="preview"`.

### Advanced Blocks

Blockquote, code block, table, image, video, formula, horizontal rule

The block menu is filtered by gates and schema (e.g., table item hidden when `table` gate is off).

### Mention data

Both the `@` menu and the block menu's "page link" item read the `mentionItems` prop; when omitted or empty (`[]`), they display a localized "No matching results" state (no built-in dummy data). See [Integration Props](../guide/integration-props.md).

## Drag Handle

**Six-dot icon** on the left of each block:

- Click to open insert/action menu ("Turn into" covers paragraph, H1–H3, lists, task list, blockquote, code block, etc. while preserving inline marks)
- Drag to reorder blocks

## Markdown Input Rules

`NotionMarkdownInput` is registered by the `notionBlocks` capability, whose `featureKey` is **`slashCommand`** — so these rules come with `slashCommand`, not with the `notion` preset specifically:

| Input          | Result                                                                        |
| -------------- | ----------------------------------------------------------------------------- |
| `[] ` / `[x] ` | Task list (a space is required after the brackets; `[x]` is case-insensitive) |
| `> `           | Callout block (falls back to blockquote when the schema has no callout)       |
| `---`          | Horizontal rule (no trailing space needed)                                    |

StarterKit's own rules (`#`, `- `, `1. `, ` ``` `, …) work under every preset and are unaffected by this gate.

## Line-Start `+` Button

The `+` to the left of a paragraph (`drag-handle-plus`) is provided by the **dragHandle capability** and opens the insert menu. It is a different thing from the floating text menu:

| UI                                | Provided by                   | Trigger                                                  |
| --------------------------------- | ----------------------------- | -------------------------------------------------------- |
| Line-start `+` / six-dot handle   | the `dragHandle` gate         | hovering a block                                         |
| Floating text menu (FloatingMenu) | preset layout (full / notion) | a **non-empty text selection**; an empty cursor does not |

See [Contextual UI](./contextual-ui.md).

## Preview Mode

Block menu and drag interactions are disabled in preview (`chromePolicy.showBlockPicker=false` + `isEditable` guards).

## Related

- [Feature Matrix](./feature-matrix.md)
- [Contextual UI](./contextual-ui.md)
