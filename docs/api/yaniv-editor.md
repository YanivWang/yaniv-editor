# YanivEditor API

## 导入

```ts
import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";
```

## Props

| Prop                     | 类型                                                      | 默认值                         | 说明                                                                       |
| ------------------------ | --------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| `mode`                   | `"edit" \| "preview"`                                     | `"edit"`                       | 运行状态                                                                   |
| `preset`                 | `"basic" \| "full" \| "notion"`                           | `"basic"`                      | Full Editor 功能方案                                                       |
| `appearance`             | `"default" \| "word" \| "notion" \| "shadcn" \| "custom"` | `"default"`                    | 视觉皮肤                                                                   |
| `shadcnColorFormat`      | `"css-color" \| "hsl-channels"`                           | `"css-color"`                  | `appearance="shadcn"` 时消费宿主 CSS 变量格式（Tailwind v4 或 v3）         |
| `colorMode`              | `"light" \| "dark" \| "auto"`                             | `"light"`                      | 颜色模式（`"auto"` 优先观测宿主 `.dark` / `[data-color-mode]` 再回退系统） |
| `features`               | `FeatureConfig`                                           | preset 默认值                  | 能力开关覆盖（`undefined` 继承 preset）                                    |
| `initialContent`         | `string \| JSONContent`                                   | `"<p>开始编辑你的文档...</p>"` | 非受控初始文档（未传 `content` 时生效）                                    |
| `content`                | `JSONContent \| string`                                   | `undefined`                    | 受控文档（支持 `v-model:content`；传 `""` 清空为空段落）                   |
| `contentFormat`          | `"json" \| "html"`                                        | `"json"`                       | 受控模式实例级固定格式（创建后不可动态切换）                               |
| `placeholder`            | `string`                                                  | locale 默认占位                | 普通段落占位文案（`""` 显式关闭；动态更新免重建）                          |
| `maxLength`              | `number`                                                  | —                              | `Intl.Segmenter` 可见字素簇上限（零自动裁剪旧数据；动态更新免重建）        |
| `customAppearanceVars`   | `Record<string, string>`                                  | —                              | `appearance="custom"` 时的实例级视觉 CSS 变量（不含 z-index）              |
| `zIndexBase`             | `number`                                                  | `1000`                         | 浮层 z-index 基准（`--ye-z-base`）；不触发 session 重建                    |
| `uploadImage`            | `(file: File) => Promise<string>`                         | 回退 `blob:` 对象 URL          | 统一图片上传回调（覆盖选图、拖拽、剪贴板粘贴与斜杠命令）                   |
| `maxImageSizeBytes`      | `number`                                                  | `10485760` (10 MB)             | 单张上传图片字节上限                                                       |
| `uploadVideo`            | `(file: File) => Promise<string>`                         | 回退 `blob:` 对象 URL          | 视频上传处理回调                                                           |
| `galleryImages`          | `GalleryImage[]`                                          | 当前文档图片                   | 外部图库来源                                                               |
| `customTemplates`        | `TemplateItem[]`                                          | 内置模板                       | 额外文档模板                                                               |
| `mentionItems`           | `MentionItem[]`                                           | `undefined`                    | `@` 提及候选项（需 `slashCommand`；未传或 `[]` 显示本地化“无匹配结果”）    |
| `extraExtensions`        | `ReadonlyArray<AnyExtension \| ExtraExtensionDescriptor>` | `[]`                           | 附加扩展或稳定描述符 `{ key, revision?, create }`                          |
| `editorProps`            | `SafeHostEditorProps`                                     | —                              | 安全 ProseMirror `EditorProps` 子集（深合并类名，动态委托免重建）          |
| `locale`                 | `string`                                                  | `"zh-CN"`                      | 语言代码（`zh-CN` \| `en-US`）                                             |
| `defaultOutlineExpanded` | `boolean`                                                 | `false`                        | `outline` 开启时大纲面板初始是否展开                                       |
| `aiConfig`               | `YanivEditorAiConfig`                                     | —                              | 宿主侧托管的 AI 配置                                                       |

## Events

| 事件                | 载荷                           | 说明                                                             |
| ------------------- | ------------------------------ | ---------------------------------------------------------------- |
| `update`            | `JSONContent`                  | 文档更新时派发当前 ProseMirror JSON                              |
| `update:content`    | `JSONContent \| string`        | 配合 `v-model:content`，按实例 `contentFormat` 派发              |
| `update-html`       | `string`                       | 仅在宿主监听该事件或 `contentFormat === "html"` 时惰性序列化派发 |
| `max-length-exceed` | `MaxLengthExceedPayload`       | 用户新增输入超出 `maxLength` 被拦截时派发                        |
| `content-error`     | `ContentSyncDiagnostic`        | 受控 `content` 格式不匹配或解析被拒时派发诊断                    |
| `session-error`     | `EditorSessionErrorDiagnostic` | 扩展冲突、关闭 gate 威胁既有原子节点或运行时初始化异常时派发诊断 |

## 示例

```vue
<!-- 受控 JSON -->
<YanivEditor v-model:content="docJson" preset="full" appearance="shadcn" color-mode="auto" />

<!-- 受控 HTML（如电商后台左编右看实时预览） -->
<YanivEditor v-model:content="docHtml" content-format="html" preset="notion" appearance="notion" />

<!-- 自定义外观 -->
<YanivEditor appearance="custom" :custom-appearance-vars="{ '--ye-primary': '#6366f1' }" />
```

## Expose

```ts
interface YanivEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  getCharacterCount: () => number;
}
```

## 高级导出

根包还导出运行时与计数辅助纯函数（详见 [Composables](./composables.md)）：

- `countGraphemes`、`areDocsSemanticallyEqual`、`ContentAdapter`、`applyPhaseTransition`、`BYPASS_GUARD_META`
- `resolveEditorProfile`、`mergeFeatures`、`resolveChromePolicy`、`computeSessionKey`、`resolveEnabledCapabilities`
- `buildExtensions`、`CAPABILITIES`、`applyGatesToToolbarConfig`、`resolveShowInlineToolbar`
