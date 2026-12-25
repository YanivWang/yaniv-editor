import type {
  GalleryImage,
  MediaUploadHandler,
  MentionItem,
  YanivEditorAiConfig,
  YanivEditorProps,
} from "@yanivjs/yaniv-editor";

type TemplateItem = NonNullable<YanivEditorProps["customTemplates"]>[number];

export interface DemoIntegrationFlags {
  customUpload: boolean;
  galleryImages: boolean;
  customTemplates: boolean;
  aiConfig: boolean;
}

export const DEFAULT_INTEGRATION_FLAGS: DemoIntegrationFlags = {
  customUpload: false,
  galleryImages: false,
  customTemplates: false,
  aiConfig: false,
};

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** 模拟接入方上传到 CDN：延迟后返回 Object URL */
export const demoUploadImage: MediaUploadHandler = async (file) => {
  await delay(400);
  return URL.createObjectURL(file);
};

export const demoUploadVideo: MediaUploadHandler = async (file) => {
  await delay(600);
  return URL.createObjectURL(file);
};

/** 外部图库数据源（合法 PNG DataURL，绕开安全策略对 data:image/svg+xml 的拦截） */
export const DEMO_GALLERY_IMAGES: GalleryImage[] = [
  {
    src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAIAAAAy3EnLAAAA3ElEQVR4nIXOVxLBUBhA4X8Feu+9Rq8bJiQhBEGwIOk9Ho0r7/f9zDcHAqt3cC2GSTFCSrGNFN/KCUpO0UqaVrKMmtup+b1WZLUSq1cOevVoQGgtRkgx+kulBCUnKTlNKxlGQala2GslViv/Ur3GGXXOgOjGh5MIzjA+XEBw+eDDdc5onMzW2QTsQw2lzZPZPludiwXYhyaCOxery1sEbwP24Q8TvN272oObA9iHLkr7V2d4c0Z3F7APfQSP7s5YcCeCC9iHPzwR3OnDmz89wD6MUTp7eIvnZ/n6fAFsnxrwH3QS4QAAAABJRU5ErkJggg==",
    alt: "演示图 A",
    width: 320,
    height: 200,
  },
  {
    src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAIAAAAy3EnLAAAA8ElEQVR4nIXOx1ICURBA0f5QVEAlZwkDgmLYUYhgJIgCKoiCgBmV8qvmdfebhTUz7N/+1K0LJYdeXtEra/qxU9Rc4nRdnG+Ii01R92LTh1d+bAfxJoTdMN1G6T5GcLRq0qpLnLjFmU092PBhy4/tgEk7YepF6C5G/TgNEgRVp0nt8KVHNOxwAK+D2AlhL7IMDxI03KLHJIPyoR+nB4uOUjzOMCgfhkl+SvE4zRONp1kG5cMozc8Znmo8y/HrtgTlw0TjWdakb3n5UZCgfHjJLennjpwXJSgf3vMW3ZXfRfm7b4Dy4cuiP3vG4sD4OzT+Ad6oSSKK6i6IAAAAAElFTkSuQmCC",
    alt: "演示图 B",
    width: 320,
    height: 200,
  },
  {
    src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAIAAAAy3EnLAAAA7klEQVR4nIXO7XaBcBzA8d8lbOZ5nsc0Gnm4QaRSW3pSdimzREKUErshJ53j7f/993zOF55+B8+LYexvFNdHCZ1MLscpg0qv6OyafjWZ3GaSt9iCxZW2XHn3Vdl/Q2wxfAnrR0pl1nTWZHLmJL9hCxZb3HKle/pm81Wbh7hOJpZk0hinDSoTwkwEP9IIrtp87TB9PwqAfAjhMJ3WjwLmiIB8iGDMET9cqXGSAPlQdwTMFRuu1DzJuKcA8uEOy7gnf/pK6zwD5EPTk3Ffafmz9lklAhWQDxFMBGrnonWvc0A+tAOVCLTuRetd5/3/nxu9m+khoROuwgAAAABJRU5ErkJggg==",
    alt: "演示图 C",
    width: 320,
    height: 200,
  },
];

/** nameKey/descKey 直写中文；示例不做 i18n，库内 t() 找不到键时会原样显示 */
export const DEMO_CUSTOM_TEMPLATES: TemplateItem[] = [
  {
    key: "demo-product-brief",
    nameKey: "产品简报（演示）",
    descKey: "集成方 customTemplates 注入的示例模板",
    content: `
<h2>产品简报</h2>
<p><strong>版本：</strong>演示注入模板</p>
<h3>背景</h3>
<p></p>
<h3>目标用户</h3>
<ul><li><p></p></li></ul>
<h3>核心功能</h3>
<ol><li><p></p></li></ol>
`,
  },
];

/**
 * 集成方托管 AI：不写 localStorage，默认隐藏「AI 设置」。
 * 无 apiKey 时若构建启用 VITE_AI_DEMO_MODE 则走演示流。
 */
/** 演示侧显式注入的 `@` 提及候选列表（库核心已移除硬编码占位假数据回退） */
export const DEMO_MENTION_ITEMS: MentionItem[] = [
  { id: "page-home", label: "首页", href: "#home", type: "page" },
  { id: "page-docs", label: "文档", href: "#docs", type: "page" },
  { id: "page-roadmap", label: "路线图", href: "#roadmap", type: "page" },
  { id: "user-architect", label: "架构组", href: "#team-arch", type: "user" },
  { id: "user-pm", label: "产品负责人", href: "#team-pm", type: "user" },
];

export const DEMO_HOST_AI_CONFIG: YanivEditorAiConfig = {
  provider: "openai",
  enabled: true,
  storageMode: "memory",
  model: "gpt-4o-mini",
  showSettings: false,
};

export function integrationKey(flags: DemoIntegrationFlags): string {
  return (
    [
      flags.customUpload ? "u" : "",
      flags.galleryImages ? "g" : "",
      flags.customTemplates ? "t" : "",
      flags.aiConfig ? "a" : "",
    ].join("") || "none"
  );
}

export function buildActivePropsSnippet(flags: DemoIntegrationFlags): string {
  const lines = ["<YanivEditor", '  preset="full"', "  ..."];
  if (flags.customUpload) {
    lines.push('  :upload-image="uploadImage"', '  :upload-video="uploadVideo"');
  }
  if (flags.galleryImages) {
    lines.push('  :gallery-images="galleryImages"');
  }
  if (flags.customTemplates) {
    lines.push('  :custom-templates="customTemplates"');
  }
  if (flags.aiConfig) {
    lines.push("  :ai-config=\"{ provider: 'openai', enabled: true, ... }\"");
  }
  lines.push("/>");
  return lines.join("\n");
}
