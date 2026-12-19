/**
 * 编辑器视觉上下文（provide / inject）
 */
import { inject, type ComputedRef, type InjectionKey, type Ref } from "vue";

import type { EditorAppearance, EditorColorMode, ShadcnColorFormat } from "@/configs/editorConfig";

export type ResolvedColorMode = "light" | "dark";

/** 注入的视觉上下文；修改请通过 YanivEditor / YanivInlineEditor 的 appearance / colorMode props */
export interface EditorAppearanceContext {
  appearance: Ref<EditorAppearance>;
  colorMode: Ref<EditorColorMode>;
  shadcnColorFormat?: Ref<ShadcnColorFormat>;
  resolvedMode: ComputedRef<ResolvedColorMode>;
  registerCustom?: (name: string, vars: Record<string, string>) => void;
}

export const editorAppearanceInjectionKey: InjectionKey<EditorAppearanceContext> =
  Symbol("yanivEditorAppearance");

export function useInjectEditorAppearance(): EditorAppearanceContext | undefined {
  return inject(editorAppearanceInjectionKey, undefined);
}
