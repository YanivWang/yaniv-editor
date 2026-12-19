/**
 * 视觉外观与颜色模式类型
 */

/** 亮色、暗色或自动（优先跟随宿主主题作用域 .dark / [data-color-mode]，其次跟随系统） */
export type EditorColorMode = "light" | "dark" | "auto";

/**
 * 视觉外观
 * - default | word | notion | shadcn：对应 src/appearance/styles/*.css
 * - custom：无 CSS 文件，用 customAppearanceVars 内联覆盖 --ye-*
 */
export type EditorAppearance = "default" | "word" | "notion" | "shadcn" | "custom";

/**
 * `appearance="shadcn"` 消费宿主 Shadcn/Tailwind CSS 变量的颜色格式：
 * - `"css-color"`（默认）：现代 Tailwind v4 / Shadcn 完整颜色值（如 `oklch(...)`、`lab(...)`、`#hex`、`rgb(...)`），直接 `var(--background)`
 * - `"hsl-channels"`：Tailwind v3 裸通道格式（如 `--background: 0 0% 100%`），包裹为 `hsl(var(--background))`
 */
export type ShadcnColorFormat = "css-color" | "hsl-channels";
