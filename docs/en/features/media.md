# Media

Image and video are separate capabilities, controlled by `features.image` and `features.video` respectively.

## Enable

```vue
<YanivEditor preset="full" />
<YanivEditor preset="basic" :features="{ video: true }" />
<YanivEditor preset="full" :features="{ image: true, video: false }" />
```

## Upload

When `uploadImage` / `uploadVideo` are not provided, local uploads fall back to a **`blob:` object URL** (`URL.createObjectURL(file)`) and show an "upload handler not configured" notice.
Such a URL dies on reload, so it is preview-only and must not be persisted:

```vue
<YanivEditor
  preset="full"
  :upload-image="async (file) => uploadToServer(file)"
  :upload-video="async (file) => uploadToServer(file)"
/>
```

Upload callback changes **do not** trigger session rebuild; extensions read the latest reference via getters at event time.

## Image

- **Block atomic node**: `ResizableImage` is a standard block-level atomic node (`inline: false, group: "block", atom: true`), eliminating tall image-height text carets; selecting it shows an outline and resize handle, pressing `Enter` inserts a new empty paragraph directly below, and a zero-AST virtual trailing click zone (`TrailingBlock`) lets users click below trailing media to keep typing without polluting exported HTML/Markdown.
- **Insert & selection**: available via full header, or under `notion` via `/` and the `+` block menu (the floating menu has no image entry). Inserting into an empty line automatically keeps the image in `NodeSelection` and opens its toolbar instead of dropping the caret onto the next block.
- **Directional deletion**: pressing `Backspace` or clicking the toolbar delete button removes the image block and moves the caret to the end of the previous sibling block in the same parent (preventing jumps into a following table); pressing `Delete` lands at the start of the next sibling block, or replaces a sole child with an empty paragraph in place.
- **When selected**: image context bar (`ImageToolbar`) — left / center / right alignment (single-step undoable while keeping selection), preview (modal), delete.
- **Resize**: drag-resize comes from `ResizableImage` (`enableResize: true`) node handles, not from the context bar.
- **Paste**: the `PasteImage` extension registers alongside the `image` gate and routes clipboard images through the same controlled `uploadImage` batch pipeline as file-picker and drag-and-drop uploads (never inserting raw Base64 DataURLs, while blocking `image/svg+xml` and enforcing `maxImageSizeBytes`).

## Video

- **Insert & unified block behavior**: available via full header and notion block menu; shares the same block-media selection and keyboard lifecycle as images — auto-selects on insert, creates a paragraph below on `Enter`, and places the caret directionally on `Backspace` / `Delete` / toolbar deletion.
- **When selected**: video context bar (`VideoToolbar`) — preview playback (modal), delete.
- Videos remain playable in preview mode (`mode="preview"`).

::: tip Media context bars are localised
`ImageToolbar` / `VideoToolbar` labels go through `useEditorT()` and follow `locale`.
:::

## Accessibility: video captions

The `<video>` elements rendered by `VideoToolbar` and in the document do **not** get an
automatic `<track>`. The editor cannot know whether an uploaded asset ships captions, and an
empty track is noise for screen readers.

Captions are a content-side responsibility: return a WebVTT alongside the asset from your
`uploadVideo` handler and attach it in your own playback surface.

```ts
const uploadVideo = async (file: File) => {
  const { videoUrl } = await api.upload(file);
  return videoUrl;
};
```

## Gallery

full preset header "Gallery" collects images from the current document, or accepts an external list via `galleryImages`. See [Templates and Gallery](./templates-gallery.md).

## Related

- [Feature Matrix](./feature-matrix.md)
- [Integration Props](../guide/integration-props.md)
