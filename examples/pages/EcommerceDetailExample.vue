<template>
  <div class="demo-page ecommerce-demo">
    <header class="ecommerce-demo__topbar">
      <div class="ecommerce-demo__title-group">
        <RouterLink class="demo-subnav__back" :to="{ name: 'home' }">← 示例总览</RouterLink>
        <div>
          <h1 class="ecommerce-demo__title">电商商品详情工作台（商家 CMS ⇄ 买家零内核展示）</h1>
          <p class="ecommerce-demo__subtitle">
            写端受控 <code>YanivEditor</code>（<code>doc.eq</code> 零光标跳变）实时产出规范展示
            HTML；读端 <code>YanivContentView</code> 零编辑器内核同构渲染，并支持带损失诊断的
            <code>toPortableHtml</code> 跨端便携导出。
          </p>
        </div>
      </div>

      <div class="ecommerce-demo__actions">
        <div class="ecommerce-demo__control-pill">
          <span class="ecommerce-demo__control-label">外观：</span>
          <button
            v-for="skin in APPEARANCE_OPTIONS"
            :key="skin.value"
            type="button"
            class="ecommerce-demo__chip"
            :class="{ 'is-active': appearance === skin.value }"
            :data-testid="`ecom-appearance-${skin.value}`"
            @click="appearance = skin.value"
          >
            {{ skin.label }}
          </button>
        </div>

        <button
          type="button"
          class="ecommerce-demo__btn"
          data-testid="ecom-toggle-theme"
          @click="colorMode = colorMode === 'light' ? 'dark' : 'light'"
        >
          {{ colorMode === "light" ? "🌙 切换暗色" : "☀️ 切换亮色" }}
        </button>
        <button
          type="button"
          class="ecommerce-demo__btn"
          data-testid="ecom-reset-template"
          @click="resetToSample"
        >
          恢复商品模板
        </button>
        <button
          type="button"
          class="ecommerce-demo__btn ecommerce-demo__btn--danger"
          data-testid="ecom-clear-content"
          @click="detailHtml = ''"
        >
          清空详情 ("")
        </button>
      </div>
    </header>

    <div
      class="ecommerce-demo__workbench"
      :class="{ 'is-shadcn-dark': colorMode === 'dark' }"
      :data-color-mode="colorMode"
      :style="shadcnHostVars"
    >
      <!-- 左侧：商家 CMS 受控富文本编辑区 -->
      <section
        class="ecommerce-demo__pane ecommerce-demo__pane--editor"
        aria-label="商家商品详情编辑区"
      >
        <div class="ecommerce-demo__pane-header">
          <span class="ecommerce-demo__badge ecommerce-demo__badge--cms">CMS 写端</span>
          <span class="ecommerce-demo__pane-title">
            受控 <code>&lt;YanivEditor preset="notion" content-format="html"&gt;</code>
          </span>
          <span class="ecommerce-demo__stat" data-testid="ecom-char-count">
            字素计数：{{ currentGraphemes }} / 2000
          </span>
        </div>

        <div class="ecommerce-demo__editor-shell">
          <YanivEditor
            ref="editorRef"
            v-model:content="detailHtml"
            content-format="html"
            preset="notion"
            :appearance="appearance"
            :color-mode="colorMode"
            :max-length="2000"
            :mention-items="PRODUCT_MENTION_ITEMS"
            :upload-image="mockProductImageUpload"
            placeholder="输入商品核心卖点、规格参数表或输入 / 插入提示块与折叠售后说明..."
          />
        </div>
      </section>

      <!-- 右侧：买家端零内核静态视图 & 便携 HTML 预览 + 损失诊断 -->
      <section
        class="ecommerce-demo__pane ecommerce-demo__pane--preview"
        aria-label="买家端多渠道预览区"
      >
        <div class="ecommerce-demo__pane-header">
          <div class="ecommerce-demo__tabs" role="tablist" aria-label="预览渠道切换">
            <button
              type="button"
              role="tab"
              class="ecommerce-demo__tab"
              :class="{ 'is-active': activeTab === 'buyer-static' }"
              :aria-selected="activeTab === 'buyer-static'"
              data-testid="ecom-tab-static"
              @click="activeTab = 'buyer-static'"
            >
              买家端零内核视图 (&lt;YanivContentView&gt;)
            </button>
            <button
              type="button"
              role="tab"
              class="ecommerce-demo__tab"
              :class="{ 'is-active': activeTab === 'web-portable' }"
              :aria-selected="activeTab === 'web-portable'"
              data-testid="ecom-tab-web-portable"
              @click="activeTab = 'web-portable'"
            >
              便携 HTML 预览 (web-portable)
            </button>
            <button
              type="button"
              role="tab"
              class="ecommerce-demo__tab"
              :class="{ 'is-active': activeTab === 'wechat-mp' }"
              :aria-selected="activeTab === 'wechat-mp'"
              data-testid="ecom-tab-wechat-mp"
              @click="activeTab = 'wechat-mp'"
            >
              便携 HTML 预览 (wechat-mp)
            </button>
          </div>
        </div>

        <div class="ecommerce-demo__preview-scroll">
          <!-- Tab 1：同构零内核静态展示 -->
          <template v-if="activeTab === 'buyer-static'">
            <div class="ecommerce-demo__notice">
              <strong>零编辑器内核架构：</strong>
              下方区域由独立子包 <code>@yanivjs/yaniv-editor/content</code> 渲染（0 ProseMirror / 0
              Tiptap 运行时开销），适合高并发 SSR 买家商详页直出与零告警水合。
            </div>
            <div class="ecommerce-demo__product-card" data-testid="ecom-static-preview">
              <YanivContentView
                :content="detailHtml"
                :appearance="appearance"
                :color-mode="colorMode"
                heading-id-prefix="ye-ecom-"
              />
            </div>
          </template>

          <!-- Tab 2 & Tab 3：便携 HTML 预览与有损降级诊断 -->
          <template v-else>
            <div class="ecommerce-demo__notice ecommerce-demo__notice--warn">
              <strong>便携 HTML 预览声明：</strong>
              以下为 <code>toPortableHtml({ target: "{{ activeTab }}" })</code> 产出的静态内联样式
              HTML 网页预览（非客户端宿主真机运行时模拟器）。便携输出仅供跨端投递展示，
              <strong>严禁回写覆盖 CMS 规范编辑源</strong>。
            </div>

            <div class="ecommerce-demo__diagnostics" data-testid="ecom-portable-warnings">
              <div class="ecommerce-demo__diagnostics-title">
                跨端转换损失诊断（warnings: {{ activePortableResult.warnings.length }} 项）
              </div>
              <ul
                v-if="activePortableResult.warnings.length > 0"
                class="ecommerce-demo__warning-list"
              >
                <li
                  v-for="(warn, idx) in activePortableResult.warnings"
                  :key="`${warn.code}-${idx}`"
                  :data-warning-code="warn.code"
                >
                  <code>{{ warn.code }}</code>
                  <span>{{ warn.message }}（涉及 {{ warn.count }} 处）</span>
                </li>
              </ul>
              <p v-else class="ecommerce-demo__diagnostics-clean">
                当前文档在该目标 Profile 下无结构降级损失。
              </p>
            </div>

            <div
              class="ecommerce-demo__portable-box"
              data-testid="ecom-portable-rendered"
              v-html="activePortableResult.html"
            />

            <details class="ecommerce-demo__source-fold">
              <summary>查看便携 HTML 源码（{{ activePortableResult.html.length }} 字符）</summary>
              <pre class="ecommerce-demo__source-code">{{ activePortableResult.html }}</pre>
            </details>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import "@yanivjs/yaniv-editor/style.css";
import "@yanivjs/yaniv-editor/content.css";
import "katex/dist/katex.min.css";

import { computed, ref } from "vue";
import { RouterLink } from "vue-router";

import {
  YanivEditor,
  countGraphemes,
  type EditorAppearance,
  type EditorColorMode,
  type MentionItem,
  type YanivEditorExpose,
} from "@yanivjs/yaniv-editor";
import { YanivContentView, toPortableHtml } from "@yanivjs/yaniv-editor/content";

// 1x1 安全离线 PNG 占位海报（通过 normalizeSafeMediaUrl 白名单，零外网依赖）
const SAFE_PRODUCT_BANNER_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAADklEQVR42mNk+M9QzwAEAAmGAYcf+y8AAAAASUVORK5CYII=";

const SAMPLE_ECOMMERCE_HTML = [
  "<h1>AeroPulse Pro 无线降噪耳机（2026 旗舰版）</h1>",
  '<p>搭载双核自研自适应声学引擎，支持 <strong>48dB 深度宽频主动降噪</strong> 与无损空间音频，单次续航长达 <code>38h</code>。关联系列：<span data-type="mention" data-id="sku-case" data-label="磁吸快充收纳盒" data-mention-type="page" class="mention-pill">@磁吸快充收纳盒</span></p>',
  `<p><img src="${SAFE_PRODUCT_BANNER_PNG}" alt="AeroPulse Pro 产品横幅" width="320" height="120" data-align="center"></p>`,
  '<div data-type="callout" data-icon="🚚" data-color="blue"><p><strong>全球极速仓配保障</strong></p><p>工作日 16:00 前下单当日闪电出库，支持 30 天无理由免费试听与顺丰上门换新。</p></div>',
  "<h2>核心技术规格对比</h2>",
  '<table><tbody><tr><th colspan="1" rowspan="1"><p>规格项</p></th><th colspan="1" rowspan="1"><p>AeroPulse Pro</p></th><th colspan="1" rowspan="1"><p>标准版</p></th></tr><tr><td colspan="1" rowspan="1"><p>降噪深度与频宽</p></td><td colspan="1" rowspan="1"><p>48dB / 4500Hz 超宽频</p></td><td colspan="1" rowspan="1"><p>35dB / 2500Hz</p></td></tr><tr><td colspan="1" rowspan="1"><p>蓝牙音频编解码</p></td><td colspan="1" rowspan="1"><p>LDAC / aptX Lossless / AAC</p></td><td colspan="1" rowspan="1"><p>AAC / SBC</p></td></tr><tr><td colspan="1" rowspan="1"><p>快充效率</p></td><td colspan="1" rowspan="1"><p>充电 5 分钟畅听 4 小时</p></td><td colspan="1" rowspan="1"><p>充电 10 分钟畅听 2 小时</p></td></tr></tbody></table>',
  "<h2>声学频响曲线模型</h2>",
  '<p>自适应耳道补偿滤波传递函数：<span data-type="math" data-latex="H(z) = \\frac{b_0 + b_1 z^{-1}}{1 + a_1 z^{-1}}" data-block="false"></span>，实时采样率 <code>96kHz / 24bit</code>。</p>',
  '<div data-type="toggle" data-open="true"><p><strong>售后保修与退换货细则（点击可折叠）</strong></p><p>1. 整机及充电仓享 24 个月官方联保；2. 耳塞硅胶配件享首次免费补发服务。</p></div>',
  '<div data-type="embed" data-url="https://example.com/reviews/aeropulse-pro-lab-test" data-title="AudioLab 2026 年度旗舰降噪耳机盲测报告" data-provider="generic"></div>',
].join("");

const PRODUCT_MENTION_ITEMS: MentionItem[] = [
  { id: "sku-case", label: "磁吸快充收纳盒", href: "https://example.com/sku/case", type: "page" },
  { id: "sku-cable", label: "镀银无损音频线", href: "https://example.com/sku/cable", type: "page" },
  { id: "pm-lin", label: "声学产品经理 Lin", type: "user" },
];

const APPEARANCE_OPTIONS: ReadonlyArray<{ label: string; value: EditorAppearance }> = [
  { label: "Shadcn", value: "shadcn" },
  { label: "Default", value: "default" },
  { label: "Notion", value: "notion" },
];

const editorRef = ref<YanivEditorExpose | null>(null);
const detailHtml = ref<string>(SAMPLE_ECOMMERCE_HTML);
const appearance = ref<EditorAppearance>("shadcn");
const colorMode = ref<EditorColorMode>("light");
const activeTab = ref<"buyer-static" | "web-portable" | "wechat-mp">("buyer-static");

const shadcnHostVars = computed(() =>
  colorMode.value === "dark"
    ? {
        "--background": "#09090b",
        "--foreground": "#fafafa",
        "--card": "#18181b",
        "--card-foreground": "#fafafa",
        "--popover": "#18181b",
        "--popover-foreground": "#fafafa",
        "--primary": "#38bdf8",
        "--primary-foreground": "#082f49",
        "--muted": "#27272a",
        "--muted-foreground": "#a1a1aa",
        "--accent": "#27272a",
        "--accent-foreground": "#fafafa",
        "--border": "#27272a",
        "--ring": "#38bdf8",
      }
    : {
        "--background": "#ffffff",
        "--foreground": "#09090b",
        "--card": "#ffffff",
        "--card-foreground": "#09090b",
        "--popover": "#ffffff",
        "--popover-foreground": "#09090b",
        "--primary": "#0284c7",
        "--primary-foreground": "#f8fafc",
        "--muted": "#f4f4f5",
        "--muted-foreground": "#71717a",
        "--accent": "#f4f4f5",
        "--accent-foreground": "#18181b",
        "--border": "#e4e4e7",
        "--ring": "#0284c7",
      },
);

const currentGraphemes = computed(() => {
  const liveCount = editorRef.value?.getCharacterCount();
  if (typeof liveCount === "number" && detailHtml.value !== "") {
    return liveCount;
  }
  const plain = detailHtml.value.replace(/<[^>]+>/g, "");
  return countGraphemes(plain);
});

const activePortableResult = computed(() => {
  const target = activeTab.value === "wechat-mp" ? "wechat-mp" : "web-portable";
  return toPortableHtml(detailHtml.value, {
    target,
    headingIdPrefix: "ye-port-",
  });
});

function resetToSample(): void {
  detailHtml.value = SAMPLE_ECOMMERCE_HTML;
}

async function mockProductImageUpload(_file: File): Promise<string> {
  return SAFE_PRODUCT_BANNER_PNG;
}
</script>

<style scoped>
.ecommerce-demo {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: #f1f5f9;
}

.ecommerce-demo__topbar {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 12px 20px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  background: #fff;
  border-bottom: 1px solid #e2e8f0;
}

.ecommerce-demo__title-group {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}

.ecommerce-demo__title {
  font-size: 17px;
  font-weight: 700;
  color: #0f172a;
}

.ecommerce-demo__subtitle {
  margin-top: 3px;
  font-size: 13px;
  color: #64748b;
}

.ecommerce-demo__subtitle code {
  padding: 1px 5px;
  font-size: 12px;
  color: #0369a1;
  background: #f0f9ff;
  border-radius: 4px;
}

.ecommerce-demo__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.ecommerce-demo__control-pill {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 3px 6px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
}

.ecommerce-demo__control-label {
  font-size: 12px;
  color: #64748b;
}

.ecommerce-demo__chip {
  padding: 3px 8px;
  font-size: 12px;
  color: #475569;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 5px;
}

.ecommerce-demo__chip.is-active {
  font-weight: 600;
  color: #0284c7;
  background: #e0f2fe;
}

.ecommerce-demo__btn {
  padding: 6px 12px;
  font-size: 13px;
  font-weight: 500;
  color: #334155;
  cursor: pointer;
  background: #fff;
  border: 1px solid #cbd5e1;
  border-radius: 7px;
}

.ecommerce-demo__btn:hover {
  background: #f8fafc;
}

.ecommerce-demo__btn--danger {
  color: #b91c1c;
  border-color: #fecaca;
}

.ecommerce-demo__btn--danger:hover {
  background: #fef2f2;
}

.ecommerce-demo__workbench {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
  min-height: 0;
  padding: 12px;
}

.ecommerce-demo__pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
}

.ecommerce-demo__workbench.is-shadcn-dark .ecommerce-demo__pane {
  color: #f4f4f5;
  background: #18181b;
  border-color: #27272a;
}

.ecommerce-demo__pane-header {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 10px 14px;
  border-bottom: 1px solid #e2e8f0;
}

.ecommerce-demo__workbench.is-shadcn-dark .ecommerce-demo__pane-header {
  border-bottom-color: #27272a;
}

.ecommerce-demo__badge {
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 700;
  border-radius: 999px;
}

.ecommerce-demo__badge--cms {
  color: #0369a1;
  background: #e0f2fe;
}

.ecommerce-demo__pane-title {
  flex: 1;
  font-size: 13px;
  font-weight: 600;
}

.ecommerce-demo__stat {
  font-size: 12px;
  color: #64748b;
}

.ecommerce-demo__editor-shell {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.ecommerce-demo__editor-shell :deep(.yaniv-editor) {
  flex: 1;
  min-height: 0;
}

.ecommerce-demo__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ecommerce-demo__tab {
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 500;
  color: #64748b;
  cursor: pointer;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
}

.ecommerce-demo__tab.is-active {
  font-weight: 600;
  color: #0284c7;
  background: #e0f2fe;
  border-color: #bae6fd;
}

.ecommerce-demo__preview-scroll {
  flex: 1;
  min-height: 0;
  padding: 16px;
  overflow-y: auto;
}

.ecommerce-demo__notice {
  padding: 10px 12px;
  margin-bottom: 14px;
  font-size: 12px;
  line-height: 1.5;
  color: #0c4a6e;
  background: #f0f9ff;
  border: 1px solid #bae6fd;
  border-radius: 8px;
}

.ecommerce-demo__notice--warn {
  color: #78350f;
  background: #fffbeb;
  border-color: #fde68a;
}

.ecommerce-demo__product-card {
  padding: 18px 20px;
  border: 1px solid rgb(148 163 184 / 25%);
  border-radius: 8px;
}

.ecommerce-demo__diagnostics {
  padding: 10px 12px;
  margin-bottom: 14px;
  font-size: 12px;
  background: rgb(148 163 184 / 10%);
  border: 1px solid rgb(148 163 184 / 28%);
  border-radius: 8px;
}

.ecommerce-demo__diagnostics-title {
  margin-bottom: 6px;
  font-weight: 600;
}

.ecommerce-demo__warning-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 18px;
  margin: 0;
}

.ecommerce-demo__warning-list code {
  padding: 1px 5px;
  margin-right: 6px;
  font-size: 11px;
  color: #9a3412;
  background: #ffedd5;
  border-radius: 4px;
}

.ecommerce-demo__diagnostics-clean {
  color: #15803d;
}

.ecommerce-demo__portable-box {
  padding: 16px;
  color: #1e293b;
  background: #fff;
  border: 1px dashed #cbd5e1;
  border-radius: 8px;
}

.ecommerce-demo__source-fold {
  margin-top: 12px;
  font-size: 12px;
}

.ecommerce-demo__source-fold summary {
  font-weight: 500;
  color: #0284c7;
  cursor: pointer;
}

.ecommerce-demo__source-code {
  max-height: 220px;
  padding: 10px;
  margin-top: 8px;
  overflow: auto;
  font-size: 11px;
  line-height: 1.45;
  color: #e2e8f0;
  word-break: break-all;
  white-space: pre-wrap;
  background: #0f172a;
  border-radius: 6px;
}
</style>
