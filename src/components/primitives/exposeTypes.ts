/**
 * 无头原语组件 expose 接口（与 `src/core/shell/exposeTypes.ts` 同理：
 * 避免在 `.vue` / `.ts` 中写 `InstanceType<typeof *.vue>` 而在 ESLint 单文件解析下退化为 `any`）。
 */

export interface YeOverlayExpose {
  runCommandAndClose: (commandFn: () => void, opts?: { restoreSelection?: boolean }) => void;
  markCancelClose: () => void;
  restoreEditorSelection: () => boolean;
}

export interface YeInputExpose {
  focus: () => void;
  select: () => void;
  el: HTMLInputElement | HTMLTextAreaElement | null;
}
