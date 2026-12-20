import type { FullEditorPresetConfig } from "@/configs/editorPreset";
import type { FeatureConfig, EditorMode, EditorPreset } from "@/core/editorTypes";
import type { LocaleCode } from "@/locales/types";

export type EditorPhase = EditorMode;
export type EditorShellHost = "full" | "inline";

export type ExtensionGates = Required<FeatureConfig> & Record<string, boolean>;

export interface EditorRuntimeProfile {
  mode: EditorPhase;
  preset: EditorPreset;
  features: Required<FeatureConfig>;
  gates: ExtensionGates;
}

export type PresetLayout = FullEditorPresetConfig["layout"];

export interface UiFlags {
  linkBubble: boolean;
  tableTools: boolean;
  image: boolean;
  video: boolean;
  floatingMenu: boolean;
}

export interface BaseChromePolicy {
  host: EditorShellHost;
  showEditChrome: boolean;
}

export interface FullChromePolicy extends BaseChromePolicy {
  host: "full";
  showHeader: boolean;
  showFooter: boolean;
  showOutlineRail: boolean;
  showContextualToolbars: boolean;
  showBlockPicker: boolean;
  showStatusHints: boolean;
}

/**
 * Inline 宿主显隐策略（显式管辖五项，闭环 H8）：
 * - `showInlineToolbar`：顶栏操作条
 * - `showLinkBubble`：链接编辑/打开气泡
 * - `showImageToolbar`：图片对齐/预览/删除上下文气泡
 * - `showMentionMenu`：`@` 提及候选浮层
 * - `showCharacterCount`：字素簇计数/上限角标
 */
export interface InlineChromePolicy extends BaseChromePolicy {
  host: "inline";
  showInlineToolbar: boolean;
  showLinkBubble: boolean;
  showImageToolbar: boolean;
  showMentionMenu: boolean;
  showCharacterCount: boolean;
}

export type ResolvedChromePolicy = FullChromePolicy | InlineChromePolicy;

export interface ResolveEditorProfileInput {
  mode?: EditorPhase;
  preset?: EditorPreset;
  features?: FeatureConfig;
}

export interface ResolveChromePolicyInput {
  profile: EditorRuntimeProfile;
  layout: PresetLayout;
  gates: ExtensionGates;
  uiFlags: UiFlags;
  host: EditorShellHost;
  showInlineToolbar?: boolean;
  /** Inline 下是否展示字素计数角标（传了有效 `maxLength` 或显式 `showCharacterCount: true` 时启用） */
  showInlineCharacterCount?: boolean;
}

export type { LocaleCode };
export type { SessionStatus } from "@/core/session/types";
