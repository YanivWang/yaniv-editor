import type { YanivEditorExpose } from "@/core/editorTypes";

/** FullEditorShell / InlineEditorShell 组件 expose，避免 InstanceType 带入 any */
export type EditorShellExpose = YanivEditorExpose;

/** Vue 3 template ref exposeProxy 会经 proxyRefs 自动解包顶层 Ref */
export interface EditorWorkspaceExpose {
  containerRef: HTMLElement | null;
}
