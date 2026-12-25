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

Capabilities disabled by `preset` / `features` **never enter your bundle**. Everything the
`basic` preset turns off is loaded through a dynamic `import()` in the capability registry, and
the matching toolbar components are `defineAsyncComponent`.

| Entry                      | gzipped                               |
| -------------------------- | ------------------------------------- |
| shared kernel chunk        | ~33.0 KB (CI budget ≤ 35 KB)          |
| Full shell + shared kernel | ~45.2 KB (combined CI budget ≤ 46 KB) |
| `inline.esm.js`            | ~4.9 KB (CI budget ≤ 5.5 KB)          |
| `content.esm.js`           | ~19.8 KB (zero-editor-kernel bundle)  |
| `style.css`                | ~18.8 KB (CI budget ≤ 19 KB)          |
| `inline.css`               | ~9.9 KB (CI budget ≤ 10.5 KB)         |
| `content.css`              | ~5.3 KB (CI budget ≤ 8.5 KB)          |

table / video / math / outline / find-replace / format painter / Office paste / AI / Notion
blocks / drag handle / slash command each land in their own chunk, fetched only when the gate
is on. A CI assertion keeps them out of the main chunk.
