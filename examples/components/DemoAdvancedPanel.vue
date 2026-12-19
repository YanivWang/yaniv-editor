<template>
  <section class="demo-advanced">
    <h2 class="demo-advanced__title">高级接入（代码参考）</h2>
    <details class="demo-collapse">
      <summary class="demo-collapse__header">Full：buildExtensions</summary>
      <div class="demo-collapse__body">
        <pre class="demo-advanced__code">{{ SNIPPET_BUILD_EDITOR_EXTENSIONS }}</pre>
      </div>
    </details>
    <details class="demo-collapse">
      <summary class="demo-collapse__header">Inline：buildExtensions + resolveInlineGates</summary>
      <div class="demo-collapse__body">
        <pre class="demo-advanced__code">{{ SNIPPET_INLINE_EXTENSIONS }}</pre>
      </div>
    </details>
    <details class="demo-collapse">
      <summary class="demo-collapse__header">Inline：#toolbar 插槽拼装</summary>
      <div class="demo-collapse__body">
        <p class="demo-advanced__note">
          推荐接入方式：用 YanivInlineEditor 插槽自定义工具栏，扩展仍由 toolbar 配置驱动。
        </p>
        <pre class="demo-advanced__code">{{ SNIPPET_INLINE_COMPOSE }}</pre>
      </div>
    </details>
    <details class="demo-collapse">
      <summary class="demo-collapse__header">自定义外观：custom-appearance-vars</summary>
      <div class="demo-collapse__body">
        <p class="demo-advanced__note">
          完整编辑器页选择 appearance「Custom」时会通过 props 注入演示 CSS 变量。
        </p>
        <pre class="demo-advanced__code">{{ SNIPPET_CUSTOM_APPEARANCE }}</pre>
      </div>
    </details>
  </section>
</template>

<script setup lang="ts">
import {
  SNIPPET_BUILD_EDITOR_EXTENSIONS,
  SNIPPET_INLINE_COMPOSE,
  SNIPPET_INLINE_EXTENSIONS,
  SNIPPET_CUSTOM_APPEARANCE,
} from "../config/demoAdvanced";
</script>
