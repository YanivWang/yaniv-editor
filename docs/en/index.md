# Yaniv Editor Docs

Enterprise-grade headless Vue 3.5+ & Tiptap 3 rich-text editor and isomorphic zero-kernel static display library (current **v0.5.0**).

Built on headless `reka-ui` primitives and single-file tree-shakeable SVG icons with **zero `ant-design-vue` dependency**, native `appearance="shadcn"` theme integration, and Node 22 / Nuxt isomorphic SSR content rendering (see [Getting Started](./guide/getting-started.md)).

## Quick Links

| I want to…                           | Start here                                                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Get started in 5 minutes             | [Getting Started](./guide/getting-started.md)                                                                  |
| Zero-kernel SSR view & portable HTML | [Static View & Portable HTML](./guide/static-content.md) + [YanivContentView API](./api/yaniv-content-view.md) |
| Pick preset / enable features        | [Feature Matrix](./features/feature-matrix.md)                                                                 |
| Look up props                        | [YanivEditor API](./api/yaniv-editor.md) · [YanivInlineEditor API](./api/yaniv-inline-editor.md)               |
| Use Shadcn / custom themes           | [Appearance & Color](./guide/appearance.md)                                                                    |
| Notion-style block editing           | [Block Editing](./features/block-editing.md)                                                                   |
| Bidirectional Markdown               | [Markdown Engine](./features/markdown.md) + [Markdown API](./api/markdown.md)                                  |
| Integrate AI                         | [AI Assistance](./features/ai.md) + [AI Config](./api/ai-config.md)                                            |
| Overlays / z-index                   | [Z-Index & Overlays](./guide/z-index.md)                                                                       |
| Understand code structure            | [Architecture](./contributing/architecture.md)                                                                 |
| Try locally                          | Run `pnpm dev` → [localhost:9527](http://localhost:9527)                                                       |
| Live demo                            | [yanivwang.github.io/yaniv-editor/examples/](https://yanivwang.github.io/yaniv-editor/examples/)               |

## Component Shapes

| Shape              | Import                           | Stylesheet                          | Use case                                                 |
| ------------------ | -------------------------------- | ----------------------------------- | -------------------------------------------------------- |
| Full Editor        | `@yanivjs/yaniv-editor`          | `@yanivjs/yaniv-editor/style.css`   | Documents, CMS, knowledge base, authoring                |
| Inline Editor      | `@yanivjs/yaniv-editor/inline`   | `@yanivjs/yaniv-editor/inline.css`  | Comments, forum replies, compact forms                   |
| Static ContentView | `@yanivjs/yaniv-editor/content`  | `@yanivjs/yaniv-editor/content.css` | Zero-kernel SSR/client article & comment feeds           |
| Markdown Engine    | `@yanivjs/yaniv-editor/markdown` | No CSS required                     | Zero-DOM isomorphic bidirectional MDAST & smart paste    |
| AI                 | `@yanivjs/yaniv-editor/ai`       | Included in `style.css`             | Optional AI writing extensions (instance-scoped session) |

## Full Editor Four-Axis API

```vue
<YanivEditor
  v-model:content="doc"
  mode="edit"
  preset="basic"
  appearance="shadcn"
  color-mode="auto"
  :features="{ table: true }"
/>
```

- `mode` — `edit | preview`
- `preset` — `basic | full | notion`
- `appearance` — `default | word | notion | shadcn | custom`
- `colorMode` — `light | dark | auto`
- `features` — capability overrides

## Documentation Structure

- **Guide** — integration, zero-kernel static view & portable HTML, appearance, preview, i18n, integration props, z-index & overlays
- **Features** — per-capability docs and preset matrix
- **API** — `YanivEditor`, `YanivInlineEditor`, `YanivContentView`, `FeatureConfig`, composables
- **Contributing** — project structure and architecture

Full architecture spec: repository root [`ARCHITECTURE.md`](https://github.com/YanivWang/yaniv-editor/blob/main/ARCHITECTURE.md).
