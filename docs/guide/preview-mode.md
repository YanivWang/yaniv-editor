# 预览模式

`mode="preview"` 是编辑器实例自身的只读展示态，不是另一套分支架构：

```vue
<YanivEditor mode="preview" preset="basic" :initial-content="html" />
<YanivInlineEditor :content="html" mode="preview" />
```

::: tip 纯阅读页面请优先选用零内核 `<YanivContentView>`

- 若页面需要在**「编辑 ↔ 预览」之间原地无损切换**（共享同一个已挂载的 ProseMirror Session），使用 `:mode="isPreview ? 'preview' : 'edit'"`。
- 若页面是**纯阅读场景**（前台商品详情、博客文章、SSR 页面或同页上百条富文本评论列表），请改用 `@yanivjs/yaniv-editor/content` 的 `<YanivContentView>`（0 编辑器内核字节、原生支持 Node SSR 与 `<details>` 零 JS 折叠）。详见 [零内核展示与便携导出](./static-content.md)。
  :::

## 行为

| 项                | preview 行为                                          |
| ----------------- | ----------------------------------------------------- |
| 内容编辑          | ❌ `editable=false`（常驻只读事务守卫拦截非授权写入） |
| 顶栏 / 底栏       | ❌ 隐藏                                               |
| 浮动菜单 / 块菜单 | ❌ 隐藏                                               |
| 上下文编辑条      | ❌ 隐藏                                               |
| 链接              | ✅ 可点击                                             |
| 视频              | ✅ 可播放                                             |
| 滚动 / 选中       | ✅ 正常                                               |

## 实现要点

- `chromePolicy.showEditChrome=false`；编辑 chrome（顶栏、底栏、上下文条、块菜单、字数角标）整体 `v-if` 卸载；
- 扩展注册集合**不因** phase 变化；常驻只读事务守卫（含 `extraExtensions` 递归子扩展守卫）在 `editable=false` 时拦截一切未携带 `BYPASS_GUARD_META` 的文档变更事务，受控 `v-model:content` 更新依然通过 `ContentAdapter` 正常同步；
- `applyPhaseTransition` 顺序为「edit → preview：先 emit 再 `setEditable(false)`；preview → edit：先 `setEditable(true)` 再 emit」，保证订阅方清理在 `editable=true` 时刻执行。

## CSS 选择器

根节点声明式绑定 `data-phase="preview"`：

```css
.yaniv-editor[data-phase="preview"] .my-overlay {
  display: none;
}
```

## 相关

- [零内核展示与便携导出](./static-content.md)
- [上下文 UI](../features/contextual-ui.md)
- [架构设计 — Phase 切换](../contributing/architecture.md#phase-切换)
