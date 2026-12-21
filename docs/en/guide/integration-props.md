# Integration Props

Beyond `preset` and `features`, these host-integration props are read dynamically via runtime getters and **do not trigger session rebuilds** when updated.

## Unified Image & Video Upload

```vue
<YanivEditor
  :upload-image="async (file) => (await uploadToOss(file)).url"
  :max-image-size-bytes="5 * 1024 * 1024"
  :upload-video="async (file) => (await uploadToOss(file)).url"
/>
```

- **Single controlled image pipeline**: Starting in `v0.4.0`, file-picker uploads, drag-and-drop, slash-command image insertion, and **clipboard paste (`PasteImage`)** all route through the same ordered batch upload workflow (`executeImageBatchUploadWorkflow`). It validates image MIME types, blocks `image/svg+xml`, enforces `maxImageSizeBytes` (default 10 MB), binds session `generation`, and maps insertion positions across concurrent transactions.
- **`blob:` preview fallback**: When `uploadImage` / `uploadVideo` are omitted, local files fall back to session-scoped `blob:` object URLs (revoked automatically on unmount) with a notice. Temporary `blob:` URLs expire on reload and **must never be persisted** (static `<YanivContentView>` also rejects `blob:` URLs by default).

## `@` Mention Suggestions (`mentionItems`)

When `slashCommand` is enabled on Full Editor (default in `preset="notion"`) or `toolbar.mention: true` is enabled on Inline Editor, typing `@` opens an instance-scoped suggestion menu:

```vue
<YanivEditor
  preset="notion"
  :mention-items="[
    { id: 'u-1', label: 'Ada', href: '/people/ada', type: 'user' },
    { id: 'p-1', label: 'Release Plan', href: '/pages/release', type: 'page' },
  ]"
/>
```

- **No hardcoded dummy fallback**: Omitting `mentionItems` or passing `[]` renders a localized "No matching results" state rather than placeholder users.
- **Per-instance keyboard ownership & server verification**: Arrow keys, `Enter`, and `Esc` are strictly owned by the currently focused editable instance; always re-verify target `id` permissions on your backend before sending notifications or persisting links.

## Controlled Content (`v-model:content` & `contentFormat`)

### Full Editor

- **Uncontrolled initial document**: Pass `:initial-content="initDoc"` + `@update="onJsonUpdate"`.
- **Controlled two-way binding (`v-model:content`)**: Supports fixed per-instance `contentFormat="json"` (default) or `contentFormat="html"`:

```vue
<YanivEditor v-model:content="docJson" content-format="json" />
<YanivEditor v-model:content="docHtml" content-format="html" />
```

- **Semantic `doc.eq` short-circuit**: Incoming content is parsed against the active schema and compared via `areDocsSemanticallyEqual`. Semantically identical round-trips return with **zero transactions, zero caret jumps, and intact Undo history**. Genuinely new external revisions apply with `EXTERNAL_CONTENT_META` (resetting stale Undo history) and buffer automatically during active CJK IME `composing`. Passing `""` deterministically clears the document to an empty paragraph.
- **Lazy `@update-html`**: HTML serialization only runs when `@update-html` has an active listener or `contentFormat === "html"`.

### Inline Editor

`<YanivInlineEditor v-model:content="replyHtml" />` uses HTML strings with the same semantic `doc.eq` short-circuit, `""` clear semantics, and IME composition buffering.

## Dynamic `placeholder` & Zero-Auto-Trim `maxLength`

```vue
<YanivInlineEditor
  v-model:content="replyHtml"
  :placeholder="dynamicPlaceholder"
  :max-length="500"
  @max-length-exceed="
    ({ current, maxLength, attempted }) => console.warn(current, maxLength, attempted)
  "
/>
```

- **`placeholder`**: Paragraph placeholder text (`""` disables it); updates dynamically with **zero session rebuilds**.
- **`maxLength`**: Counts visible user-perceived graphemes via `Intl.Segmenter` (multi-codepoint ZWJ emoji like `👨‍👩‍👧‍👦` count as `1`) with **zero silent auto-trimming** of legacy over-limit documents. Users can always view, delete, or format over-limit legacy text; only net-growing edits beyond `maxLength` are blocked with `@max-length-exceed`. Reuse `countGraphemes(text)` from the main entry for isomorphic validation.

## Safe `editorProps` & Stable `extraExtensions`

- **`editorProps: SafeHostEditorProps`**: Deep-merges core layout classes and delegates host DOM event handlers dynamically (rebuild-free) after built-in read-only and paste guards.
- **`extraExtensions`**: Accepts `AnyExtension[]` or stable `{ key, revision?, create }` descriptors (preventing infinite rebuilds on new array references while rebuilding deterministically when `revision` changes). All custom extensions and recursive `addExtensions()` children are checked for duplicate names/PluginKeys and wrapped in the preview read-only guard.

## Gallery, Templates, AI, Outline & Z-Index

- **Gallery & templates**: `:gallery-images="images"`, `:custom-templates="templates"` ([Templates & Gallery](../features/templates-gallery.md)).
- **AI host config**: `:ai-config="{ provider: 'openai', storageMode: 'proxy', endpoint: '/api/ai' }"` ([AI Config API](../api/ai-config.md)).
- **Outline initial state**: `:default-outline-expanded="true"` ([Outline](../features/outline.md)).
- **Overlay stacking**: `:z-index-base="1500"` (default `1000`, scoped to `.yaniv-editor__overlay-portal`, never `document.body`; see [Z-Index & Overlays](./z-index.md)).

## Expose Methods

```ts
const editorRef = ref<InstanceType<typeof YanivEditor>>();

editorRef.value?.getEditor(); // Tiptap Editor | null
editorRef.value?.getJSON(); // JSONContent | null
editorRef.value?.getHTML(); // string
editorRef.value?.getText(); // string
editorRef.value?.getCharacterCount(); // number (grapheme count matching maxLength)
```
