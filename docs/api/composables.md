# Composables 与高级运行时导出

公共 composables 和高级运行时辅助函数从根包 `@yanivjs/yaniv-editor` 导出。

## 编辑器上下文

```ts
import { provideYanivEditor, useYanivEditor } from "@yanivjs/yaniv-editor";
```

自定义工具组件需要访问当前编辑器实例时使用。

## 视觉上下文

```ts
import {
  loadAppearance,
  preloadAppearances,
  isLoadableAppearance,
  applyCustomAppearanceToElement,
  applyAppearanceToElement,
  getAppearanceClassName,
  resolveColorMode,
  useResolvedColorMode,
  watchSystemColorMode,
  useEditorAppearance,
  editorAppearanceInjectionKey,
  useInjectEditorAppearance,
  EDITOR_APPEARANCES,
} from "@yanivjs/yaniv-editor";
```

`EDITOR_APPEARANCES` 列出四种带内置样式表的外观（`default` / `notion` / `word` / `shadcn`），不含 `custom`。详见 [外观与颜色](../guide/appearance.md)。

## 气泡菜单与选区辅助

```ts
import {
  isBubbleMenuBlocked,
  findLinkHrefInSelection,
  shouldShowFloatingTextToolbar,
  shouldShowImageBubbleMenu,
  shouldShowLinkBubbleMenu,
  shouldShowTableBubbleMenu,
  shouldShowVideoBubbleMenu,
  scrollEditorSelectionIntoView,
} from "@yanivjs/yaniv-editor";
```

## 浮层挂载与反馈

```ts
import {
  useOverlayMountTarget,
  useOverlayBubbleMenu,
  useOverlayFeedback,
} from "@yanivjs/yaniv-editor";
```

- `useOverlayMountTarget` / `useOverlayBubbleMenu`：将自定义浮层或 Tiptap `BubbleMenu` 挂载到实例内 overlay portal。
- `useOverlayFeedback`：实例级 Toast / Notice 提示（严禁全局单例挂载到 `document.body`）。

详见 [Z-Index 与浮层](../guide/z-index.md)。

## 编辑器状态与字素计数

```ts
import {
  useEditorColorState,
  useFindReplaceHotkey,
  countGraphemes,
  areDocsSemanticallyEqual,
} from "@yanivjs/yaniv-editor";
```

- `countGraphemes(text)`：基于 `Intl.Segmenter` 的可见字素簇计数纯函数（与编辑器 `maxLength` 和 `getCharacterCount()` 同源，前后端可共享校验）。
- `areDocsSemanticallyEqual(docA, docB)`：对比两棵 ProseMirror 文档节点语义等价性（自动豁免 `UniqueID`/`TableOfContents` 派生锚点属性），驱动受控 `v-model:content` 零事务短路。
- `useFindReplaceHotkey({ enabled, onOpen, target? })`：在编辑器根节点监听实例隔离的 `Ctrl/Cmd+F`。

## 运行时与能力注册表

```ts
import {
  resolveEditorProfile,
  mergeFeatures,
  resolveChromePolicy,
  computeSessionKey,
  resolveInlineGates,
  resolveEnabledCapabilities,
  buildExtensions,
  CAPABILITIES,
  applyGatesToToolbarConfig,
  resolveShowInlineToolbar,
  ContentAdapter,
  adaptJsonToSchema,
  parseContentToDoc,
  prepareEditorContent,
  applyPhaseTransition,
  BYPASS_GUARD_META,
} from "@yanivjs/yaniv-editor";
```

## 无障碍与国际化

```ts
import {
  useRovingTabindex,
  createI18n,
  useI18n,
  t,
  loadLocale,
  normalizeLocaleCode,
  ensureLocalesLoaded,
  BUILTIN_LOCALE_CODES,
} from "@yanivjs/yaniv-editor";
```

## 子包导出

- **静态展示与便携导出**：`@yanivjs/yaniv-editor/content`（详见 [YanivContentView API](./yaniv-content-view.md)）
- **行内编辑器**：`@yanivjs/yaniv-editor/inline`（详见 [YanivInlineEditor API](./yaniv-inline-editor.md)）
- **AI 辅助**：`@yanivjs/yaniv-editor/ai`（详见 [AI 配置](./ai-config.md)）
