# Inline Composition

Inline Editor has no preset layer. Its default toolbar targets compact comment and form inputs:

```ts
{
  undoRedo: true,
  textFormat: true,
  link: true,
}
```

Pass `toolbar` for fine-grained control (including lazy-split `emoji`, `mention`, `image`, and `codeBlock`):

```vue
<YanivInlineEditor
  v-model:content="html"
  mode="edit"
  :toolbar="{
    undoRedo: true,
    textFormat: true,
    emoji: true,
    mention: true,
    image: true,
    link: true,
    list: true,
  }"
/>
```

`toolbar` drives extension registration directly (`toolbar.image !== true` skips loading/registering image extensions; `emoji` is `ui-only` and registers no empty extension).

For custom inline shells calling `buildExtensions("inline", ctx)` directly:

```ts
import { ref } from "vue";
import { buildExtensions, resolveInlineGates, CAPABILITIES } from "@yanivjs/yaniv-editor/inline";
import { loadLocale } from "@yanivjs/yaniv-editor";

const toolbar = { undoRedo: true, textFormat: true, link: true, mention: true, image: true };
const gates = resolveInlineGates(toolbar, CAPABILITIES);

const extensions = await buildExtensions("inline", {
  gates,
  // Resolved locale message object (static snapshot, not a Ref)
  locale: await loadLocale("en-US"),
  // Must be Readonly<Ref<boolean>>: read-only transaction guard reads .value
  isEditable: ref(true),
  blockMenuHost,
  upload: { image: () => uploadToOss, video: () => undefined },
  galleryImages: () => [],
  // Consumed dynamically by MentionExtension when mention gate is active
  mentionItems: () => [{ id: "u-1", label: "Ada", type: "user" }],
  officePaste: { onPasteFromOfficeWithImages: () => undefined },
  outline: { scrollParent: () => null, bindScrollParent: () => {} },
  aiConfig: () => undefined,
  // Dynamic getters (rebuild-free updates)
  placeholder: () => "Write something…",
  maxLength: () => 500,
  extraExtensions: [],
});
```

See `src/capabilities/types.ts` for the full `BuildExtensionsCtx` shape:

- `locale` is the **resolved message object**, not a locale code string;
- `isEditable` must be a `Readonly<Ref<boolean>>` consumed by `ReadonlyTransactionGuard`;
- `placeholder`, `maxLength`, `mentionItems`, `upload`, and `hostEditorProps` use dynamic getters so prop updates never rebuild the session;
- `extraExtensions` accepts `AnyExtension` items or stable `{ key, revision?, create }` descriptors.
