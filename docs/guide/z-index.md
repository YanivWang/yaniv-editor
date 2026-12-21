# Z-Index 与浮层挂载

编辑器所有**视觉浮层**（bubble menu、BlockPicker、mention 建议、AI popover、`reka-ui` 无头原语驱动的 `YeDialog` / `YeAlertDialog` / `YePopover` / `YeDropdownMenu` / `YeSelect` / `YeTooltip`、自建 Toast / Notice 等）统一通过 `useResolvedPortalTarget` 挂载在 `EditorShell` 根节点内的 **overlay portal**（`.yaniv-editor__overlay-portal`），**严禁**挂载到 `document.body`。

- **首帧防逃逸门控**：`useResolvedPortalTarget` 严格校验 `el.isConnected === true`，配合所有 `*Portal` 标签上的正向 `v-if="portalTarget..."` 门控，100% 阻断首帧 `null` 时 `Teleport` 默认回退到 `document.body` 的风险（由静态护栏 `portalOwnership.test.ts` 强制锁死）。
- **独立挂载兼容**：当原语或积木在 `EditorShell` 外部独立使用时（如外部控制面板或独立 `createApp` 挂载的 AI 建议浮层），支持通过显式 `portalTarget` prop 传入局部已连接容器。

例外（瞬态原生浏览器 API，非 UI 浮层）：

- HTML5 拖拽预览节点（`setDragImage`，下一帧或 `dragend` 立即销毁）
- 隐藏的 `<input type="file">`

## 宿主配置

`YanivEditor` 与 `YanivInlineEditor` 均支持 `zIndexBase` prop（默认 `1000`）。Shell 将其声明式写入编辑器根节点的 `--ye-z-base`（修改不触发 Session 重建）：

```vue
<YanivEditor :z-index-base="1500" />
<YanivInlineEditor v-model:content="html" :z-index-base="1500" />
```

### 何时需要调整与祖先层叠上下文注意

| 场景                                              | 建议                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| 编辑器为主内容，用户正常编辑                      | 保持默认 `1000`                                                  |
| 宿主有 fixed header / sidebar（z-index ~100–500） | 默认即可                                                         |
| 宿主全局 Modal / Drawer 需盖住编辑器所有浮层      | 宿主弹层 z-index > **1100**（见下表），或降低编辑器 `zIndexBase` |
| 编辑器嵌在宿主 Modal 内                           | 提高 `zIndexBase`，或确保宿主 Modal 层级高于外部遮罩             |

::: tip 宿主祖先容器 `overflow` 与 `transform` 边界
由于浮层挂载在编辑器根内的 `.yaniv-editor__overlay-portal`（而非 `document.body`），若宿主给包裹编辑器的外层小容器设置了 `overflow: hidden` 或 `transform` / `filter` 创建了局部裁剪/层叠上下文，可能会裁剪超出编辑器边界的下拉框。建议把滚动或裁剪放在页面外层或编辑器内部工作区，不要紧贴 `<YanivInlineEditor>` 外层包一层 `overflow: hidden` 的窄高盒子。
:::

## Token 层级（`variables.css`）

颜色基础字面量定义在 `:root`；**z-index 与派生别名定义在 `.yaniv-editor`**（见 `ARCHITECTURE.md` 不变量 26）：

| Token                     | 计算（默认 base=1000） | 用途                                   |
| ------------------------- | ---------------------- | -------------------------------------- |
| `--ye-z-content`          | `1`                    | 文档内基础层                           |
| `--ye-z-content-overlay`  | `2`                    | 表格选区等                             |
| `--ye-z-content-control`  | `10`                   | 图片列宽手柄等                         |
| `--ye-z-editor-ui`        | `20`                   | 拖拽手柄                               |
| `--ye-z-editor-rail`      | `30`                   | 大纲栏                                 |
| `--ye-z-chrome`           | `40`                   | 顶栏 / 底栏                            |
| `--ye-z-overlay-backdrop` | `base`                 | 块选择器遮罩                           |
| `--ye-z-bubble-menu`      | `base + 10`            | 链接 / 图片 / 表格 bubble              |
| `--ye-z-floating-menu`    | `base + 20`            | 选中文本浮动菜单                       |
| `--ye-z-picker-menu`      | `base + 30`            | BlockPicker、mention、AI popover       |
| `--ye-z-drag-menu`        | `base + 40`            | 拖拽块菜单                             |
| `--ye-z-drag-submenu`     | `base + 41`            | 拖拽子菜单                             |
| `--ye-z-dropdown`         | `base + 50`            | `YeDropdownMenu` / `YeSelect` 下拉菜单 |
| `--ye-z-popover`          | `base + 55`            | `YePopover` 输入与拾色弹层             |
| `--ye-z-tooltip`          | `base + 60`            | `YeTooltip` 悬停提示                   |
| `--ye-z-toast`            | `base + 80`            | 实例级 Toast / Notice                  |
| `--ye-z-modal`            | `base + 100`           | `YeDialog` / `YeAlertDialog` 模态框    |

浮层相对顺序：`modal > toast > tooltip > popover > dropdown > drag-menu > picker-menu > floating-menu > bubble-menu > backdrop`。

## Toast / Notice

所有反馈通知统一挂载至当前编辑器实例的 overlay portal（多实例并发互不串扰）：

| 场景          | 入口                                     | 定位 portal 的方式                              |
| ------------- | ---------------------------------------- | ----------------------------------------------- |
| Vue 组件      | `useOverlayFeedback()`                   | `useOverlayMountTarget()`（inject 到 portal）   |
| Tiptap 扩展   | `showEditorToast` / `showEditorNotice`   | `resolveOverlayPortalFromNode(editor.view.dom)` |
| 已持有 portal | `showOverlayToast` / `showOverlayNotice` | 直接传入 `HTMLElement`                          |

## 相关

- [集成 Props](./integration-props.md)
- [上下文 UI](../features/contextual-ui.md)
- [项目结构 — CSS 分层](../contributing/project-structure.md)
