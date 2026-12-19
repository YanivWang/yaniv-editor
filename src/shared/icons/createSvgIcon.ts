import { h, type FunctionalComponent, type SVGAttributes } from "vue";

export type SvgNodeDef = readonly [tag: string, attrs: Readonly<Record<string, string | number>>];

export interface CreateSvgIconOptions {
  /** 实心填充模式（默认线框 stroke="currentColor"） */
  filled?: boolean;
  /** 默认携带旋转动画（如 LoadingOutlined） */
  spin?: boolean;
  /** 自定义 viewBox（默认 "0 0 24 24"） */
  viewBox?: string;
}

export interface YeIconProps extends /* @vue-ignore */ SVGAttributes {
  spin?: boolean;
  ariaLabel?: string;
}

function toKebabCase(name: string): string {
  return name
    .replace(/Outlined$|Filled$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}

/**
 * 创建无状态纯函数式 SVG 图标组件。
 * 每个图标独立存放在各自单文件中，确保 Rollup/Vite 按 chunk 精确 Tree-shake。
 */
export function createSvgIcon(
  displayName: string,
  nodes: ReadonlyArray<SvgNodeDef>,
  options?: CreateSvgIconOptions,
): FunctionalComponent<YeIconProps> {
  const iconSlug = toKebabCase(displayName);
  const isFilled = options?.filled === true;
  const defaultSpin = options?.spin === true;
  const viewBox = options?.viewBox ?? "0 0 24 24";

  const Icon: FunctionalComponent<YeIconProps> = (props, { attrs }) => {
    const rawAriaLabel =
      props.ariaLabel ??
      (typeof attrs["aria-label"] === "string" ? attrs["aria-label"] : undefined);
    const hasLabel = Boolean(rawAriaLabel && rawAriaLabel.trim().length > 0);
    const spinning = props.spin ?? defaultSpin;

    const { class: attrClass, "aria-label": _ignoredAria, ...restAttrs } = attrs;

    return h(
      "svg",
      {
        ...restAttrs,
        xmlns: "http://www.w3.org/2000/svg",
        viewBox,
        width: restAttrs.width ?? "1em",
        height: restAttrs.height ?? "1em",
        fill: isFilled ? "currentColor" : "none",
        stroke: isFilled ? "none" : "currentColor",
        "stroke-width": isFilled ? undefined : (restAttrs["stroke-width"] ?? 2),
        "stroke-linecap": isFilled ? undefined : "round",
        "stroke-linejoin": isFilled ? undefined : "round",
        focusable: "false",
        role: hasLabel ? "img" : undefined,
        "aria-label": hasLabel ? rawAriaLabel : undefined,
        "aria-hidden": hasLabel ? undefined : "true",
        "data-icon": iconSlug,
        class: ["ye-icon", spinning ? "ye-icon--spin" : undefined, attrClass],
      },
      nodes.map(([tag, nodeAttrs], index) => h(tag, { key: index, ...nodeAttrs })),
    );
  };

  Icon.displayName = displayName;
  Icon.props = {
    spin: { type: Boolean, required: false, default: undefined },
    ariaLabel: { type: String, required: false, default: undefined },
  };
  Icon.inheritAttrs = false;

  return Icon;
}
