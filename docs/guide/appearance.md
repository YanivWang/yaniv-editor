# 外观与颜色

`YanivEditor`、`YanivInlineEditor` 与 `<YanivContentView>` 均支持统一的视觉主题与明暗模式配置：

- `appearance`：`default | word | notion | shadcn | custom`
- `colorMode`：`light | dark | auto`
- `shadcnColorFormat`：`css-color | hsl-channels`（仅 `appearance="shadcn"` 时生效，默认 `"css-color"`）

```vue
<YanivEditor appearance="notion" color-mode="auto" />
<YanivInlineEditor v-model:content="html" appearance="shadcn" color-mode="auto" />
<YanivContentView :content="html" appearance="shadcn" color-mode="auto" />
```

`appearance="notion"` 仅影响视觉皮肤；`preset="notion"` 控制块编辑功能方案，两者可独立组合：

```vue
<YanivEditor preset="basic" appearance="notion" />
<YanivEditor preset="notion" appearance="shadcn" />
```

## Shadcn 设计系统融合（`appearance="shadcn"`）

`appearance="shadcn"` 会自动消费宿主页面（或祖先作用域）上的 Shadcn UI 变量（`--background`、`--foreground`、`--card`、`--popover`、`--primary`、`--muted`、`--accent`、`--border`、`--ring` 等），并在宿主未定义这些变量时提供完备的内置亮/暗回退调色板：

1. **Tailwind v4 / 现代 Shadcn（默认 `shadcnColorFormat="css-color"`）**：宿主变量本身就是合法 CSS 颜色值（如 `oklch(...)`、`hsl(...)`、`#hex`）。
2. **Tailwind v3 / 旧版 Shadcn 裸通道（`shadcnColorFormat="hsl-channels"`）**：宿主变量为不含 `hsl()` 包装的裸通道值（如 `--background: 0 0% 100%`），库会自动在实例作用域内包装为 `hsl(var(--background))` 并计算选中态与边框对比度。

```vue
<!-- Tailwind v4 / CSS Color 格式（默认） -->
<YanivEditor appearance="shadcn" color-mode="auto" />

<!-- Tailwind v3 裸 HSL 通道格式 -->
<YanivEditor appearance="shadcn" shadcn-color-format="hsl-channels" color-mode="auto" />
```

## 明暗单源同步（`colorMode="auto"`）

当设置 `colorMode="auto"` 时，`useResolvedColorMode` 按以下优先级单源推导并同步驱动编辑器根节点与浮层 Portal：

1. 优先通过 `MutationObserver` 追踪最近祖先（直至 `<html>` / `<body>`）上的 `.dark` / `.light` 类名或 `data-color-mode` / `data-theme` 属性；
2. 若宿主未声明显式主题作用域，则回退监听系统 `window.matchMedia("(prefers-color-scheme: dark)")`。

当显式传入 `colorMode="light"` 或 `colorMode="dark"` 时，严格以显式 prop 为权威。

## 自定义外观（`appearance="custom"`）

使用 `appearance="custom"` 并在组件实例上传入 `customAppearanceVars`（动态删减旧 key 时会自动清理旧内联变量，不残留）：

```vue
<YanivEditor
  appearance="custom"
  :custom-appearance-vars="{
    '--ye-primary': '#6366f1',
    '--ye-bg': '#f8fafc',
  }"
/>
```

`customAppearanceVars` 仅用于视觉 token（颜色、间距等）。**浮层 z-index 请使用 `zIndexBase` prop**，不要通过 `customAppearanceVars` 覆盖 `--ye-z-base`。详见 [Z-Index 与浮层](./z-index.md)。

## 工具函数

```ts
import {
  loadAppearance,
  preloadAppearances,
  applyCustomAppearanceToElement,
  resolveColorMode,
  useResolvedColorMode,
  watchSystemColorMode,
  EDITOR_APPEARANCES,
} from "@yanivjs/yaniv-editor";
```

内置外观 CSS 分别随 `style.css`、`inline.css` 与 `content.css` 静态打入（`EDITOR_APPEARANCES` 包含 `default`、`notion`、`word`、`shadcn`）。

## CSS 架构

正文语义排版与编辑器交互手柄（如表格列宽拖拽手柄）已解耦分层，使 Full（`.yaniv-editor.document-layout .ProseMirror`）、Inline（`.yaniv-inline-editor .ProseMirror`）与 Static（`.yaniv-prose`）同页共存互不干扰。详见 [项目结构 — CSS 分层](../contributing/project-structure.md#css-分层)。
