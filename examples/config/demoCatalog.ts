export interface DemoEntry {
  id: string;
  title: string;
  description: string;
  routeName:
    | "full-editor"
    | "inline-editor"
    | "inline-compose"
    | "multi-instance"
    | "ecommerce-detail"
    | "forum-comments";
  tags: string[];
  highlights: string[];
}

export const DEMO_ENTRIES: DemoEntry[] = [
  {
    id: "full-editor",
    title: "完整编辑器",
    description:
      "YanivEditor 文档级接入：可切换 preset、外观、颜色与预览模式，体验表格、AI、块编辑等完整能力。",
    routeName: "full-editor",
    tags: ["YanivEditor", "preset", "appearance"],
    highlights: [
      "preset / features 覆盖 / 预览 / 四套外观",
      "集成 API + Custom 外观 custom-appearance-vars",
      "全量工具栏与块编辑能力指引",
    ],
  },
  {
    id: "inline-editor",
    title: "行内编辑器",
    description: "YanivInlineEditor 开箱即用：toolbar 与扩展自动同步，适合评论框、私信等轻量场景。",
    routeName: "inline-editor",
    tags: ["YanivInlineEditor", "toolbar"],
    highlights: [
      "toolbar 全项开关 + 编辑/预览",
      "v-model:content、placeholder",
      "对齐 / 链接 / 代码块 / 清除格式 / 字体",
    ],
  },
  {
    id: "inline-compose",
    title: "行内自行拼装",
    description:
      "YanivInlineEditor #toolbar 插槽：按需挂载 UndoRedo、标题、格式、列表等工具栏组件，扩展仍与 toolbar 同步。",
    routeName: "inline-compose",
    tags: ["YanivInlineEditor", "#toolbar"],
    highlights: [
      "#toolbar 插槽按需挂载工具栏组件",
      "toolbar 开关驱动扩展注册，与开箱即用页一致",
      "编辑/预览与行内编辑器能力对齐",
    ],
  },
  {
    id: "multi-instance",
    title: "多实例隔离",
    description:
      "同页并排两个 YanivEditor，分别切换 locale / appearance / colorMode，验证实例级 i18n 与外观互不影响。",
    routeName: "multi-instance",
    tags: ["locale", "appearance", "isolation"],
    highlights: [
      "A 中文 + 亮色 Custom，B English + 暗色 Custom",
      "实时探测 data-color-mode 与 --ye-primary",
      "架构验收：scoped locale + useEditorAppearance 实例 Map",
    ],
  },
  {
    id: "ecommerce-detail",
    title: "电商商品详情工作台",
    description:
      "左栏商家受控 YanivEditor 实时编辑商品图文、规格表、公式与折叠售后说明；右栏切换零内核 YanivContentView 与 toPortableHtml 跨端导出诊断。",
    routeName: "ecommerce-detail",
    tags: ["YanivEditor", "YanivContentView", "toPortableHtml"],
    highlights: [
      '受控 v-model:content（doc.eq 零光标跳变 + "" 清空）',
      "零编辑器内核买家端商详静态视图（Shadcn 明暗同步）",
      "web-portable / wechat-mp 便携 HTML 预览与 warnings 损失诊断",
    ],
  },
  {
    id: "forum-comments",
    title: "开发者社区 120 评压测",
    description:
      "零内核主帖 + 120 条混合复杂块（代码块、KaTeX 公式、Toggle、Callout、Mention、脏输入清洗）静态评论压测，配合唯一 1 个按需分包 Inline 回帖框。",
    routeName: "forum-comments",
    tags: ["120 Comments", "YanivContentView", "YanivInlineEditor"],
    highlights: [
      "121 个零内核 .yaniv-prose 容器同页仅 1 个 ProseMirror 实例",
      "Emoji 二维漫游 + @Mention 实例级隔离 + 500 字素簇守卫",
      "发帖实时上屏、原生 <details> 折叠与边界安全清洗实证",
    ],
  },
];

export function getDemoEntry(id: DemoEntry["id"]): DemoEntry | undefined {
  return DEMO_ENTRIES.find((e) => e.id === id);
}
