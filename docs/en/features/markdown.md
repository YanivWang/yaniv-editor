# Bidirectional Markdown Engine & Clipboard Routing

`@yanivjs/yaniv-editor/markdown` provides a **DOM-free, isomorphic (browser + Node 22 SSR)** bidirectional Markdown AST compiler together with multi-source clipboard priority routing (`MarkdownPaste`).

## Supported Syntax & Schema Matrix

| Syntax Domain                                                                       | Parse (MD → PM Doc/Slice) | Serialize (Doc/JSON → MD)       | Notes                                                            |
| ----------------------------------------------------------------------------------- | ------------------------- | ------------------------------- | ---------------------------------------------------------------- |
| Headings `#`–`######` / Setext                                                      | ✅ Lossless               | ✅ Lossless                     | Exact round-trip                                                 |
| Paragraphs, hard breaks, bold/italic/strike/inline code/safe links                  | ✅ Lossless               | ✅ Lossless                     | Adjacent equivalent text marks merged                            |
| Bullet / Ordered (`start`) / GFM Task Lists (nested)                                | ✅ Lossless               | ✅ Lossless                     | Mixed lists split with diagnostic warning                        |
| Blockquotes & GitHub Alert Callouts (`> [!NOTE\|TIP\|IMPORTANT\|WARNING\|CAUTION]`) | ✅ Lossless               | ✅ Mapped + diagnostics         | Non-default icon/color emits `LOSSY_CALLOUT_ATTRS`               |
| Adaptive fenced code blocks & aligned GFM tables                                    | ✅ Lossless               | ✅ Merged/styled table fallback | Preserves pipes inside `$...$` and `[...](...)`                  |
| Inline `$...$` & block `$$...$$` LaTeX math (currency-safe)                         | ✅ Lossless               | ✅ Lossless                     | Top-level `$$...$$` wraps into paragraph `math({ block: true })` |
| Image / Video / Embed / `@mention`                                                  | ✅ Safe allowlist         | ✅ Downgraded + diagnostics     | Never fabricates user IDs without `mentionResolver`              |

## Security Sandbox

- **`allowDangerousHtml: false`**: Raw HTML tags in Markdown are kept as literal plain text; serializer escapes `<` in prose/labels and percent-encodes `<`/`>` in destinations to block downstream Raw HTML XSS and link escape.
- **`profile: "ai-strict"`**: Strips all auto-loading media nodes (`image`, `video`, `embed`) for zero-exfiltration AI preview and acceptance.
- **DoS Bounds**: Nesting recursion clamped at depth `32`, table spans clamped at `128`, and clipboard confidence scoring runs in strict `O(N)` over a `32KB` sample window.

## Multi-Source Clipboard Routing (`MarkdownPaste`)

On `Ctrl/Cmd+V`, clipboard payloads are routed by deterministic priority:

1. **Internal ProseMirror slice** (`data-pm-slice`) → native paste;
2. **Media files / Office HTML** → yields to `OfficePaste` (`priority: 1000`) and `PasteImage` (`priority: 100`);
3. **Code context / `Cmd/Ctrl+Shift+V` plain-text paste** → stays literal plain text;
4. **Rendered semantic rich HTML** → preserves original rich HTML;
5. **Plain text or IDE/AI code-wrapper HTML** → converts automatically when conservative confidence score passes, committed in a single `closeHistory`-bounded Undo step.

### Explicit Commands & Shortcuts

- Shortcut: `Cmd/Ctrl + Alt + V` (explicitly paste clipboard as Markdown with localized feedback if empty or denied)
- Slash command & `+` block picker: **Paste as Markdown** (single-step Undo, never deletes `/md` if clipboard read fails)
- Component prop: `<YanivEditor :markdown-paste="false" />` or `<YanivEditor :markdown-paste="{ autoDetect: true, mentionResolver }" />` (updates without session rebuild)

## Related

- [Markdown Subpackage API](../api/markdown.md)
- [AI Assistance](./ai.md)
- [Office Paste](./office-paste.md)
