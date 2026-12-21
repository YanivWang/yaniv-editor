/**
 * Yaniv Editor Types
 * @description Full Editor public API types
 */
import type {
  ExtraExtensionDescriptor,
  ExtraExtensionEntry,
} from "@/capabilities/extraExtensionsGuard";
import type { TemplateItem } from "@/components/editor/template/templates";
import type { EditorAppearance, EditorColorMode, ShadcnColorFormat } from "@/configs/editorConfig";
import type { SafeHostEditorProps } from "@/core/session/mergeSafeEditorProps";
import type {
  ContentFormat,
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  EditorSessionErrorKind,
} from "@/core/session/types";
import type { MarkdownPasteConfig } from "@/extensions/markdownPaste";
import type { MaxLengthExceedPayload } from "@/extensions/maxLengthGuard";
import type { MentionItem, MentionType } from "@/extensions/mention";
import type { AiProvider, AiStorageMode } from "@/features/ai/config/types";

import type { JSONContent } from "@tiptap/core";
import type { Editor } from "@tiptap/vue-3";

export type {
  ContentFormat,
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  EditorSessionErrorKind,
  ExtraExtensionDescriptor,
  ExtraExtensionEntry,
  MarkdownPasteConfig,
  MaxLengthExceedPayload,
  MentionItem,
  MentionType,
  SafeHostEditorProps,
};

/** 集成方通过 YanivEditor `ai-config` 注入的 AI 配置（不写入 localStorage） */
export interface YanivEditorAiConfig {
  provider: AiProvider;
  apiKey?: string;
  endpoint?: string;
  model?: string;
  timeout?: number;
  enabled?: boolean;
  /** @default 'memory' */
  storageMode?: AiStorageMode;
  /** 是否显示工具栏「AI 设置」菜单项；有 ai-config 时默认 false */
  showSettings?: boolean;
  /**
   * 未配置 API Key 时是否走模拟 AI 流（演示用）。
   */
  demoMode?: boolean;
  /**
   * 送进 AI 上下文的文档全文字符上限，超出即截断并提示用户。
   * @default 8000
   */
  documentContextLimit?: number;
}

export interface GalleryImage {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
}

export type MediaUploadHandler = (file: File) => Promise<string>;

export type EditorMode = "edit" | "preview";
export type EditorPreset = "basic" | "full" | "notion";

/**
 * 能力级功能覆盖。
 * @description preset 提供默认能力，features 只负责显式覆盖能力开关。
 */
export interface FeatureConfig {
  /** 是否启用图片扩展、粘贴图片与上下文工具栏 */
  image?: boolean;
  /** 是否启用视频扩展与上下文工具栏 */
  video?: boolean;
  /** 是否启用表格功能 */
  table?: boolean;
  /** 是否注册数学公式扩展 */
  math?: boolean;
  /** 是否注册 AI 相关扩展 */
  ai?: boolean;
  /** 是否注册格式刷扩展 */
  formatPainter?: boolean;
  /** 标题锚点 UniqueID + 目录（TableOfContents）扩展 */
  outline?: boolean;
  /** 查找替换扩展 */
  searchReplace?: boolean;
  /** 强化 Office/WPS HTML 粘贴 */
  officePaste?: boolean;
  /** 是否启用斜杠命令菜单（输入 / 弹出块类型选择） */
  slashCommand?: boolean;
  /** 是否启用左侧六点拖拽手柄（块添加、菜单与拖拽排序） */
  dragHandle?: boolean;
}

/**
 * 编辑器 Props
 */
export interface YanivEditorProps {
  /** 运行状态：编辑或内容展示 */
  mode?: EditorMode;
  /** Full Editor 功能方案 */
  preset?: EditorPreset;
  /** 视觉外观 */
  appearance?: EditorAppearance;
  /** `appearance="shadcn"` 时消费宿主 CSS 变量的颜色格式，默认 `"css-color"` */
  shadcnColorFormat?: ShadcnColorFormat;
  /** custom 外观的 CSS 变量（实例级，不污染全局） */
  customAppearanceVars?: Record<string, string>;
  /**
   * 浮层 z-index 基准值，映射为编辑器根节点上的 `--ye-z-base`，默认 1000。
   */
  zIndexBase?: number;
  /** 亮色、暗色或跟随系统 */
  colorMode?: EditorColorMode;
  /** 非受控初始内容 — HTML 字符串或 ProseMirror JSON（type: doc）；未传受控 `content` 时生效 */
  initialContent?: string | JSONContent;
  /**
   * 受控内容（`v-model:content`，闭环 B5）：
   * - `undefined`：非受控模式（使用 `initialContent`）；
   * - `""`：受控清空为空段落文档；
   * - 非空值：按固定的 `contentFormat` 解析并经 `doc.eq` 语义短路比对同步。
   */
  content?: JSONContent | string;
  /**
   * 受控模式实例级固定格式（创建后不可动态切换），默认 `"json"`。
   */
  contentFormat?: ContentFormat;
  /**
   * 普通段落占位文案（`undefined` 使用默认 locale 占位，`""` 显式禁用占位符；动态更新零 Session 重建）。
   */
  placeholder?: string;
  /**
   * 可见字素簇（`Intl.Segmenter` grapheme）上限（零自动裁剪旧数据，仅拦截超限新增输入；动态更新零 Session 重建）。
   */
  maxLength?: number;
  /** 能力开关覆盖 */
  features?: FeatureConfig;
  /** 图片上传函数；未传时本地上传回退为 `blob:` 对象 URL（刷新即失效，仅供预览） */
  uploadImage?: MediaUploadHandler;
  /** 单张上传图片字节上限（默认 10 MB） */
  maxImageSizeBytes?: number;
  /** 视频上传函数；未传时本地上传回退为 `blob:` 对象 URL（刷新即失效，仅供预览） */
  uploadVideo?: MediaUploadHandler;
  /** 外部图库图片源；未传时图库从当前文档收集图片 */
  galleryImages?: GalleryImage[];
  /** 自定义模板列表，会追加到内置模板后面 */
  customTemplates?: TemplateItem[];
  /**
   * `@` 提及的候选项（页面 / 人员）；slashCommand 能力开启时生效。
   * 未传或传空数组时展示本地化「无匹配结果」（不注入任何硬编码假数据）；变更不触发 session 重建。
   */
  mentionItems?: MentionItem[];
  /** 自定义附加扩展或稳定描述符 `{ key, revision, create }` */
  extraExtensions?: ReadonlyArray<ExtraExtensionEntry>;
  /** 安全 ProseMirror EditorProps 子集（深合并核心布局 class，宿主事件钩子置于内置安全守卫之后且动态调用免重建） */
  editorProps?: SafeHostEditorProps;
  /** 语言设置 */
  locale?: string;
  /** 大纲面板初始是否展开；outline 能力开启时生效，默认 false */
  defaultOutlineExpanded?: boolean;
  /**
   * 集成方注入的 AI 配置；传入后完全托管（忽略 localStorage 与 .env），默认隐藏「AI 设置」
   */
  aiConfig?: YanivEditorAiConfig;
  /**
   * 剪贴板 Markdown 自动识别与粘贴策略（`false` 或 `{ autoDetect: false }` 关闭自动识别，显式命令与快捷键仍可用；动态更新零 Session 重建）。
   */
  markdownPaste?: boolean | MarkdownPasteConfig;
}

/**
 * 编辑器暴露的方法
 */
export interface YanivEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  /** 获取当前文档精确可见字素簇数量（与 `maxLength` 同源计数） */
  getCharacterCount: () => number;
}
