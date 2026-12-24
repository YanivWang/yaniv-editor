# 快速开始

## 安装

安装主包及 5 个核心必需 peer 依赖（`vue` `^3.5.0` 与 4 个 Tiptap 单实例核心包；内置叶子扩展与无头原语已随库 `dependencies` 自动管理，**无需安装 `ant-design-vue`**）：

```bash
pnpm add @yanivjs/yaniv-editor vue @tiptap/core @tiptap/vue-3 @tiptap/starter-kit @tiptap/pm
```

::: tip 从 v0.3.x 增量升级提示
若宿主项目从 `v0.3.x` 直接升级至 `v0.5.x`，建议在安装后执行一次 `pnpm dedupe`，将锁文件中的 `prosemirror-model` 收敛至单一版本，避免运行时触发多实例 `RangeError`。
:::

可选功能 peer 依赖（仅在使用对应特性时按需安装，不安装也不会影响宿主 Vite 构建）：

- **数学公式（KaTeX）**：`pnpm add katex`（并在宿主入口引入 `import "katex/dist/katex.min.css"`）
- **Word `.docx` 导入**：`pnpm add mammoth`
- **Word `.docx` 导出**：`pnpm add docx file-saver`

## Full Editor（完整编辑器）

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";
import type { JSONContent } from "@tiptap/core";

const doc = ref<JSONContent | undefined>();
</script>

<template>
  <YanivEditor
    v-model:content="doc"
    mode="edit"
    preset="basic"
    appearance="default"
    color-mode="light"
  />
</template>
```

页面需要表格、视频、公式、Office 粘贴、大纲、查找替换、格式刷时，使用 `preset="full"`（不含斜杠命令和拖拽手柄，块编辑请用 `preset="notion"`）。

`basic` 和 `full` 需显式开启 AI；`notion` 默认开启 AI，传入 `:ai-config` 即可调用模型网关：

```vue
<YanivEditor preset="full" :features="{ ai: true }" :ai-config="aiConfig" />
<YanivEditor preset="notion" :ai-config="aiConfig" />
```

## Inline Editor（行内与评论编辑器）

```vue
<script setup lang="ts">
import { ref } from "vue";
import { YanivInlineEditor } from "@yanivjs/yaniv-editor/inline";
import "@yanivjs/yaniv-editor/inline.css";

const html = ref("<p>Hello Yaniv</p>");
</script>

<template>
  <YanivInlineEditor
    v-model:content="html"
    mode="edit"
    :max-length="500"
    :toolbar="{
      undoRedo: true,
      textFormat: true,
      emoji: true,
      mention: true,
      image: true,
      link: true,
    }"
  />
</template>
```

## Static ContentView（零编辑器内核展示层）

前台文章详情页、SSR 页面或上百条评论流展示时，使用零编辑器内核的 `@yanivjs/yaniv-editor/content`：

```vue
<script setup lang="ts">
import { YanivContentView } from "@yanivjs/yaniv-editor/content";
import "@yanivjs/yaniv-editor/content.css";
</script>

<template>
  <YanivContentView :content="savedHtml" appearance="shadcn" color-mode="auto" />
</template>
```

详见 [零内核展示与便携导出](./static-content.md)。

::: warning 样式入口必须与组件入口配对
`style.css` 供 `YanivEditor`（Full），`inline.css` 供 `YanivInlineEditor`（Inline），`content.css` 供 `YanivContentView`（Static）。

三份样式表的根选择器作用域彼此严格正交隔离：若同一页面同时渲染行内评论框与静态评论列表（如 `inline.css` + `content.css`），按任意顺序同时引入对应的样式文件即可，不会互相污染排版样式。
:::

## AI 子包

```ts
import { ContinueWritingExtension, AiMenuButton } from "@yanivjs/yaniv-editor/ai";
```
