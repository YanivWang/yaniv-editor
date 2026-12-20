import type { ExtraExtensionEntry } from "@/capabilities/extraExtensionsGuard";
import type {
  FeatureConfig,
  GalleryImage,
  MediaUploadHandler,
  YanivEditorAiConfig,
} from "@/core/editorTypes";
import type { EditorRuntimeProfile, EditorShellHost, ExtensionGates } from "@/core/runtime/types";
import type { SafeHostEditorProps } from "@/core/session/mergeSafeEditorProps";
import type { BlockMenuHost } from "@/core/shell/useBlockMenuHost";
import type { MaxLengthExceedPayload } from "@/extensions/maxLengthGuard";
import type { MentionItem } from "@/extensions/mention";
import type { TiptapLocale } from "@/locales/types";

import type { AnyExtension } from "@tiptap/core";
import type { Ref } from "vue";

export type ExtensionTier = "core" | "content" | "interaction" | "auxiliary" | "chromeCoupled";

export type CapabilityKind = "extension" | "ui-only";

export interface BuildExtensionsCtx {
  locale: TiptapLocale;
  gates: ExtensionGates;
  isEditable: Readonly<Ref<boolean>>;
  blockMenuHost: BlockMenuHost;
  upload: {
    image: () => MediaUploadHandler | undefined;
    video: () => MediaUploadHandler | undefined;
    maxImageBytes?: () => number | undefined;
    registerSessionBlobUrl?: (blobUrl: string) => void;
  };
  galleryImages: () => GalleryImage[];
  /** `@` 提及候选项 — getter 模式，未注入时返回 undefined（扩展层返回空数组，绝不回退假数据） */
  mentionItems: () => MentionItem[] | undefined;
  officePaste: {
    onPasteFromOfficeWithImages: () => (() => void) | undefined;
  };
  outline: {
    scrollParent: () => HTMLElement | null;
    bindScrollParent: (el: HTMLElement | null) => void;
  };
  aiConfig: () => YanivEditorAiConfig | undefined;
  /** 实例级动态占位符 getter（`undefined` 走默认 locale，`""` 禁用占位，非空字符串覆盖普通段落占位；免 Session 重建） */
  placeholder?: () => string | undefined;
  /** 实例级动态字素簇上限 getter（免 Session 重建） */
  maxLength?: () => number | undefined;
  onMaxLengthExceed?: (payload: MaxLengthExceedPayload) => void;
  /** 实例级 overlay portal 元素 getter（供统一图片上传管线挂载提示） */
  overlayPortal?: () => HTMLElement | null;
  /** 宿主安全 `editorProps` 动态 getter（由队尾 `HostEditorPropsBridge` 后置委托，免 Session 重建） */
  hostEditorProps?: () => SafeHostEditorProps | Record<string, unknown> | undefined;
  /** 兼容旧调用方的静态 inlinePlaceholder（已被动态 `placeholder()` 取代，保留可选兼容签名） */
  inlinePlaceholder?: string;
  extraExtensions?: ReadonlyArray<ExtraExtensionEntry>;
}

export interface CapabilityDefinition {
  id: string;
  /** 显式声明支持的宿主表面（取代历史 `id.startsWith("inline-")` 字符串前缀耦合，闭环 H8） */
  hosts: ReadonlyArray<EditorShellHost>;
  /** `"ui-only"` 表示仅驱动工具栏显隐（如 `emoji`），不向 ProseMirror 注册空扩展（闭环 H8） */
  kind?: CapabilityKind;
  tier: ExtensionTier;
  order: number;
  featureKey?: keyof FeatureConfig;
  schemaSignature?: (profile: EditorRuntimeProfile, host: EditorShellHost) => string;
  extensions: (ctx: BuildExtensionsCtx) => AnyExtension[] | Promise<AnyExtension[]>;
  fullToolbarSlugs?: string[];
  inlineToolbarSlugs?: ReadonlyArray<string>;
  /** Inline host 下始终注册（如 `inline-starter`） */
  inlineAlways?: boolean;
}
