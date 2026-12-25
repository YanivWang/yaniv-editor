/**
 * 同构 CSS 属性值文法白名单与内联 `style` 清洗策略。
 *
 * 严格遵循「单属性文法 + 禁止多重声明逃逸 + 合理数值上限」原则：
 * - 同时服务于静态展示层 HAST Sanitizer 与编辑器侧 Schema / JSON / 事务属性守卫；
 * - 零浏览器 DOM 依赖，Node SSR / Edge / 浏览器输出一致。
 */

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]+/g;

/** 任何单属性值内出现这些 token 均构成声明拼接、块逃逸、外链请求或变量劫持风险 */
const FORBIDDEN_CSS_TOKENS_RE =
  /[;{}\\]|\/\*|\*\/|--|!|\b(?:url|var|expression|image-set|attr)\s*\(|@/i;

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const RGB_FUNC_RE =
  /^rgba?\(\s*\d{1,3}(?:\.\d+)?%?\s*(?:,\s*\d{1,3}(?:\.\d+)?%?\s*,\s*\d{1,3}(?:\.\d+)?%?(?:\s*,\s*(?:0|1|0?\.\d+|\d{1,3}(?:\.\d+)?%))?|\s+\d{1,3}(?:\.\d+)?%?\s+\d{1,3}(?:\.\d+)?%?(?:\s*\/\s*(?:0|1|0?\.\d+|\d{1,3}(?:\.\d+)?%))?)\s*\)$/i;

const HSL_FUNC_RE =
  /^hsla?\(\s*\d{1,3}(?:\.\d+)?(?:deg|rad|grad|turn)?\s*(?:,\s*\d{1,3}(?:\.\d+)?%\s*,\s*\d{1,3}(?:\.\d+)?%(?:\s*,\s*(?:0|1|0?\.\d+|\d{1,3}(?:\.\d+)?%))?|\s+\d{1,3}(?:\.\d+)?%\s+\d{1,3}(?:\.\d+)?%(?:\s*\/\s*(?:0|1|0?\.\d+|\d{1,3}(?:\.\d+)?%))?)\s*\)$/i;

/** 标准 CSS 安全颜色关键字子集（全小写匹配） */
const SAFE_NAMED_COLORS = new Set([
  "transparent",
  "currentcolor",
  "inherit",
  "black",
  "silver",
  "gray",
  "grey",
  "white",
  "maroon",
  "red",
  "purple",
  "fuchsia",
  "magenta",
  "green",
  "lime",
  "olive",
  "yellow",
  "navy",
  "blue",
  "teal",
  "aqua",
  "cyan",
  "orange",
  "aliceblue",
  "antiquewhite",
  "aquamarine",
  "azure",
  "beige",
  "bisque",
  "blanchedalmond",
  "blueviolet",
  "brown",
  "burlywood",
  "cadetblue",
  "chartreuse",
  "chocolate",
  "coral",
  "cornflowerblue",
  "cornsilk",
  "crimson",
  "darkblue",
  "darkcyan",
  "darkgoldenrod",
  "darkgray",
  "darkgreen",
  "darkgrey",
  "darkkhaki",
  "darkmagenta",
  "darkolivegreen",
  "darkorange",
  "darkorchid",
  "darkred",
  "darksalmon",
  "darkseagreen",
  "darkslateblue",
  "darkslategray",
  "darkslategrey",
  "darkturquoise",
  "darkviolet",
  "deeppink",
  "deepskyblue",
  "dimgray",
  "dimgrey",
  "dodgerblue",
  "firebrick",
  "floralwhite",
  "forestgreen",
  "gainsboro",
  "ghostwhite",
  "gold",
  "goldenrod",
  "greenyellow",
  "honeydew",
  "hotpink",
  "indianred",
  "indigo",
  "ivory",
  "khaki",
  "lavender",
  "lavenderblush",
  "lawngreen",
  "lemonchiffon",
  "lightblue",
  "lightcoral",
  "lightcyan",
  "lightgoldenrodyellow",
  "lightgray",
  "lightgreen",
  "lightgrey",
  "lightpink",
  "lightsalmon",
  "lightseagreen",
  "lightskyblue",
  "lightslategray",
  "lightslategrey",
  "lightsteelblue",
  "lightyellow",
  "limegreen",
  "linen",
  "mediumaquamarine",
  "mediumblue",
  "mediumorchid",
  "mediumpurple",
  "mediumseagreen",
  "mediumslateblue",
  "mediumspringgreen",
  "mediumturquoise",
  "mediumvioletred",
  "midnightblue",
  "mintcream",
  "mistyrose",
  "moccasin",
  "navajowhite",
  "oldlace",
  "olivedrab",
  "orangered",
  "orchid",
  "palegoldenrod",
  "palegreen",
  "paleturquoise",
  "palevioletred",
  "papayawhip",
  "peachpuff",
  "peru",
  "pink",
  "plum",
  "powderblue",
  "rebeccapurple",
  "rosybrown",
  "royalblue",
  "saddlebrown",
  "salmon",
  "sandybrown",
  "seagreen",
  "seashell",
  "sienna",
  "skyblue",
  "slateblue",
  "slategray",
  "slategrey",
  "snow",
  "springgreen",
  "steelblue",
  "tan",
  "thistle",
  "tomato",
  "turquoise",
  "violet",
  "wheat",
  "whitesmoke",
  "yellowgreen",
]);

export type SafeTextAlign = "left" | "center" | "right" | "justify";
export type SafeVerticalAlign = "top" | "middle" | "bottom";
export type SafeMediaAlign = "left" | "center" | "right";

function cleanCssTokenInput(raw: unknown, maxLength = 128): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const cleaned = String(raw).replace(CONTROL_CHARS_RE, "").trim();
  if (!cleaned || cleaned.length > maxLength) return null;
  if (FORBIDDEN_CSS_TOKENS_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * 校验并归一化安全 CSS 颜色值（Hex / rgb(a) / hsl(a) / 标准命名色）。
 */
export function normalizeSafeCssColor(raw: unknown): string | null {
  const cleaned = cleanCssTokenInput(raw, 96);
  if (!cleaned) return null;

  if (HEX_COLOR_RE.test(cleaned) || RGB_FUNC_RE.test(cleaned) || HSL_FUNC_RE.test(cleaned)) {
    return cleaned;
  }

  if (/^[a-z]+$/i.test(cleaned) && SAFE_NAMED_COLORS.has(cleaned.toLowerCase())) {
    return cleaned;
  }

  return null;
}

/**
 * 校验字号（`font-size`）：要求显式排版单位并在合理区间内，拒绝 0/负值/超大遮挡值。
 */
export function normalizeSafeFontSize(raw: unknown): string | null {
  const cleaned = cleanCssTokenInput(raw, 32);
  if (!cleaned) return null;

  const match = /^(\d+(?:\.\d+)?)(px|pt|rem|em|%)$/i.exec(cleaned);
  if (!match) return null;

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(value)) return null;

  const inBounds =
    (unit === "px" && value >= 6 && value <= 160) ||
    (unit === "pt" && value >= 4.5 && value <= 120) ||
    ((unit === "rem" || unit === "em") && value >= 0.375 && value <= 10) ||
    (unit === "%" && value >= 25 && value <= 600);

  return inBounds ? `${match[1]}${unit}` : null;
}

/**
 * 校验行高（`line-height`）：支持 `normal`、无单位倍数（0.5–10）或受限长度/百分比。
 */
export function normalizeSafeLineHeight(raw: unknown): string | null {
  const cleaned = cleanCssTokenInput(raw, 32);
  if (!cleaned) return null;

  if (cleaned.toLowerCase() === "normal") return "normal";

  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    const ratio = Number(cleaned);
    return Number.isFinite(ratio) && ratio >= 0.5 && ratio <= 10 ? cleaned : null;
  }

  const match = /^(\d+(?:\.\d+)?)(px|pt|rem|em|%)$/i.exec(cleaned);
  if (!match) return null;

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(value)) return null;

  const inBounds =
    (unit === "px" && value >= 6 && value <= 300) ||
    (unit === "pt" && value >= 4.5 && value <= 225) ||
    ((unit === "rem" || unit === "em") && value >= 0.5 && value <= 15) ||
    (unit === "%" && value >= 50 && value <= 1000);

  return inBounds ? `${match[1]}${unit}` : null;
}

/**
 * 校验文本水平对齐（`text-align`）。
 */
export function normalizeSafeTextAlign(raw: unknown): SafeTextAlign | null {
  const cleaned = cleanCssTokenInput(raw, 16)?.toLowerCase();
  if (cleaned === "left" || cleaned === "center" || cleaned === "right" || cleaned === "justify") {
    return cleaned;
  }
  return null;
}

/**
 * 校验表格单元格垂直对齐（`vertical-align`：`top | middle | bottom`）。
 */
export function normalizeSafeVerticalAlign(raw: unknown): SafeVerticalAlign | null {
  const cleaned = cleanCssTokenInput(raw, 16)?.toLowerCase();
  if (cleaned === "top" || cleaned === "middle" || cleaned === "bottom") {
    return cleaned;
  }
  return null;
}

/**
 * 校验媒体块水平对齐（`left | center | right`）。
 */
export function normalizeSafeMediaAlign(raw: unknown): SafeMediaAlign | null {
  const cleaned = cleanCssTokenInput(raw, 16)?.toLowerCase();
  if (cleaned === "left" || cleaned === "center" || cleaned === "right") {
    return cleaned;
  }
  return null;
}

const UNQUOTED_FONT_NAME_RE = /^[a-zA-Z0-9\u4E00-\u9FFF _-]+$/;
const DOUBLE_QUOTED_FONT_NAME_RE = /^"[a-zA-Z0-9\u4E00-\u9FFF _-]+"$/;
const SINGLE_QUOTED_FONT_NAME_RE = /^'[a-zA-Z0-9\u4E00-\u9FFF _-]+'$/;

/**
 * 校验字体族列表（`font-family`）：允许 1–10 个逗号分隔的常规/中日韩字体名（可成对加引号）。
 */
export function normalizeSafeFontFamily(raw: unknown): string | null {
  const cleaned = cleanCssTokenInput(raw, 200);
  if (!cleaned) return null;

  const parts = cleaned
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 10) return null;

  for (const part of parts) {
    const valid =
      UNQUOTED_FONT_NAME_RE.test(part) ||
      DOUBLE_QUOTED_FONT_NAME_RE.test(part) ||
      SINGLE_QUOTED_FONT_NAME_RE.test(part);
    if (!valid) return null;
  }

  return parts.join(", ");
}

/**
 * 校验媒体像素尺寸属性（正整数 1..10000）。
 */
export function normalizeSafePixelDimension(raw: unknown, maxPx = 10000): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const rounded = Math.trunc(raw);
    return rounded >= 1 && rounded <= maxPx ? rounded : null;
  }
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(CONTROL_CHARS_RE, "").trim();
  if (!cleaned || FORBIDDEN_CSS_TOKENS_RE.test(cleaned)) return null;
  if (!/^\d+(?:\.\d+)?(?:px)?$/i.test(cleaned)) return null;
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= maxPx ? parsed : null;
}

/**
 * 校验盒模型尺寸 CSS 值（`auto`、`1..4096px` 或 `1..100%`）。
 */
export function normalizeSafeCssDimension(raw: unknown, maxPx = 4096): string | null {
  const cleaned = cleanCssTokenInput(raw, 32);
  if (!cleaned) return null;
  if (cleaned.toLowerCase() === "auto") return "auto";

  const match = /^(\d+(?:\.\d+)?)(px|%)$/i.exec(cleaned);
  if (!match) return null;

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(value)) return null;

  if (unit === "px" && value >= 1 && value <= maxPx) {
    return `${match[1]}px`;
  }
  if (unit === "%" && value >= 1 && value <= 100) {
    return `${match[1]}%`;
  }
  return null;
}

function normalizeSafeFontWeight(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (
    lower === "normal" ||
    lower === "bold" ||
    lower === "bolder" ||
    lower === "lighter" ||
    /^[1-9]00$/.test(lower)
  ) {
    return lower;
  }
  return null;
}

function normalizeSafeFontStyle(raw: string): string | null {
  const lower = raw.toLowerCase();
  return lower === "normal" || lower === "italic" || lower === "oblique" ? lower : null;
}

function normalizeSafeTextDecoration(raw: string): string | null {
  const tokens = raw.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 2) return null;
  if (tokens.length === 1 && tokens[0] === "none") return "none";
  const allowed = new Set(["underline", "line-through"]);
  if (tokens.every((token) => allowed.has(token))) {
    return [...new Set(tokens)].join(" ");
  }
  return null;
}

function normalizeSafeDisplay(raw: string): string | null {
  const lower = raw.toLowerCase();
  return lower === "block" || lower === "inline-block" || lower === "inline" ? lower : null;
}

function normalizeSafeAutoMargin(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (lower === "auto") return "auto";
  if (lower === "0" || lower === "0px") return "0";
  return null;
}

/**
 * 校验表格列宽数组 `colwidth`（每项必须为 1..4096 的有限正整数像素值）。
 */
export function normalizeSafeColwidthArray(raw: unknown, maxPx = 4096): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 64) return null;
  const normalized: number[] = [];
  for (const item of raw) {
    const px = normalizeSafePixelDimension(item, maxPx);
    if (px === null) return null;
    normalized.push(px);
  }
  return normalized;
}

/**
 * 校验 HTML `td[colwidth]` / `data-colwidth` 属性（逗号分隔的 1..4096 正整数像素序列）。
 */
export function normalizeSafeColwidthAttribute(raw: unknown, maxPx = 4096): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const text = String(raw).replace(CONTROL_CHARS_RE, "").trim();
  if (!text || text.length > 256 || FORBIDDEN_CSS_TOKENS_RE.test(text)) return null;
  const parts = text.split(",").map((p) => p.trim());
  const arr = normalizeSafeColwidthArray(parts, maxPx);
  return arr ? arr.join(",") : null;
}

/**
 * 使用 `Map` 存储属性校验器，彻底杜绝 `Object.prototype.constructor` / `toString` / `__proto__` 原型链命中。
 */
const INLINE_STYLE_VALIDATORS = new Map<string, (value: string) => string | null>([
  ["color", (v) => normalizeSafeCssColor(v)],
  ["background-color", (v) => normalizeSafeCssColor(v)],
  ["font-size", (v) => normalizeSafeFontSize(v)],
  ["line-height", (v) => normalizeSafeLineHeight(v)],
  ["text-align", (v) => normalizeSafeTextAlign(v)],
  ["vertical-align", (v) => normalizeSafeVerticalAlign(v)],
  ["font-family", (v) => normalizeSafeFontFamily(v)],
  ["font-weight", (v) => (cleanCssTokenInput(v, 16) ? normalizeSafeFontWeight(v.trim()) : null)],
  ["font-style", (v) => (cleanCssTokenInput(v, 16) ? normalizeSafeFontStyle(v.trim()) : null)],
  [
    "text-decoration",
    (v) => (cleanCssTokenInput(v, 32) ? normalizeSafeTextDecoration(v.trim()) : null),
  ],
  [
    "text-decoration-line",
    (v) => (cleanCssTokenInput(v, 32) ? normalizeSafeTextDecoration(v.trim()) : null),
  ],
  ["width", (v) => normalizeSafeCssDimension(v)],
  ["height", (v) => normalizeSafeCssDimension(v)],
  ["max-width", (v) => normalizeSafeCssDimension(v)],
  ["min-width", (v) => normalizeSafeCssDimension(v)],
  ["display", (v) => (cleanCssTokenInput(v, 24) ? normalizeSafeDisplay(v.trim()) : null)],
  ["margin-left", (v) => (cleanCssTokenInput(v, 16) ? normalizeSafeAutoMargin(v.trim()) : null)],
  ["margin-right", (v) => (cleanCssTokenInput(v, 16) ? normalizeSafeAutoMargin(v.trim()) : null)],
]);

/**
 * 引号与 CSS 注释双感知的 `style` 声明拆分器。
 *
 * 防御红队 Comment-Quote Desync（如 `constructor: /* ' * /; position: fixed; /* ' * /`）：
 * - 在引号外遇到 `/*` 或 `* /`、反斜杠 `\`、花括号 `{`/`}` 时直接返回空数组整条作废，
 *   因为合法富文本内联排版样式绝不需要 CSS 注释、转义字符或规则块，零容忍消除与浏览器 CSS 词法器的任何歧义。
 */
function splitStyleDeclarations(styleText: string): string[] {
  // 任何位置出现 CSS 注释边界、反斜杠转义或花括号一律整条 style 拒绝，彻底封死词法失步攻击面
  if (
    styleText.includes("/*") ||
    styleText.includes("*/") ||
    styleText.includes("\\") ||
    styleText.includes("{") ||
    styleText.includes("}")
  ) {
    return [];
  }

  const result: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < styleText.length; i += 1) {
    const ch = styleText[i];
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";") {
      if (current.trim()) result.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }

  // 引号未闭合则整条丢弃末尾残段
  if (!quote && current.trim()) {
    result.push(current.trim());
  }
  return result;
}

/**
 * 清洗 HTML 元素上的内联 `style` 属性：
 * - 仅保留排版/颜色/尺寸/对齐白名单属性；
 * - 剥离 `position`、`z-index`、`inset`、`url(...)`、`var(...)`、`--*`、`!important`、CSS 注释与超大遮挡尺寸；
 * - 无合法声明时返回 `null`（调用方移除 `style` 属性）。
 */
export function sanitizeInlineStyleAttribute(rawStyle: unknown): string | null {
  if (typeof rawStyle !== "string") return null;
  const cleaned = rawStyle.replace(CONTROL_CHARS_RE, "").trim();
  if (!cleaned || cleaned.length > 2048) return null;

  const declarations = splitStyleDeclarations(cleaned);
  if (declarations.length === 0) return null;

  const safeMap = new Map<string, string>();

  for (const decl of declarations) {
    const colonIndex = decl.indexOf(":");
    if (colonIndex <= 0) continue;
    const prop = decl.slice(0, colonIndex).trim().toLowerCase();
    const rawVal = decl.slice(colonIndex + 1).trim();
    const validator = INLINE_STYLE_VALIDATORS.get(prop);
    if (!validator) continue;
    const safeVal = validator(rawVal);
    if (typeof safeVal === "string" && safeVal.length > 0) {
      safeMap.set(prop, safeVal);
    }
  }

  if (safeMap.size === 0) return null;
  return [...safeMap.entries()].map(([prop, val]) => `${prop}: ${val}`).join("; ");
}
