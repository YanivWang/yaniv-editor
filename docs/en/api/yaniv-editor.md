# YanivEditor API

## Import

```ts
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";
```

## Props

| Prop                     | Type                                                      | Default                        | Description                                                              |
| ------------------------ | --------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------ |
| `mode`                   | `"edit" \| "preview"`                                     | `"edit"`                       | Runtime state                                                            |
| `preset`                 | `"basic" \| "full" \| "notion"`                           | `"basic"`                      | Full Editor feature plan                                                 |
| `appearance`             | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`                    | Visual skin                                                              |
| `shadcnColorFormat`      | `"css-color" \| "hsl-channels"`                           | `"css-color"`                  | Host CSS variable format under `appearance="shadcn"`                     |
| `colorMode`              | `"light" \| "dark" \| "auto"`                             | `"light"`                      | Color mode (`"auto"` observes host `.dark` / `[data-color-mode]`, or OS) |
| `features`               | `FeatureConfig`                                           | preset defaults                | Capability overrides (`undefined` inherits preset)                       |
| `initialContent`         | `string \| JSONContent`                                   | `"<p>开始编辑你的文档...</p>"` | Uncontrolled initial document (when `content` is `undefined`)            |
| `content`                | `JSONContent \| string`                                   | `undefined`                    | Controlled document (`v-model:content`; `""` clears to empty paragraph)  |
| `contentFormat`          | `"json" \| "html"`                                        | `"json"`                       | Fixed per-instance controlled format                                     |
| `placeholder`            | `string`                                                  | locale default                 | Paragraph placeholder (`""` disables; rebuild-free dynamic updates)      |
| `maxLength`              | `number`                                                  | —                              | `Intl.Segmenter` grapheme limit (zero auto-trim; rebuild-free updates)   |
| `customAppearanceVars`   | `Record<string, string>`                                  | —                              | Per-instance visual CSS variables (not z-index)                          |
| `zIndexBase`             | `number`                                                  | `1000`                         | Overlay z-index base (`--ye-z-base`); no session rebuild                 |
| `uploadImage`            | `(file: File) => Promise<string>`                         | `blob:` object URL fallback    | Unified image upload handler (picker, drop, paste, slash command)        |
| `maxImageSizeBytes`      | `number`                                                  | `10485760` (10 MB)             | Per-image upload byte limit                                              |
| `uploadVideo`            | `(file: File) => Promise<string>`                         | `blob:` object URL fallback    | Video upload handler                                                     |
| `galleryImages`          | `GalleryImage[]`                                          | current document images        | External gallery source                                                  |
| `customTemplates`        | `TemplateItem[]`                                          | built-in templates             | Extra templates                                                          |
| `mentionItems`           | `MentionItem[]`                                           | `undefined`                    | `@` mention items (requires `slashCommand`; `[]` shows localized empty)  |
| `extraExtensions`        | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`                           | Extra extensions or `{ key, revision?, create }` descriptors             |
| `editorProps`            | `SafeHostEditorProps`                                     | —                              | Safe ProseMirror `EditorProps` subset (rebuild-free delegation)          |
| `locale`                 | `string`                                                  | `"zh-CN"`                      | Locale code (`zh-CN` \| `en-US`)                                         |
| `defaultOutlineExpanded` | `boolean`                                                 | `false`                        | Initial outline panel state when `outline` gate is on                    |
| `aiConfig`               | `YanivEditorAiConfig`                                     | —                              | Host-owned AI config                                                     |

## Events

| Event               | Payload                        | Description                                                             |
| ------------------- | ------------------------------ | ----------------------------------------------------------------------- |
| `update`            | `JSONContent`                  | Emits current ProseMirror JSON on document updates                      |
| `update:content`    | `JSONContent \| string`        | Pairs with `v-model:content` using `contentFormat`                      |
| `update-html`       | `string`                       | Lazily serialized only when listened to or `contentFormat === "html"`   |
| `max-length-exceed` | `MaxLengthExceedPayload`       | Fired when net-growing user input exceeds `maxLength`                   |
| `content-error`     | `ContentSyncDiagnostic`        | Fired when controlled `content` fails format validation                 |
| `session-error`     | `EditorSessionErrorDiagnostic` | Fired on extension conflict, incompatible atomic nodes, or init failure |

## Examples

```vue
<YanivEditor v-model:content="docJson" preset="full" appearance="shadcn" color-mode="auto" />
<YanivEditor v-model:content="docHtml" content-format="html" preset="notion" appearance="notion" />
<YanivEditor appearance="custom" :custom-appearance-vars="{ '--ye-primary': '#6366f1' }" />
```

## Expose

```ts
interface YanivEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  getCharacterCount: () => number;
}
```

## Advanced Exports

See [Composables](./composables.md) for runtime and counting helpers:

- `countGraphemes`, `areDocsSemanticallyEqual`, `ContentAdapter`, `applyPhaseTransition`, `BYPASS_GUARD_META`
- `resolveEditorProfile`, `mergeFeatures`, `resolveChromePolicy`, `computeSessionKey`, `resolveEnabledCapabilities`
- `buildExtensions`, `CAPABILITIES`, `applyGatesToToolbarConfig`, `resolveShowInlineToolbar`
