# FAQ

## Full, Inline, or Static ContentView?

- **Documents / CMS / long-form authoring** → `YanivEditor` (`@yanivjs/yaniv-editor`)
- **Comments / forum replies / compact form inputs** → `YanivInlineEditor` (`@yanivjs/yaniv-editor/inline`)
- **Read-only storefronts / SSR pages / 100+ comment feeds** → `YanivContentView` (`@yanivjs/yaniv-editor/content`, **0 bytes of editor kernel**)

## Do I need to install or globally register Ant Design Vue?

**No.** Starting in `v0.4.0`, Yaniv Editor has **100% removed `ant-design-vue` and `@ant-design/icons-vue`**, building all UI primitives on headless `reka-ui` and tree-shakeable single-file SVG icons. It works seamlessly inside Shadcn Vue, Element Plus, Naive UI, Ant Design Vue, or plain Tailwind CSS apps with zero selector conflicts.

## How do I inherit my host app's Shadcn / Tailwind theme?

Pass `appearance="shadcn" color-mode="auto"` (defaults to `shadcnColorFormat="css-color"` for Tailwind v4; pass `shadcn-color-format="hsl-channels"` for Tailwind v3 bare HSL channels). See [Appearance & Color](./guide/appearance.md).

## How do I enable all Full Editor capabilities?

```vue
<YanivEditor preset="full" />
```

Enable AI explicitly when needed:

```vue
<YanivEditor preset="full" :features="{ ai: true }" :ai-config="aiConfig" />
```

## How do I get a Notion-like setup?

- **Block editing behavior** → `preset="notion"`
- **Visual skin** → `appearance="notion"`

```vue
<YanivEditor preset="notion" appearance="notion" :ai-config="aiConfig" />
```

## How should I render read-only content?

- Toggle in place between editing and previewing on the same mounted editor: `<YanivEditor mode="preview" :initial-content="html" />` ([Preview Mode](./guide/preview-mode.md)).
- Pure read-only pages, SSR, or 100+ comment feeds: `<YanivContentView :content="html" />` ([Static View & Portable HTML](./guide/static-content.md)).

## Why doesn't `basic` include table/video by default?

Since v0.1.0, `basic` enables **image** only. Opt in to extra capabilities via `:features`:

```vue
<YanivEditor preset="basic" :features="{ table: true, video: true }" />
```

## Upload to my own OSS? Does clipboard image paste also call `uploadImage`?

Yes. Pass `uploadImage` / `uploadVideo`. Since `v0.4.0`, file-picker selection, drag-and-drop, slash commands, and **clipboard image paste** all route through the same `uploadImage` workflow (never inserting raw Base64 DataURLs). See [Integration Props](./guide/integration-props.md).

## Multi-language?

`:locale="'zh-CN'"` or `'en-US'`. See [Internationalization](./guide/i18n.md).

## Host Modal covers editor overlays / how to configure z-index?

Default `zIndexBase` is `1000`; overlays mount inside the editor overlay portal. For host global modals to cover all editor overlays, use z-index above `zIndexBase + 100` (default **1100**), or lower `zIndexBase`. See [Z-Index & Overlays](./guide/z-index.md).

## Where are the full feature matrix and architecture docs?

- [Feature Matrix](./features/feature-matrix.md)
- [Architecture](./contributing/architecture.md) and root `ARCHITECTURE.md`
