# Feature Matrix

Editor capabilities and entry points summarized by preset. `features` can override preset defaults.

## FeatureConfig Keys

| Key             | basic | full | notion | Entry (full header)        | Entry (notion)               |
| --------------- | :---: | :--: | :----: | -------------------------- | ---------------------------- |
| `image`         |  ✅   |  ✅  |   ✅   | Header image               | `/` or the + block menu      |
| `video`         |  ❌   |  ✅  |   ✅   | Header video               | `/` or the + block menu      |
| `table`         |  ❌   |  ✅  |   ✅   | Header table               | `/` or the + block menu      |
| `math`          |  ❌   |  ✅  |   ✅   | Header formula             | `/`                          |
| `ai`            |  ❌   | ❌\* |   ✅   | Header AI + floating menu† | Floating menu AI             |
| `formatPainter` |  ❌   |  ✅  |   ❌   | Header format painter      | —                            |
| `outline`       |  ❌   |  ✅  |   ✅   | Header outline / rail grip | Outline rail grip‡           |
| `searchReplace` |  ❌   |  ✅  |   ✅   | Header / Ctrl+F            | Ctrl/Cmd+F‡                  |
| `officePaste`   |  ❌   |  ✅  |   ✅   | Paste as-is                | Paste as-is                  |
| `slashCommand`  |  ❌   |  ❌  |   ✅   | —                          | Type `/` at start of a block |
| `dragHandle`    |  ❌   |  ❌  |   ✅   | —                          | Six-dot handle on block left |

\* full requires `:features="{ ai: true }"` and `:ai-config`  
† full disables the AI gate by default; when enabled, the header shows `AiMenuButton` in the assistant row, and the floating menu also exposes AI. Note the floating menu only carries heading / formatting / colors / link / lists (plus AI) — it does **not** insert images, video or tables; under notion those go through `/` or the + block menu next to the drag handle  
‡ notion hides the header, so the two header _buttons_ are gone — but the features themselves still work. The outline rail is rendered by `showOutlineRail` (edit phase + `outline` gate) and shows an expand grip while collapsed; the find/replace dialog and its Ctrl/Cmd+F shortcut are mounted on `EditorEditChrome` and depend only on the `searchReplace` gate. See [Outline](./outline.md) and [Find and Replace](./find-replace.md).

## Non–FeatureConfig Capabilities (Preset Toolbar)

| Feature            | basic | full | notion | Control                                    |
| ------------------ | :---: | :--: | :----: | ------------------------------------------ |
| Word import/export |  ❌   |  ✅  |   ❌   | full preset header                         |
| Document templates |  ❌   |  ✅  |   ❌   | full preset header                         |
| Image gallery      |  ❌   |  ✅  |   ❌   | full preset header (requires `image` gate) |
| Fixed header       |  ✅   |  ✅  |   ❌   | preset layout                              |
| Fixed footer       |  ✅   |  ✅  |   ❌   | preset layout                              |
| Floating text menu |  ❌   |  ✅  |   ✅   | preset layout                              |
| Link bubble        |  ✅   |  ✅  |   ✅   | preset layout                              |

## Core Editing (Always Registered)

The following capabilities are **always available** across Full Editor presets (not controlled by `features`):

Links, headings H1–H6, lists (ordered/unordered/task), blockquote, code blocks, text color and highlight, alignment, superscript/subscript (full header), line height, character count, and more. See [Core Editing](./core-editing.md).

## Layout Chrome

| Layout item             | basic | full | notion |
| ----------------------- | :---: | :--: | :----: |
| Header                  |  ✅   |  ✅  |   ❌   |
| Footer                  |  ✅   |  ✅  |   ❌   |
| Floating menu           |  ❌   |  ✅  |   ✅   |
| Keyboard shortcut hints |  ❌   |  ✅  |   ❌   |

## Local Demo

After running `pnpm dev`, visit [http://localhost:9527](http://localhost:9527):

- `/full-editor` — preset / appearance / features switching
- `/inline-editor` — Inline toolbar toggles & comment extensions
- `/inline-compose` — custom toolbar slot
- `/multi-instance` — multi-instance locale / appearance isolation
- `/ecommerce-detail` — split-pane e-commerce authoring + zero-kernel `<YanivContentView>` & `toPortableHtml` diagnostics
- `/forum-comments` — developer forum main post + 120 mixed rich-text static comments stress test + single inline composer

## Presets decide bundle size, not just runtime registration

Capabilities disabled by `preset` / `features` **never enter your static startup closure**. Everything
turned off is loaded through dynamic `import()` in the capability registry, and matching toolbar controls
(including `ImageUpload`, `TableButton`, `VideoUpload`, `WordButton`, etc.) are split into on-demand chunks.

All numbers below measure the **complete static startup closure** (the ESM entry plus every top-level static
`import` chunk it reaches, excluding external peer dependencies):

| Public entry / asset                                 | Sum of per-file gzip | Combined Brotli | CI blocking budget (gzip) | Notes                                                                                          |
| ---------------------------------------------------- | -------------------- | --------------- | ------------------------- | ---------------------------------------------------------------------------------------------- |
| `@yanivjs/yaniv-editor` (`index.esm.js`)             | ~72.2 KB (10 files)  | ~56.0 KB        | ≤ 76 KB                   | Full editor static startup closure (shared kernel chunk ~33.6 KB ≤ 35 KB)                      |
| `@yanivjs/yaniv-editor/inline` (`inline.esm.js`)     | ~57.5 KB (6 files)   | ~45.8 KB        | ≤ 62 KB                   | Lightweight comment/form entry closure (entry shell ~4.7 KB ≤ 5.5 KB)                          |
| `@yanivjs/yaniv-editor/content` (`content.esm.js`)   | ~93.7 KB (4 files)   | ~73.4 KB        | ≤ 98 KB                   | Zero-editor-kernel isomorphic viewer (includes `parse5` + `hast-util-sanitize` anti-mXSS core) |
| `@yanivjs/yaniv-editor/ai` (`ai.esm.js`)             | ~65.6 KB (11 files)  | ~50.4 KB        | ≤ 70 KB                   | Standalone AI subpath static closure                                                           |
| `@yanivjs/yaniv-editor/markdown` (`markdown.esm.js`) | ~26.0 KB (7 files)   | ~20.9 KB        | ≤ 27.5 KB                 | Zero-dependency Markdown AST parser & serializer                                               |
| `style.css`                                          | ~18.9 KB             | ~15.7 KB        | ≤ 19 KB                   | Full editor stylesheet                                                                         |
| `inline.css`                                         | ~9.9 KB              | ~8.5 KB         | ≤ 10.5 KB                 | Lightweight inline stylesheet (CI-enforced zero Full-only selector leakage)                    |
| `content.css`                                        | ~5.3 KB              | ~4.6 KB         | ≤ 8.5 KB                  | Static prose display stylesheet                                                                |

image / table / video / math / outline / find-replace / format painter / Office paste / AI / Notion
blocks / drag handle / slash command each land in their own chunk, fetched only when the gate
is on. CI assertions enforce both full-closure budgets and stylesheet isolation.
