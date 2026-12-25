import {
  resolveFloatingMenuPosition,
  viewportToFixedStylePosition,
} from "@/utils/floatingMenuPosition";

import type { CalloutColor } from "./CalloutExtension";

export interface CalloutPickerAnchor {
  calloutDom: HTMLElement;
  triggerEl: HTMLElement;
  currentIcon: string;
  currentColor: CalloutColor;
  defaultIcon: string;
  focusSection?: "icon" | "color";
  getLocaleText?: (key: string) => string;
  onUpdate: (patch: { icon?: string; color?: CalloutColor }) => void;
  onClose?: () => void;
}

const CLOSE_EVENT = "yaniv:callout-picker-close";

const CALLOUT_PRESET_ICONS = [
  "💡",
  "ℹ️",
  "✅",
  "⚠️",
  "🚨",
  "⭐",
  "💬",
  "📌",
  "🔥",
  "📝",
  "🎯",
  "🔒",
  "🚀",
  "❓",
  "📖",
  "🛠️",
] as const;

const CALLOUT_COLOR_SWATCHES: ReadonlyArray<{
  value: CalloutColor;
  swatch: string;
  zh: string;
  en: string;
}> = [
  { value: "default", swatch: "#e8e8e5", zh: "默认", en: "Default" },
  { value: "gray", swatch: "#d3d3cf", zh: "灰色", en: "Gray" },
  { value: "brown", swatch: "#d9c2b8", zh: "棕色", en: "Brown" },
  { value: "orange", swatch: "#f5c596", zh: "橙色", en: "Orange" },
  { value: "yellow", swatch: "#f4da8d", zh: "黄色", en: "Yellow" },
  { value: "green", swatch: "#b8dbb4", zh: "绿色", en: "Green" },
  { value: "blue", swatch: "#afd6ea", zh: "蓝色", en: "Blue" },
  { value: "purple", swatch: "#d3bce8", zh: "紫色", en: "Purple" },
  { value: "pink", swatch: "#eebad4", zh: "粉色", en: "Pink" },
  { value: "red", swatch: "#f2b2b5", zh: "红色", en: "Red" },
];

export function openCalloutPicker(options: CalloutPickerAnchor): (restoreFocus?: boolean) => void {
  const root = options.calloutDom.closest<HTMLElement>(".yaniv-editor");
  const portal = root?.querySelector<HTMLElement>(".yaniv-editor__overlay-portal") ?? document.body;

  // 关闭当前编辑器 portal 下任何先前打开的 Callout 选择器（零模块级状态，多实例严格隔离）
  portal.dispatchEvent(new CustomEvent(CLOSE_EVENT));

  const isEnglish = options.getLocaleText?.("editor.close") === "Close";

  const panel = document.createElement("div");
  panel.className = "ye-popover-content callout-picker";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", isEnglish ? "Callout icon & color" : "标注图标与主题色");
  panel.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });

  const iconHead = document.createElement("div");
  iconHead.className = "callout-picker__head";
  const iconTitle = document.createElement("span");
  iconTitle.className = "callout-picker__title";
  iconTitle.textContent = isEnglish ? "Icon" : "图标";
  iconHead.appendChild(iconTitle);

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "callout-picker__reset";
  resetBtn.textContent = isEnglish ? "Default" : "默认";
  resetBtn.addEventListener("click", () => {
    options.onUpdate({ icon: options.defaultIcon });
    close(false);
  });
  iconHead.appendChild(resetBtn);
  panel.appendChild(iconHead);

  const iconGrid = document.createElement("div");
  iconGrid.className = "callout-picker__icons";
  let firstIconBtn: HTMLButtonElement | null = null;
  for (const emoji of CALLOUT_PRESET_ICONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "callout-picker__icon-btn";
    if (emoji === options.currentIcon) btn.classList.add("is-active");
    btn.textContent = emoji;
    btn.setAttribute("aria-label", emoji);
    btn.setAttribute("aria-pressed", String(emoji === options.currentIcon));
    btn.addEventListener("click", () => {
      options.onUpdate({ icon: emoji });
      close(false);
    });
    if (!firstIconBtn) firstIconBtn = btn;
    iconGrid.appendChild(btn);
  }
  panel.appendChild(iconGrid);

  const colorTitle = document.createElement("div");
  colorTitle.className = "callout-picker__title callout-picker__title--color";
  colorTitle.textContent = isEnglish ? "Background" : "背景色";
  panel.appendChild(colorTitle);

  const colorGrid = document.createElement("div");
  colorGrid.className = "callout-picker__colors";
  let firstColorBtn: HTMLButtonElement | null = null;
  for (const item of CALLOUT_COLOR_SWATCHES) {
    const label = isEnglish ? item.en : item.zh;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "callout-picker__color-btn";
    if (item.value === options.currentColor) btn.classList.add("is-active");
    btn.style.background = item.swatch;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("aria-pressed", String(item.value === options.currentColor));
    btn.addEventListener("click", () => {
      options.onUpdate({ color: item.value });
      close(false);
    });
    if (!firstColorBtn) firstColorBtn = btn;
    colorGrid.appendChild(btn);
  }
  panel.appendChild(colorGrid);

  const triggerRect = options.triggerEl.getBoundingClientRect();
  const initialPos = viewportToFixedStylePosition(portal, triggerRect.left, triggerRect.bottom + 6);
  panel.style.position = "fixed";
  panel.style.left = `${initialPos.x}px`;
  panel.style.top = `${initialPos.y}px`;
  portal.appendChild(panel);

  const panelRect = panel.getBoundingClientRect();
  if (panelRect.width > 0 && panelRect.height > 0) {
    const resolved = resolveFloatingMenuPosition({
      x: triggerRect.left,
      y: triggerRect.bottom + 6,
      menuWidth: panelRect.width,
      menuHeight: panelRect.height,
      floatingEl: panel,
      clipRoot: root,
    });
    panel.style.left = `${resolved.x}px`;
    panel.style.top = `${resolved.y}px`;
  }

  const onDocumentPointerDown = (event: MouseEvent) => {
    const target = event.target as Node | null;
    if (!target) return;
    if (panel.contains(target) || options.triggerEl.contains(target)) return;
    close(false);
  };

  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  };

  const onPortalClose = () => {
    close(false);
  };

  let closed = false;
  function close(restoreFocus = false): void {
    if (closed) return;
    closed = true;
    document.removeEventListener("mousedown", onDocumentPointerDown, true);
    document.removeEventListener("keydown", onDocumentKeyDown, true);
    portal.removeEventListener(CLOSE_EVENT, onPortalClose);
    panel.remove();
    options.onClose?.();
    if (restoreFocus && options.triggerEl.isConnected) {
      options.triggerEl.focus({ preventScroll: true });
    }
  }

  document.addEventListener("mousedown", onDocumentPointerDown, true);
  document.addEventListener("keydown", onDocumentKeyDown, true);
  portal.addEventListener(CLOSE_EVENT, onPortalClose);

  const targetFocus = options.focusSection === "color" ? firstColorBtn : firstIconBtn;
  targetFocus?.focus({ preventScroll: true });

  return close;
}
