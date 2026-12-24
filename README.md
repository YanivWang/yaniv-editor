# Yaniv Editor

English | [简体中文](./README.zh-CN.md)

Enterprise-grade headless Vue 3.5+ & Tiptap 3 rich-text editor, isomorphic Markdown AST engine, and zero-kernel content display library (**v0.5.0**).

| Shape               | Import                           | Stylesheet                          | Use case                                                             |
| ------------------- | -------------------------------- | ----------------------------------- | -------------------------------------------------------------------- |
| `YanivEditor`       | `@yanivjs/yaniv-editor`          | `@yanivjs/yaniv-editor/style.css`   | Documents, CMS, knowledge bases, e-commerce authoring                |
| `YanivInlineEditor` | `@yanivjs/yaniv-editor/inline`   | `@yanivjs/yaniv-editor/inline.css`  | Comments, forum replies, compact form inputs (zero Full shell code)  |
| `YanivContentView`  | `@yanivjs/yaniv-editor/content`  | `@yanivjs/yaniv-editor/content.css` | **Zero-editor-kernel** isomorphic SSR/client display & portable HTML |
| Markdown AST        | `@yanivjs/yaniv-editor/markdown` | —                                   | Isomorphic DOM-free bidirectional Markdown compiler & paste routing  |
| AI (optional)       | `@yanivjs/yaniv-editor/ai`       | Included in `style.css`             | Instance-scoped AI session controller, `YanivAiHost` & extensions    |

Full API reference and guides live in [`docs/`](./docs/index.md) ([live docs](https://yanivwang.github.io/yaniv-editor/) · `pnpm docs:dev` locally). [Live demo](https://yanivwang.github.io/yaniv-editor/examples/). Breaking changes & migration guide: [`CHANGELOG.md`](./CHANGELOG.md). Architecture spec: [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Install

`v0.4.0` completely removes `ant-design-vue` (built on headless `reka-ui` primitives and 65 single-file tree-shakeable SVG icons) and bundles built-in leaf extensions in `dependencies` (code-split dynamically by capability gates). Host apps only need `vue` (`^3.5.0`) and the 4 core singleton Tiptap packages:

```bash
pnpm add @yanivjs/yaniv-editor vue @tiptap/core @tiptap/vue-3 @tiptap/starter-kit @tiptap/pm
```

On-demand optional peer dependencies (install only when your app uses these features; omitting them never breaks Vite builds):

- **Math formulas (KaTeX)**: `pnpm add katex` (and import `"katex/dist/katex.min.css"` in your host app)
- **Word `.docx` import**: `pnpm add mammoth`
- **Word `.docx` export**: `pnpm add docx file-saver`

### Entry points

```ts
// 1. Full editor
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";

// 2. Inline / comment editor
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";

// 3. Isomorphic zero-editor-kernel static display & portable HTML
import { YanivContentView, sanitizeYanivHtml, toPortableHtml } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";

// 4. Bidirectional DOM-free Markdown AST compiler & clipboard routing
import {
  parseMarkdownToDoc,
  serializeDocToMarkdown,
  MarkdownPaste,
} from "@yanivjs/yaniv-editor/markdown";

// 5. AI (optional — instance-scoped controller, DecorationSet plugin & declarative YanivAiHost)
import {
  AiSessionExtension,
  AiSessionController,
  YanivAiHost,
  ContinueWritingExtension,
  AiMenuButton,
  useAiConfig,
} from "@yanivjs/yaniv-editor/ai";
```

## Quick Start

### 1. Full Editor (Controlled JSON / HTML or Uncontrolled Initial Content)

`YanivEditor` supports uncontrolled `:initial-content` + `@update` as well as semantic `doc.eq` short-circuited `v-model:content` (zero caret jump on round-trip, `""` controlled clear, IME composition buffering, with fixed per-instance `contentFormat="json" | "html"`):

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";
import type { JSONContent } from "@tiptap/core";

const doc = ref<JSONContent>({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello Yaniv v0.5.0" }] }],
});
</script>

<template>
  <YanivEditor
    v-model:content="doc"
    content-format="json"
    mode="edit"
    preset="full"
    appearance="shadcn"
    color-mode="auto"
  />
</template>
```

### 2. Inline & Comment Editor (Code-Split Comment Extensions)

`YanivInlineEditor` binds HTML via `v-model:content` and supports on-demand `emoji`, `mention`, `image`, `codeBlock`, and zero-auto-trim `Intl.Segmenter` grapheme `maxLength`:

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";

const replyHtml = ref("<p></p>");
const members = [
  { id: "u-1", label: "Ada", type: "user" as const },
  { id: "u-2", label: "Grace", type: "user" as const },
];
</script>

<template>
  <YanivInlineEditor
    v-model:content="replyHtml"
    appearance="shadcn"
    color-mode="auto"
    placeholder="Write a reply with @mentions, emoji, and images…"
    :max-length="500"
    :mention-items="members"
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
</template>
```

### 3. Zero-Kernel Static Display & Portable HTML (SSR / Product Detail / Comment Feeds)

`@yanivjs/yaniv-editor/content` and `content.css` ship **zero `@tiptap/*`, `prosemirror-*`, or `reka-ui` runtime/type dependencies**. Its pure-data HAST three-stage pipeline sanitizes UGC, enriches static structures (`<details>` toggles, Callout body wrappers, safe Embed bookmark cards, isolated KaTeX & `lowlight` highlighting), and renders identically under Node 22 DOM-free SSR `renderToString` and client hydration:

```vue
<script setup lang="ts">
import { YanivContentView, toPortableHtml } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";

const articleHtml = '<div data-type="callout" data-icon="💡"><p>Zero editor kernel</p></div>';
const { html: wechatHtml, warnings } = toPortableHtml(articleHtml, { target: "wechat-mp" });
</script>

<template>
  <YanivContentView :content="articleHtml" appearance="shadcn" color-mode="auto" />
</template>
```

## Full Editor API (`YanivEditor`)

| Prop                     | Type                                                      | Default                        | Notes                                                                    |
| ------------------------ | --------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------ |
| `mode`                   | `"edit" \| "preview"`                                     | `"edit"`                       | Edit vs read-only display                                                |
| `preset`                 | `"basic" \| "full" \| "notion"`                           | `"basic"`                      | Default capability + layout plan                                         |
| `appearance`             | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`                    | Visual theme skin                                                        |
| `shadcnColorFormat`      | `"css-color" \| "hsl-channels"`                           | `"css-color"`                  | Tailwind v4 full color values vs Tailwind v3 bare HSL channels           |
| `colorMode`              | `"light" \| "dark" \| "auto"`                             | `"light"`                      | Color mode (`"auto"` tracks host `.dark` / `[data-color-mode]`, then OS) |
| `features`               | `FeatureConfig`                                           | preset defaults                | Explicit capability overrides (`undefined` inherits preset)              |
| `initialContent`         | `string \| JSONContent`                                   | built-in placeholder paragraph | Uncontrolled initial document (used when `content` is `undefined`)       |
| `content`                | `JSONContent \| string`                                   | `undefined`                    | Controlled document (`v-model:content`; `""` clears to empty paragraph)  |
| `contentFormat`          | `"json" \| "html"`                                        | `"json"`                       | Fixed per-instance controlled format                                     |
| `placeholder`            | `string`                                                  | locale default                 | Paragraph placeholder (`""` disables; updates without session rebuild)   |
| `maxLength`              | `number`                                                  | —                              | `Intl.Segmenter` grapheme limit (zero silent trim; updates rebuild-free) |
| `customAppearanceVars`   | `Record<string, string>`                                  | —                              | Per-instance visual `--ye-*` tokens when `appearance="custom"`           |
| `zIndexBase`             | `number`                                                  | `1000`                         | Overlay z-index base (`--ye-z-base`)                                     |
| `uploadImage`            | `(file: File) => Promise<string>`                         | `blob:` object URL fallback    | Unified image upload handler (picker, drop, paste, slash command)        |
| `maxImageSizeBytes`      | `number`                                                  | `10485760` (10 MB)             | Per-image upload byte limit                                              |
| `uploadVideo`            | `(file: File) => Promise<string>`                         | `blob:` object URL fallback    | Video upload handler                                                     |
| `galleryImages`          | `GalleryImage[]`                                          | images from current doc        | External gallery source                                                  |
| `customTemplates`        | `TemplateItem[]`                                          | built-in templates             | Extra document templates                                                 |
| `mentionItems`           | `MentionItem[]`                                           | `undefined`                    | `@` mention items (omitted or `[]` shows localized empty state)          |
| `extraExtensions`        | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`                           | Extra extensions or stable `{ key, revision?, create }` descriptors      |
| `editorProps`            | `SafeHostEditorProps`                                     | —                              | Safe ProseMirror `EditorProps` subset (rebuild-free dynamic delegation)  |
| `locale`                 | `string`                                                  | `"zh-CN"`                      | Locale code (`zh-CN` \| `en-US`)                                         |
| `defaultOutlineExpanded` | `boolean`                                                 | `false`                        | Initial outline panel state when `outline` gate is enabled               |
| `markdownPaste`          | `boolean \| MarkdownPasteConfig`                          | `true`                         | Auto-detect Markdown clipboard paste & optional `mentionResolver`        |
| `aiConfig`               | `YanivEditorAiConfig`                                     | —                              | Host-managed AI config                                                   |

**Events**:

- `@update(json: JSONContent)` — Emits ProseMirror JSON on document updates
- `@update:content(value: JSONContent | string)` — Pairs with `v-model:content` in `contentFormat`
- `@update-html(html: string)` — Lazily serializes HTML only when listened to (or `contentFormat === "html"`)
- `@max-length-exceed(payload: MaxLengthExceedPayload)` — Fired when user input exceeds `maxLength`
- `@content-error(diagnostic: ContentSyncDiagnostic)` — Fired when controlled input fails format validation
- `@session-error(diagnostic: EditorSessionErrorDiagnostic)` — Fired on extension conflict, incompatible atomic nodes, or session error

## Inline Editor API (`YanivInlineEditor`)

| Prop                   | Type                                                      | Default                        | Notes                                                          |
| ---------------------- | --------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------- |
| `content`              | `string`                                                  | `undefined`                    | HTML string; use `v-model:content` (`""` clears document)      |
| `mode`                 | `"edit" \| "preview"`                                     | `"edit"`                       | Edit vs read-only                                              |
| `appearance`           | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`                    | Visual theme skin                                              |
| `shadcnColorFormat`    | `"css-color" \| "hsl-channels"`                           | `"css-color"`                  | Host Shadcn CSS variable format                                |
| `customAppearanceVars` | `Record<string, string>`                                  | —                              | Per-instance `--ye-*` tokens when `appearance="custom"`        |
| `colorMode`            | `"light" \| "dark" \| "auto"`                             | `"light"`                      | Color mode                                                     |
| `toolbar`              | `InlineToolbarConfig`                                     | undo/redo + text format + link | Toolbar & schema switches (supports `emoji`/`mention`/`image`) |
| `placeholder`          | `string`                                                  | —                              | Empty paragraph hint (rebuild-free updates)                    |
| `maxLength`            | `number`                                                  | —                              | Grapheme limit (zero silent trim; rebuild-free updates)        |
| `showCharacterCount`   | `boolean`                                                 | auto on when `maxLength` set   | Show bottom grapheme counter badge                             |
| `uploadImage`          | `(file: File) => Promise<string>`                         | `blob:` object URL fallback    | Unified image upload handler when `toolbar.image: true`        |
| `maxImageSizeBytes`    | `number`                                                  | `10485760` (10 MB)             | Per-image upload byte limit                                    |
| `mentionItems`         | `MentionItem[]`                                           | `undefined`                    | `@` mention items when `toolbar.mention: true`                 |
| `extraExtensions`      | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`                           | Extra extensions or `{ key, revision?, create }` descriptors   |
| `editorProps`          | `SafeHostEditorProps`                                     | —                              | Safe ProseMirror `EditorProps` subset (rebuild-free)           |
| `locale`               | `string`                                                  | `"zh-CN"`                      | Locale code                                                    |
| `zIndexBase`           | `number`                                                  | `1000`                         | Overlay z-index base                                           |

## Component Expose

Both `YanivEditor` and `YanivInlineEditor` expose the same methods via template `ref`:

```ts
interface YanivEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  getCharacterCount: () => number; // Visible Intl.Segmenter grapheme count matching maxLength
}
```

## Development

```bash
pnpm install
pnpm dev              # Demo site (incl. E-commerce & 120-comment Forum stress demos) → http://localhost:9527
pnpm docs:dev         # VitePress documentation
pnpm run verify       # Typecheck + coverage tests + ESLint + Stylelint + Prettier
pnpm run build:check  # Library build + bundle budgets + Node16/NodeNext/Bundler strict tsc probes
pnpm run test:e2e     # Playwright Chromium E2E test suite
```

## Security & Accessibility

- **Isomorphic Sanitization & Per-Sink URL Allowlists**: `@yanivjs/yaniv-editor/content` runs a 3-stage isolated HAST pipeline (stripping forged `.katex`/`.hljs` subtrees, blocking SVG/MathML mXSS and DOM clobbering). URLs strip ASCII control characters, reject `/\` pseudo-relative paths, and validate per element+attribute sink; inline CSS properties enforce strict single-value grammar and numeric bounds.
- **Server-Side Validation**: Always re-sanitize HTML/JSON on the server before persistence, re-authorize `@mention` target IDs, and never persist temporary `blob:` fallback URLs. See [`SECURITY.md`](./SECURITY.md).
- **Accessibility**: Built on `reka-ui` headless primitives with a 5-state focus/selection restoration machine, `aria-modal="true"` dialogs with localized close labels, 2D keyboard roving Emoji grid, and zero `eslint-plugin-vuejs-accessibility` warnings in CI.

## License

[MIT](./LICENSE). Retains copyright notices for upstream [benngaihk/Tiptap-UI-Kit](https://github.com/benngaihk/Tiptap-UI-Kit) (MIT) and icon geometry derived from Lucide (ISC) / Feather (MIT) in [`NOTICE`](./NOTICE).
