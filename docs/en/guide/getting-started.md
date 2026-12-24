# Getting Started

## Install

Install the library along with its 5 required core peer dependencies (`vue` `^3.5.0` and the 4 singleton Tiptap core packages — built-in leaf extensions and headless primitives are managed in library `dependencies`, with **no `ant-design-vue` needed**):

```bash
pnpm add @yanivjs/yaniv-editor vue @tiptap/core @tiptap/vue-3 @tiptap/starter-kit @tiptap/pm
```

::: tip Upgrading from v0.3.x
When upgrading incrementally from `v0.3.x` to `v0.5.x`, run `pnpm dedupe` right after installation to consolidate `prosemirror-model` into a single instance and avoid runtime duplicate-version `RangeError`.
:::

On-demand optional peer dependencies (install only when your application uses them; omitting them will never break Vite builds):

- **Math formulas (KaTeX)**: `pnpm add katex` (and import `"katex/dist/katex.min.css"` in your host app)
- **Word `.docx` import**: `pnpm add mammoth`
- **Word `.docx` export**: `pnpm add docx file-saver`

## Full Editor

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";
import type { JSONContent } from "@tiptap/core";

const doc = ref<JSONContent | undefined>();
</script>

<template>
  <YanivEditor
    v-model:content="doc"
    mode="edit"
    preset="basic"
    appearance="default"
    color-mode="light"
  />
</template>
```

Use `preset="full"` when the page needs table, video, math, Office paste, outline, find/replace, and format painter (not slash command or drag handle — use `preset="notion"` for block editing).

Enable AI explicitly for `basic` and `full`; `notion` enables AI by default:

```vue
<YanivEditor preset="full" :features="{ ai: true }" :ai-config="aiConfig" />
<YanivEditor preset="notion" :ai-config="aiConfig" />
```

## Inline Editor

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";

const html = ref("<p>Hello Yaniv</p>");
</script>

<template>
  <YanivInlineEditor
    v-model:content="html"
    mode="edit"
    :max-length="500"
    :toolbar="{
      undoRedo: true,
      textFormat: true,
      emoji: true,
      mention: true,
      image: true,
      link: true,
    }"
  />
</template>
```

## Static ContentView (Zero Editor Kernel)

For read-only storefronts, SSR pages, or 100+ comment feeds, use `@yanivjs/yaniv-editor/content`:

```vue
<script setup lang="ts">
import { YanivContentView } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";
</script>

<template>
  <YanivContentView :content="savedHtml" appearance="shadcn" color-mode="auto" />
</template>
```

See [Static View & Portable HTML](./static-content.md) for details.

::: warning Pair the stylesheet with the component entry
`style.css` is for `YanivEditor` (Full); `inline.css` is for `YanivInlineEditor` (Inline); `content.css` is for `YanivContentView` (Static).

All three stylesheets use disjoint root scopes. When a page renders multiple shapes together (e.g. `inline.css` + `content.css` on a forum thread), import each matching stylesheet — they safely coexist in any load order.
:::

## AI Subpackage

```ts
import { ContinueWritingExtension, AiMenuButton } from "@yanivjs/yaniv-editor/ai";
```
