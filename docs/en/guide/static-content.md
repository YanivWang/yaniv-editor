# Static View & Portable HTML

For read-only surfaces such as e-commerce product storefronts, public knowledge-base articles, or developer forum threads with 100+ rich-text comments, mounting a full ProseMirror/Tiptap instance (`mode="preview"`) per item adds unnecessary editor kernel weight and runtime state.

`v0.4.0` introduces `@yanivjs/yaniv-editor/content` and `@yanivjs/yaniv-editor/content.css`: a **100% zero-editor-kernel, isomorphic SSR/client** static display component `<YanivContentView>` and cross-platform exporter `toPortableHtml`.

## Choosing Between `<YanivContentView>` and `mode="preview"`

| Dimension              | `<YanivContentView>` (`/content`)                               | `<YanivEditor mode="preview">`                    |
| ---------------------- | --------------------------------------------------------------- | ------------------------------------------------- |
| Editor kernel bundle   | **0 bytes** (zero `@tiptap/*`, `prosemirror-*`, or `reka-ui`)   | Loads Tiptap / ProseMirror runtime                |
| Node 22 / Nuxt SSR     | **Native isomorphic SSR** (pure-data HAST, no `DOMParser`)      | Client-mounted editor initialization              |
| 100+ items on one page | Lightweight static DOM (verified with 120+ mixed comments)      | Not intended for dozens of simultaneous instances |
| Best fit               | Storefronts, blog posts, forum topics & comment feeds, SSR apps | In-place toggling between `edit` and `preview`    |

::: info Single-package manifest vs zero-kernel bundle boundary
`@yanivjs/yaniv-editor/content` ships as a subpath of `@yanivjs/yaniv-editor`. While package managers still resolve the 5 top-level core peers (`vue` + 4 core `@tiptap/*` packages) when installing the main package, the **runtime module graph, `.d.ts`/`.d.cts` type closure, and CSS output of `/content` and `/content.css` contain zero references to `@tiptap/*`, `prosemirror-*`, or `reka-ui`** (enforced in CI by `contentEntryZeroEditorKernel.test.ts` and isolated `tsc` probes). Display-only routes bundled with Vite/Webpack/Nuxt therefore ship **0 bytes of editor kernel**.
:::

## Authoring & Storage Contract

If your CMS or knowledge base stores **ProseMirror JSON** as the authoritative editing source, persist a companion display HTML string (`editor.getHTML()`) at save time (or render it on your write-side backend) so read-only frontend routes can feed HTML directly into `<YanivContentView>` without pulling in the editor schema:

```ts
const payload = {
  contentJson: editorRef.value.getJSON(), // Authoritative source for future editing
  contentHtml: editorRef.value.getHTML(), // Zero-kernel display HTML for <YanivContentView>
};
```

## Quick Start with `<YanivContentView>`

```vue
<script setup lang="ts">
import { YanivContentView } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";

// If formulas are used and optional peer `katex` is installed, import KaTeX styles in your host app:
// import "katex/dist/katex.min.css";

defineProps<{ html: string }>();
</script>

<template>
  <YanivContentView
    :content="html"
    appearance="shadcn"
    color-mode="auto"
    heading-id-prefix="post-h-"
  />
</template>
```

### Three-Stage Isolated HAST Pipeline

`<YanivContentView>` never pipes raw untrusted strings into `v-html`. Every input runs through a pure-data HTML5 AST (HAST) pipeline:

1. **Stage A (Strict UGC Sanitization)**: Strips `<script>`, `<style>`, `on*` handlers, `<svg>`/`<math>` namespaces (preventing namespace-switching mXSS), and arbitrary user `id`/`name` attributes (preventing DOM clobbering); validates URLs per element+attribute sink (rejecting `blob:` and `data:image/svg+xml` on static display surfaces and enforcing `rel="noopener noreferrer nofollow"` on links); validates single-property CSS grammar and numeric bounds; and **strips any user-forged `.katex*` or `.hljs*` subtrees**.
2. **Stage B (Static Structure Enrichment)**:
   - **Callout**: Wraps multi-paragraph bodies inside `.callout-block__body` alongside a dedicated icon node;
   - **Toggle**: Transforms into native semantic `<details class="toggle-block"><summary>` so keyboard (`Enter`/`Space`) and mouse toggling work with zero client JavaScript;
   - **Embed**: Renders safe bookmark cards by default (only rendering restricted `sandbox` `<iframe>` elements when `:allow-embed-iframe="true"` matches trusted HTTPS hosts);
   - **Tables / Task Lists / Media / Mentions / Columns / Headings**: Wraps tables in `.tableWrapper`, renders `disabled` read-only checkboxes, preserves media dimensions & alignment, and generates prefixed heading anchor IDs.
3. **Stage C (Isolated Trusted Enhancement)**: Consumes only clean text and `data-latex` from Stage A/B to generate `lowlight` syntax highlighting and optional `katex` math rendering (`trust: false`, per-call isolated `macros`, expansion/length limits, and safe source-text fallback when `katex` is absent). Results are cached in a bounded LRU cache with `generation` cancellation on unmount or rapid content changes.

### SSR & Zero-Warning Client Hydration

- **Zero-config default (`ssrEnhance: false`)**: Server `renderToString` and the initial client hydration frame both render byte-for-byte identical Stage A+B HTML (guaranteeing zero Vue hydration mismatch warnings), then asynchronously upgrade code highlighting and KaTeX formulas right after `onMounted`.
- **Preloaded synchronous SSR enhancement (`ssrEnhance: true`)**: Call `await preloadContentEnhancers()` in both your server and client entry points and pass `:ssr-enhance="true"` to emit fully highlighted/typeset HTML on the very first SSR frame.

### Coexistence of All Three Stylesheets

When an authoring or comment page loads multiple Yaniv stylesheets together (`style.css`, `inline.css`, `content.css`), their root scopes remain strictly disjoint regardless of CSS import order:

- Full Editor: `.yaniv-editor.document-layout .ProseMirror` (`style.css`)
- Inline Editor: `.yaniv-inline-editor .ProseMirror` (`inline.css`)
- Static Content: `.yaniv-prose` (`content.css`)

## Cross-Platform Portable HTML (`toPortableHtml`)

For external channels that cannot load `content.css` (HTML emails, RSS readers, third-party WebViews, or WeChat Official Account / Mini-Program `rich-text`), `toPortableHtml` inlines safe layout styles on the HAST and reports explicit degradation `warnings`:

```ts
import { toPortableHtml } from "@yanivjs/yaniv-editor/content";

// 1. General portable Web HTML (preserves semantic tags with safe merged inline styles)
const webResult = toPortableHtml(rawHtml, { target: "web-portable" });

// 2. WeChat Official Account / Mini-Program profile (flattens <details>, bookmark cards, and checkboxes into basic supported tags)
const mpResult = toPortableHtml(rawHtml, { target: "wechat-mp" });
console.log(mpResult.html, mpResult.warnings);
```

::: warning One-way publishing artifact
`toPortableHtml` output is a **one-way presentation artifact** tailored for external platforms. Never write portable HTML back over your canonical ProseMirror JSON or editor HTML in the database.
:::

## Related

- [`YanivContentView` & `/content` API Reference](../api/yaniv-content-view.md)
- [Appearance & Color (incl. `appearance="shadcn"`)](./appearance.md)
- [Preview Mode](./preview-mode.md)
