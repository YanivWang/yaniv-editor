/**
 * 将视觉外观应用到 DOM 节点（纯函数，无模块级可变单例）
 */
import type { EditorAppearance, EditorColorMode, ShadcnColorFormat } from "@/configs/editorConfig";

import type { ResolvedColorMode } from "./appearanceContext";

/**
 * 挂在目标 DOM 元素上的非枚举 Symbol 属性，记录上次由 `applyCustomAppearanceToElement`
 * 写入的自定义 CSS 变量键集合。既随元素 GC 自动释放、零模块级可变容器，又能确保切换
 * 或删减 `customAppearanceVars` 时将已删除的旧内联属性彻底清除。
 */
const OWNED_CUSTOM_VARS_SYMBOL = Symbol("yanivOwnedCustomAppearanceVars");

type ElementWithOwnedVars = HTMLElement & {
  [OWNED_CUSTOM_VARS_SYMBOL]?: Set<string>;
};

export interface ApplyAppearanceOptions {
  shadcnColorFormat?: ShadcnColorFormat;
  resolvedColorMode?: ResolvedColorMode;
}

/**
 * 从单个宿主祖先元素上判定是否显式声明了明暗主题标记。
 * 支持常见主题协议：`data-color-mode="dark|light"`、`data-theme="dark|light"`、`.dark` / `.light` class。
 */
function readExplicitThemeFromElement(el: Element): ResolvedColorMode | null {
  const dataColorMode = el.getAttribute("data-color-mode");
  if (dataColorMode === "dark" || dataColorMode === "light") {
    return dataColorMode;
  }

  const dataTheme = el.getAttribute("data-theme");
  if (dataTheme === "dark" || dataTheme === "light") {
    return dataTheme;
  }

  const hasDark = el.classList.contains("dark");
  const hasLight = el.classList.contains("light");
  if (hasDark && !hasLight) return "dark";
  if (hasLight && !hasDark) return "light";
  return null;
}

/**
 * 沿目标元素祖先链（严格跳过编辑器根自身，防自环）向上探测宿主主题作用域的明暗状态。
 * 若祖先链至 `document.documentElement` 均无显式主题标记，返回 `null`。
 */
export function detectHostScopeColorMode(target?: HTMLElement | null): ResolvedColorMode | null {
  if (typeof document === "undefined") return null;

  let current: Element | null =
    target && target.isConnected
      ? target.parentElement
      : (document.body ?? document.documentElement);

  const visited = new Set<Element>();
  while (current) {
    visited.add(current);
    const detected = readExplicitThemeFromElement(current);
    if (detected) return detected;
    current = current.parentElement;
  }

  if (document.documentElement && !visited.has(document.documentElement)) {
    return readExplicitThemeFromElement(document.documentElement);
  }
  return null;
}

export function resolveColorMode(
  mode: EditorColorMode,
  target?: HTMLElement | null,
): ResolvedColorMode {
  if (mode !== "auto") return mode;
  return detectHostScopeColorMode(target) ?? getSystemColorMode();
}

/** custom 仅生成 appearance-custom class，无对应 CSS 文件；样式由 customAppearanceVars 内联注入 */
export function getAppearanceClassName(appearance: EditorAppearance): string {
  const classPreset = appearance === "custom" ? "custom" : appearance;
  return `appearance-${classPreset}`;
}

export function applyAppearanceToElement(
  target: HTMLElement,
  appearance: EditorAppearance,
  mode: EditorColorMode = "light",
  customVars?: Record<string, string>,
  options?: ApplyAppearanceOptions,
): ResolvedColorMode {
  const resolved = options?.resolvedColorMode ?? resolveColorMode(mode, target);
  target.setAttribute("data-color-mode", resolved);

  if (appearance === "shadcn") {
    const format: ShadcnColorFormat = options?.shadcnColorFormat ?? "css-color";
    target.setAttribute("data-shadcn-color-format", format);

    // 当调用方显式指定了 light/dark（非 auto）时：
    // 标准 Shadcn UI 宿主在浅色态下直接通过 :root 提供浅色变量（无 .light 类），仅深色时挂 .dark。
    // 因此无显式宿主标记时默认宿主作用域为 "light"；只要宿主作用域与显式 resolved 方向相反，
    // 立即标记 data-shadcn-explicit-override="true"，启用权威内置亮/暗调色板以阻断宿主反向变量污染。
    if (mode !== "auto") {
      const effectiveHostScope = detectHostScopeColorMode(target) ?? "light";
      if (effectiveHostScope !== resolved) {
        target.setAttribute("data-shadcn-explicit-override", "true");
      } else {
        target.removeAttribute("data-shadcn-explicit-override");
      }
    } else {
      target.removeAttribute("data-shadcn-explicit-override");
    }
  } else {
    target.removeAttribute("data-shadcn-color-format");
    target.removeAttribute("data-shadcn-explicit-override");
  }

  if (appearance === "custom") {
    applyCustomAppearanceToElement(target, customVars ?? {});
  } else {
    clearCustomAppearanceInlineVars(target, customVars);
  }

  return resolved;
}

export function applyCustomAppearanceToElement(
  target: HTMLElement,
  variables: Record<string, string>,
): void {
  const el = target as ElementWithOwnedVars;
  const previousKeys = el[OWNED_CUSTOM_VARS_SYMBOL];
  const nextKeys = new Set(Object.keys(variables));

  if (previousKeys) {
    for (const oldKey of previousKeys) {
      if (!nextKeys.has(oldKey)) {
        target.style.removeProperty(oldKey);
      }
    }
  }

  for (const [key, value] of Object.entries(variables)) {
    target.style.setProperty(key, value);
  }

  if (nextKeys.size > 0) {
    el[OWNED_CUSTOM_VARS_SYMBOL] = nextKeys;
  } else {
    delete el[OWNED_CUSTOM_VARS_SYMBOL];
  }
}

export function clearCustomAppearanceInlineVars(
  target: HTMLElement,
  vars?: Record<string, string>,
): void {
  const el = target as ElementWithOwnedVars;
  const previousKeys = el[OWNED_CUSTOM_VARS_SYMBOL];
  if (previousKeys) {
    for (const key of previousKeys) {
      target.style.removeProperty(key);
    }
    delete el[OWNED_CUSTOM_VARS_SYMBOL];
  }
  if (vars) {
    for (const key of Object.keys(vars)) {
      target.style.removeProperty(key);
    }
  }
}

function getSystemColorMode(): ResolvedColorMode {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function watchSystemColorMode(callback: (mode: ResolvedColorMode) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }

  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handler = (e: MediaQueryListEvent) => {
    callback(e.matches ? "dark" : "light");
  };

  mediaQuery.addEventListener("change", handler);
  return () => mediaQuery.removeEventListener("change", handler);
}

/**
 * 监听宿主祖先链上的主题类名与属性突变（`.dark` / `data-color-mode` / `data-theme`）。
 */
export function watchHostScopeColorMode(
  getTarget: () => HTMLElement | null | undefined,
  onMutate: () => void,
): () => void {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") {
    return () => {};
  }

  const observer = new MutationObserver(() => {
    onMutate();
  });

  const observed = new Set<Element>();
  const observeElement = (el: Element | null | undefined) => {
    if (!el || observed.has(el)) return;
    observed.add(el);
    observer.observe(el, {
      attributes: true,
      attributeFilter: ["class", "data-color-mode", "data-theme"],
    });
  };

  observeElement(document.documentElement);
  observeElement(document.body);

  const target = getTarget();
  let ancestor = target?.parentElement ?? null;
  while (ancestor) {
    observeElement(ancestor);
    ancestor = ancestor.parentElement;
  }

  return () => {
    observer.disconnect();
    observed.clear();
  };
}
