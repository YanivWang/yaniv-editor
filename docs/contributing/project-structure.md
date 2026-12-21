# 项目结构

主要源码目录：

- `src/core`：公共编辑器组件（`YanivEditor` / `YanivInlineEditor`）、`useEditorSession` 两阶段会话生命周期、`useControlledContent` 语义短路同步，以及物理拆分的双宿主壳层 `FullEditorShell` / `InlineEditorShell` 与共享无 UI 内核 `useEditorKernel`。
- `src/core/runtime`：纯函数 `resolveEditorProfile` / `resolveChromePolicy` / `computeSessionKey` 与按宿主解耦的 `useEditorRuntime` / `useInlineEditorRuntime`。
- `src/capabilities`：统一宿主能力注册表（`hosts` / `kind: "ui-only"`）、`buildExtensions`、`extraExtensionsGuard` 与只读事务守卫。
- `src/components/primitives`：基于标准 `reka-ui` 的无头 UI 原语底座（`useResolvedPortalTarget` 双模安全 Portal、`useEditorFocusRestore` 五态焦点恢复状态机、`YeDialog`、`YePopover`、`YeDropdownMenu`、`YeSelect`、`YeTooltip` 等）。
- `src/components/editor` & `src/components/tools`：编辑器按钮积木（含按需分包的 `emoji` / `image` / `mention`）与上下文工具栏。
- `src/content`：**100% 自包含零编辑器内核**同构静态展示子包（`<YanivContentView>`、HAST 三阶段清洗与增强、`toPortableHtml` 及自包含 `security/`），编译产出 `@yanivjs/yaniv-editor/content`。
- `src/extensions`：Tiptap 扩展实现（含 `MaxLengthGuard`、`YanivPlaceholder`、`MentionExtension`、`PasteImage` 等）。
- `src/appearance`：五种外观（`default` / `word` / `notion` / `shadcn` / `custom`）与明暗单源同步。
- `src/shared/icons`：65 枚单文件无状态函数式纯 SVG 图标（支持按需 Tree-shaking）。
- `src/styles`：三大显式 CSS 构建源（`index.css` → `dist/style.css`、`inline.css` → `dist/inline.css`、`prose-entry.css` → `dist/content.css`）。
- `src/utils`：按 Sink 分级 `safeUrl.ts`、单属性 CSS 文法 `styleValuePolicy.ts`、批量有序上传 `imageUploadWorkflow.ts`、字素计数 `graphemeCount.ts` 与 `zIndex.ts`。

运行时架构见 [架构设计](./architecture.md)。完整 normative 规范见仓库根目录 [`ARCHITECTURE.md`](https://github.com/YanivWang/yaniv-editor/blob/main/ARCHITECTURE.md)。

## CSS 分层 {#css-分层}

样式拆分为 Token 层、正文结构层、编辑交互/Chrome 层与外观主题层：

| 层级        | 位置                                                    | 职责                                                                          |
| ----------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Token       | `src/styles/variables.css` / `prose-entry.css`          | `--ye-*` 设计 token；颜色字面量在 `:root`，派生别名与 z-index 在实例根作用域  |
| 结构排版    | `src/styles/content.css`、`table.css`、`code-block.css` | 段落、标题、列表、Callout、Toggle、Embed、表格与代码高亮语义排版              |
| 编辑 Chrome | `src/styles/*.css`、`src/components/tools/**`           | 工具栏、下拉/浮层原语、拖拽手柄、表格列宽拖拽手柄、大纲、`overlay-portal.css` |
| 外观主题    | `src/appearance/styles/*.css`                           | `default`、`word`、`notion`、`shadcn` 主题 token 与排版微调                   |

三大样式入口职责与共存契约：

- `src/styles/index.css` → `dist/style.css`：服务 `YanivEditor`（根作用域 `.yaniv-editor.document-layout .ProseMirror`）；
- `src/styles/inline.css` → `dist/inline.css`：服务 `YanivInlineEditor`（根作用域 `.yaniv-inline-editor .ProseMirror`，含 `inline-appearances.css` 与 `shadcn.css`）；
- `src/styles/prose-entry.css` → `dist/content.css`：服务 `<YanivContentView>`（根作用域 `.yaniv-prose`，零编辑交互手柄残留）。

三条根选择器作用域彼此严格正交，且由 Playwright `e2e/css-coexistence.spec.ts` 实测验证三份 CSS 同页正/逆序加载时 `getComputedStyle` 零互相覆盖。
