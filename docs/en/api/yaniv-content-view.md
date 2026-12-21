# YanivContentView & `/content` API

Isomorphic zero-editor-kernel static display component, HTML sanitizer, and portable HTML exporter (100% zero `@tiptap/*`, `prosemirror-*`, or `reka-ui` runtime/type/CSS dependencies).

## Import

```ts
import {
  YanivContentView,
  sanitizeYanivHtml,
  toPortableHtml,
  preloadContentEnhancers,
  renderYanivContentSync,
  renderYanivContentAsync,
  clearYanivContentCache,
  YANIV_SANITIZE_POLICY_VERSION,
} from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";
```

## `<YanivContentView>` Props

| Prop                   | Type                                                      | Default       | Description                                                                            |
| ---------------------- | --------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------- |
| `content`              | `string \| null`                                          | `""`          | HTML string to sanitize and render                                                     |
| `as`                   | `"article" \| "div" \| "section"`                         | `"article"`   | Semantic root HTML tag (always carries `.yaniv-prose`)                                 |
| `appearance`           | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`   | Visual appearance skin                                                                 |
| `colorMode`            | `"light" \| "dark" \| "auto"`                             | `"light"`     | Color mode (`"auto"` observes host `.dark` / `[data-color-mode]` scope, then OS media) |
| `shadcnColorFormat`    | `"css-color" \| "hsl-channels"`                           | `"css-color"` | Host CSS variable format when `appearance="shadcn"`                                    |
| `customAppearanceVars` | `Record<string, string>`                                  | —             | Per-instance `--ye-*` visual variables when `appearance="custom"`                      |
| `headingIdPrefix`      | `string \| false`                                         | `"ye-h-"`     | Safe heading anchor prefix (`false` or `""` disables heading `id` generation)          |
| `math`                 | `boolean`                                                 | `true`        | Enable optional KaTeX math rendering (falls back to safe source text if not installed) |
| `codeHighlight`        | `boolean`                                                 | `true`        | Enable `lowlight` syntax highlighting                                                  |
| `allowEmbedIframe`     | `boolean`                                                 | `false`       | Allow trusted HTTPS embed hosts to render restricted `sandbox` `<iframe>`              |
| `allowedIframeHosts`   | `string[]`                                                | `[]`          | Additional trusted HTTPS hostnames when `allowEmbedIframe: true`                       |
| `ssrEnhance`           | `boolean`                                                 | `false`       | Emit preloaded highlights/math synchronously on SSR & initial hydration frame          |

## Core Functions

### `sanitizeYanivHtml(html)`

Synchronously runs **Stage A (strict UGC allowlist sanitization)** in Node.js (without `DOMParser`) or browsers, returning a byte-idempotent clean HTML string (accepts a single `html: string` argument). To synchronously run Stage A + Stage B (static block enrichment and prefixed heading anchor IDs), call `renderYanivContentSync(html, options).html`.

```ts
const safeHtml = sanitizeYanivHtml(untrustedHtml);

// Synchronously run Stage A + Stage B static structure enrichment:
const { html: staticEnrichedHtml } = renderYanivContentSync(untrustedHtml, {
  headingIdPrefix: "doc-h-",
  allowEmbedIframe: false,
});
```

### `toPortableHtml(html, options?)`

Sanitizes and transforms HTML into self-contained inline-styled HTML for external platforms, returning `{ html, warnings }`:

```ts
interface ToPortableHtmlOptions {
  /** Target platform profile (defaults to "web-portable") */
  target?: "web-portable" | "wechat-mp";
  headingIdPrefix?: string | false;
}

interface ToPortableHtmlResult {
  html: string;
  warnings: PortableHtmlWarning[];
}
```

All 7 `PortableHtmlWarning.code` (`PortableHtmlWarningCode`) diagnostic values:

- `"toggle-flattened"` — `<details>` toggle blocks expanded into static grouped cards under `wechat-mp`;
- `"embed-downgraded-to-card"` — Embed blocks downgraded to static cards showing the link URL;
- `"video-downgraded-to-card"` — `<video>` elements downgraded to static link notice cards under `wechat-mp`;
- `"math-fallback-text"` — Math nodes rendered as readable monospace LaTeX source text in portable environments;
- `"checkbox-replaced-with-glyph"` — Task `<input type="checkbox">` replaced with `☑` / `☐` static glyphs under `wechat-mp`;
- `"column-layout-converted-to-flex"` — Multi-column CSS Grid converted to cross-platform Flex containers;
- `"external-link-href-stripped"` — External `href` stripped while preserving link text styling under `wechat-mp`.

### `preloadContentEnhancers(options?)`

Preloads `lowlight` (and optional `katex` if installed) at server startup or client entry so `renderYanivContentSync(..., { usePreloadedEnhancers: true })` and `<YanivContentView :ssr-enhance="true">` can output enhanced HTML synchronously.

### `renderYanivContentAsync(html, options?)` / `renderYanivContentSync(html, options?)`

Low-level isomorphic pipeline runners backed by a bounded cache keyed by content hash, `YANIV_SANITIZE_POLICY_VERSION`, and renderer options (clearable via `clearYanivContentCache()`).

## Security Policy Helpers

`/content` also exports zero-dependency URL and single-property CSS validators for reuse on Node backends:

- URL validators: `normalizeSafeUrlForSink`, `normalizeSafeUrl`, `normalizeSafeMediaUrl`, `normalizeSafeFrameUrl`, `stripUrlControlsAndTrim`
- CSS grammar validators: `sanitizeInlineStyleAttribute`, `normalizeSafeCssColor`, `normalizeSafeCssDimension`, `normalizeSafePixelDimension`, `normalizeSafeFontSize`, `normalizeSafeLineHeight`, `normalizeSafeFontFamily`, `normalizeSafeTextAlign`, `normalizeSafeMediaAlign`, `normalizeSafeColwidthAttribute`

## Related

- [Static View & Portable HTML Guide](../guide/static-content.md)
- [Security Policy (SECURITY.md)](https://github.com/YanivWang/yaniv-editor/blob/main/SECURITY.md)
