# YanivInlineEditor API

## Import

```ts
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";
```

## Props

| Prop                   | Type                                                      | Default                        | Description                                                     |
| ---------------------- | --------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------- |
| `content`              | `string`                                                  | `undefined`                    | HTML content, supports `v-model:content` (`""` clears document) |
| `mode`                 | `"edit" \| "preview"`                                     | `"edit"`                       | Runtime state                                                   |
| `appearance`           | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`                    | Visual appearance skin                                          |
| `shadcnColorFormat`    | `"css-color" \| "hsl-channels"`                           | `"css-color"`                  | Host CSS variable format under `appearance="shadcn"`            |
| `customAppearanceVars` | `Record<string, string>`                                  | —                              | Per-instance `--ye-*` visual variables                          |
| `colorMode`            | `"light" \| "dark" \| "auto"`                             | `"light"`                      | Color mode                                                      |
| `toolbar`              | `InlineToolbarConfig`                                     | undo/redo + text format + link | Toolbar & schema switches (incl. `emoji` / `mention` / `image`) |
| `placeholder`          | `string`                                                  | —                              | Paragraph hint (`""` disables; updates **without** rebuild)     |
| `maxLength`            | `number`                                                  | —                              | `Intl.Segmenter` grapheme limit (zero auto-trim; rebuild-free)  |
| `showCharacterCount`   | `boolean`                                                 | auto on when `maxLength` set   | Show bottom grapheme counter badge                              |
| `uploadImage`          | `(file: File) => Promise<string>`                         | `blob:` object URL fallback    | Unified image upload handler when `toolbar.image: true`         |
| `maxImageSizeBytes`    | `number`                                                  | `10485760` (10 MB)             | Per-image upload byte limit                                     |
| `mentionItems`         | `MentionItem[]`                                           | `undefined`                    | `@` mention items when `toolbar.mention: true`                  |
| `extraExtensions`      | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`                           | Extra extensions or `{ key, revision?, create }` descriptors    |
| `editorProps`          | `SafeHostEditorProps`                                     | —                              | Safe ProseMirror `EditorProps` subset (**rebuild-free**)        |
| `locale`               | `string`                                                  | `"zh-CN"`                      | Locale code                                                     |
| `zIndexBase`           | `number`                                                  | `1000`                         | Overlay z-index base; no session rebuild                        |

::: tip What triggers a session rebuild?
Only changes to enabled `toolbar` capabilities, `locale`, or the stable signature of `extraExtensions` update `sessionKey` and run a two-phase `lastGoodSnapshot` rebuild. `placeholder`, `maxLength`, `editorProps`, `mentionItems`, `uploadImage`, `appearance`, `colorMode`, and `zIndexBase` all update dynamically with **zero session rebuilds**.
:::

## Events

| Event               | Payload                        | Description                                                             |
| ------------------- | ------------------------------ | ----------------------------------------------------------------------- |
| `update:content`    | `string`                       | Emits `editor.getHTML()` on updates (pairs with `v-model:content`)      |
| `max-length-exceed` | `MaxLengthExceedPayload`       | Fired when net-growing user input exceeds `maxLength`                   |
| `content-error`     | `ContentSyncDiagnostic`        | Fired when controlled `content` fails validation                        |
| `session-error`     | `EditorSessionErrorDiagnostic` | Fired on extension conflict, incompatible atomic nodes, or init failure |

## Slots

| Slot      | Scope                                                     | Description                                                              |
| --------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| `toolbar` | `{ editor: Editor \| null, config: InlineToolbarConfig }` | Replaces built-in `InlineToolbar`; renders built-in toolbar when omitted |

The slot renders only when `chromePolicy.showInlineToolbar === true` (`mode="edit"` and at least one registered slug in `toolbar` is `true`, including `ui-only` `emoji`).

## Expose

```ts
interface YanivInlineEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  getCharacterCount: () => number;
}
```

## Advanced Exports

To keep the minimal `<YanivInlineEditor />` static import closure lean, `/inline` exports core toolbar building blocks and extension builders (heavy comment blocks like `emoji`, `image`, and `mention` are code-split lazily inside `InlineToolbar`):

```ts
import {
  InlineToolbar,
  UndoRedoButton,
  LinkButton,
  buildExtensions,
  resolveInlineGates,
  resolveShowInlineToolbar,
  CAPABILITIES,
  provideYanivEditor,
  useYanivEditor,
} from "@yanivjs/yaniv-editor/inline";
```

See [Inline Composition](../guide/inline-composition.md) for details.
