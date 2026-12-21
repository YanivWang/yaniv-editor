<template>
  <div
    class="demo-page forum-demo"
    :class="{ 'is-dark': colorMode === 'dark' }"
    :data-color-mode="colorMode"
  >
    <header class="forum-demo__topbar">
      <div class="forum-demo__title-group">
        <RouterLink class="demo-subnav__back" :to="{ name: 'home' }">← 示例总览</RouterLink>
        <div>
          <h1 class="forum-demo__title">开发者社区主帖 + 120 条复杂富文本评论压测</h1>
          <p class="forum-demo__subtitle">
            全页 {{ comments.length + 1 }} 处富文本展示区 100% 采用零内核
            <code>&lt;YanivContentView&gt;</code>，仅回帖输入框挂载唯一 1 个按需分包的
            <code>&lt;YanivInlineEditor&gt;</code> 实例。
          </p>
        </div>
      </div>

      <div class="forum-demo__telemetry" data-testid="forum-telemetry">
        <span class="forum-demo__metric" data-testid="forum-comment-count">
          静态评论楼层：<strong>{{ comments.length }}</strong> 条
        </span>
        <span class="forum-demo__metric">
          零内核展示容器：<strong>{{ comments.length + 1 }}</strong> 个
        </span>
        <span class="forum-demo__metric forum-demo__metric--accent">
          活跃编辑器内核：<strong>1</strong> 个
        </span>
        <button
          type="button"
          class="forum-demo__theme-btn"
          data-testid="forum-toggle-theme"
          @click="colorMode = colorMode === 'light' ? 'dark' : 'light'"
        >
          {{ colorMode === "light" ? "🌙 暗色模式" : "☀️ 亮色模式" }}
        </button>
      </div>
    </header>

    <main class="forum-demo__scroll" data-testid="forum-feed-scroll">
      <div class="forum-demo__container" :style="shadcnVars">
        <!-- 1. 社区技术主帖（零内核静态渲染） -->
        <article class="forum-demo__topic-card" data-testid="forum-main-topic">
          <div class="forum-demo__topic-meta">
            <span class="forum-demo__topic-tag">架构演进 · RFC #402</span>
            <span>发起人：@Yaniv 核心团队 · 同构 HAST 渲染架构讨论</span>
          </div>
          <YanivContentView
            :content="MAIN_TOPIC_HTML"
            appearance="shadcn"
            :color-mode="colorMode"
            heading-id-prefix="ye-topic-"
          />
        </article>

        <!-- 2. 社区互动回帖框（唯一 1 个轻量 Inline 编辑器实例，开启 emoji / mention / image / codeBlock / maxLength） -->
        <section class="forum-demo__composer-card" aria-label="发表技术回帖">
          <div class="forum-demo__composer-head">
            <h2 class="forum-demo__composer-title">
              发表回帖（支持 Emoji / @提及 / 代码块 / 图片粘贴）
            </h2>
            <span class="forum-demo__composer-hint">上限 500 字素簇 · 支持二维键盘选择表情</span>
          </div>

          <YanivInlineEditor
            ref="composerRef"
            v-model:content="replyDraftHtml"
            appearance="shadcn"
            :color-mode="colorMode"
            :toolbar="REPLY_TOOLBAR"
            :max-length="500"
            :mention-items="FORUM_MENTION_USERS"
            :upload-image="mockForumImageUpload"
            placeholder="写下你的技术见解，输入 @ 提及协作者，或点击 😊 插入组合表情..."
            @max-length-exceed="onReplyMaxLengthExceed"
          />

          <div class="forum-demo__composer-footer">
            <span class="forum-demo__draft-status" data-testid="forum-draft-status">
              {{ exceedNotice || DEFAULT_DRAFT_HINT }}
            </span>
            <div class="forum-demo__composer-btns">
              <button
                type="button"
                class="forum-demo__btn"
                data-testid="forum-clear-reply"
                @click="clearReplyDraft"
              >
                清空草稿
              </button>
              <button
                type="button"
                class="forum-demo__btn forum-demo__btn--primary"
                data-testid="forum-submit-reply"
                @click="submitReply"
              >
                发布评论
              </button>
            </div>
          </div>
        </section>

        <!-- 3. 120+ 条混合复杂块静态评论流（纯文本 / 代码高亮 / KaTeX 公式 / 图片 / Toggle / Callout / Mention / 边界脏输入） -->
        <section class="forum-demo__comments-section" aria-label="社区评论列表">
          <h2 class="forum-demo__section-heading">
            全部回帖（<span data-testid="forum-heading-total">{{ comments.length }}</span
            >）
          </h2>

          <div class="forum-demo__comment-list">
            <div
              v-for="item in comments"
              :key="item.id"
              class="forum-demo__comment-item"
              :data-comment-id="item.id"
              :data-comment-kind="item.kind"
            >
              <div class="forum-demo__comment-header">
                <span class="forum-demo__comment-author">{{ item.author }}</span>
                <span class="forum-demo__comment-badge">{{ item.badge }}</span>
                <span class="forum-demo__comment-floor">#{{ item.floor }}</span>
              </div>
              <YanivContentView
                :content="item.html"
                appearance="shadcn"
                :color-mode="colorMode"
                :heading-id-prefix="`ye-c-${item.id}-`"
              />
            </div>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import "@yanivjs/yaniv-editor/inline.css";
import "@yanivjs/yaniv-editor/content.css";
import "katex/dist/katex.min.css";

import { computed, ref } from "vue";
import { RouterLink } from "vue-router";

import { YanivContentView } from "@yanivjs/yaniv-editor/content";
import {
  YanivInlineEditor,
  type InlineToolbarConfig,
  type MentionItem,
  type YanivInlineEditorExpose,
} from "@yanivjs/yaniv-editor/inline";

interface ForumCommentRecord {
  id: string;
  floor: number;
  author: string;
  badge: string;
  kind: string;
  html: string;
}

const SAFE_THUMB_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAGCAIAAABvrngfAAAADklEQVR42mNk+M9QDcIAApcBftd8N6QAAAAASUVORK5CYII=";

const MAIN_TOPIC_HTML = [
  "<h1>为什么高并发社区与知识库需要将「编辑内核」与「静态展示」彻底解耦？</h1>",
  "<p>在典型的技术社区单帖页面中，往往包含 <strong>1 篇主帖 + 100~200 条富文本评论</strong>（内含代码高亮、数学公式、折叠块与提及胶囊）。如果每条评论都实例化一颗完整的 <code>ProseMirror EditorView</code>，页面将创建上百套 Schema、Plugin 状态机与 MutationObserver。</p>",
  '<div data-type="callout" data-icon="⚡" data-color="green"><p><strong>v0.4.0 同构零内核方案收益</strong></p><p>通过纯数据 HAST 三阶段清洗与增强流水线，120 条复杂评论共享 0 编辑器内核开销，并在 Node 22 无 DOM 环境下原生支持 SSR 直出与客户端零告警水合。</p></div>',
  '<p>单页渲染内存复杂度由 <span data-type="math" data-latex="O(N \\cdot M_{\\text{View}})" data-block="false"></span> 降至常数级 <span data-type="math" data-latex="O(1)" data-block="false"></span>（仅底部回帖框持有 1 个编辑器实例）：</p>',
  '<pre><code class="language-typescript">import { YanivContentView } from "@yanivjs/yaniv-editor/content";\nimport "@yanivjs/yaniv-editor/content.css";\n\n// 零 @tiptap/*、零 prosemirror-*、零 reka-ui 依赖闭包\nexport const CommentCard = (props: { html: string }) =&gt; h(YanivContentView, { content: props.html });</code></pre>',
  '<div data-type="toggle" data-open="false"><p><strong>点击展开：压测数据集覆盖的 8 类富文本与边界向量</strong></p><p>包含常规图文、TypeScript/Python 代码块、KaTeX 公式、安全内联 PNG、原生 details 折叠日志、多段 Callout、@mention 胶囊以及恶意伪造 .katex / 控制字符 URL 清洗样本。</p></div>',
].join("");

const REPLY_TOOLBAR: InlineToolbarConfig = {
  undoRedo: true,
  textFormat: true,
  link: true,
  codeBlock: true,
  emoji: true,
  mention: true,
  image: true,
  clearFormat: true,
};

const FORUM_MENTION_USERS: MentionItem[] = [
  { id: "u-ada", label: "Ada Lovelace", href: "https://example.com/u/ada", type: "user" },
  { id: "u-linus", label: "Linus Torvalds", href: "https://example.com/u/linus", type: "user" },
  { id: "u-evan", label: "Evan You", href: "https://example.com/u/evan", type: "user" },
  { id: "doc-rfc", label: "RFC-402 同构规范", href: "https://example.com/rfc/402", type: "page" },
];

const AUTHORS = [
  "Ada Lovelace",
  "Grace Hopper",
  "Alan Turing",
  "Margaret Hamilton",
  "Ken Thompson",
  "Barbara Liskov",
  "Donald Knuth",
  "Leslie Lamport",
] as const;

function buildStressComments(total = 120): ForumCommentRecord[] {
  const list: ForumCommentRecord[] = [];
  for (let i = 1; i <= total; i += 1) {
    const author = AUTHORS[(i - 1) % AUTHORS.length];
    const variant = (i - 1) % 8;
    const id = `seed-${i}`;

    if (variant === 0) {
      list.push({
        id,
        floor: i,
        author,
        badge: "纯文本 & 行内标记",
        kind: "text",
        html: `<p>第 <strong>#${i}</strong> 楼实测：同页共存三份 CSS 时行高与间距完全独立，<code>getComputedStyle</code> 零互相覆盖，详情参考 <a href="https://example.com/bench/${i}">基准报告 #${i}</a>。</p>`,
      });
    } else if (variant === 1) {
      list.push({
        id,
        floor: i,
        author,
        badge: "代码块高亮",
        kind: "code",
        html: `<p>楼层 #${i} 提交的隔离 HAST 高亮片段：</p><pre><code class="language-typescript">export function verifyFloor${i}(rev: number): boolean {\n  return Number.isInteger(rev) &amp;&amp; rev &gt;= ${i};\n}</code></pre>`,
      });
    } else if (variant === 2) {
      list.push({
        id,
        floor: i,
        author,
        badge: "KaTeX 公式",
        kind: "math",
        html: `<p>楼层 #${i} 吞吐量上界推导：<span data-type="math" data-latex="T_{${i}}(n) = \\sum_{k=1}^{n} \\frac{1}{k^2} \\le \\frac{\\pi^2}{6}" data-block="false"></span>，且强制 <code>trust: false</code>。</p>`,
      });
    } else if (variant === 3) {
      list.push({
        id,
        floor: i,
        author,
        badge: "原生 Toggle 折叠",
        kind: "toggle",
        html: `<div data-type="toggle" data-open="false"><p><strong>楼层 #${i} 火焰图采样明细（点击展开）</strong></p><p>主线程长任务阻塞 0 次，水合耗时 &lt; 1.2ms，折叠状态无需任何编辑器 JS 即可由浏览器原生 details 驱动。</p></div>`,
      });
    } else if (variant === 4) {
      list.push({
        id,
        floor: i,
        author,
        badge: "多段 Callout",
        kind: "callout",
        html: `<div data-type="callout" data-icon="💡" data-color="purple"><p><strong>楼层 #${i} 架构建议</strong></p><p>写端保存时同步持久化规范 HTML，读端走纯 HAST 静态视图，彻底免除服务端加载 Tiptap Schema。</p></div>`,
      });
    } else if (variant === 5) {
      list.push({
        id,
        floor: i,
        author,
        badge: "@Mention 协作",
        kind: "mention",
        html: `<p>同意 <span data-type="mention" data-id="u-ada" data-label="Ada Lovelace" data-href="https://example.com/u/ada" data-mention-type="user" class="mention-pill">@Ada Lovelace</span> 在 <span data-type="mention" data-id="doc-rfc" data-label="RFC-402 同构规范" data-mention-type="page" class="mention-pill">@RFC-402 同构规范</span> 中的键盘作用域隔离结论（#${i}）。</p>`,
      });
    } else if (variant === 6) {
      list.push({
        id,
        floor: i,
        author,
        badge: "图文混排",
        kind: "image",
        html: `<p>楼层 #${i} 附上内存快照缩略图：</p><p><img src="${SAFE_THUMB_PNG}" alt="快照 #${i}" width="72" height="48" data-align="left"></p>`,
      });
    } else {
      // variant === 7：边界异常与红队脏输入样本（验证阶段 A 严格剥离伪造 .katex / onerror / 控制字符协议 / 未知标签降级）
      list.push({
        id,
        floor: i,
        author,
        badge: "安全清洗边界样本",
        kind: "adversarial",
        html: `<p>楼层 #${i} 边界输入回归：<a href="java\u0009script:alert(${i})" onclick="alert(1)">被净化的恶意链接文本</a> · <span class="katex"><span class="katex-html">伪造 KaTeX DOM 已被剥离类名</span></span> · <x-unknown-widget data-evil="1">未知自定义标签可读文本保留</x-unknown-widget></p>`,
      });
    }
  }
  return list;
}

const colorMode = ref<"light" | "dark">("light");
const comments = ref<ForumCommentRecord[]>(buildStressComments(120));
const replyDraftHtml = ref<string>("<p>实测 120 条复杂富文本楼层同页渲染非常丝滑！👨‍👩‍👧‍👦</p>");
const DEFAULT_DRAFT_HINT = "提示：点击发布后将以零内核 <YanivContentView> 实时上屏并受控清空草稿";
const composerRef = ref<YanivInlineEditorExpose | null>(null);
const exceedNotice = ref("");
let userReplySeq = 120;

const shadcnVars = computed(() =>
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

function onReplyMaxLengthExceed(payload: {
  current: number;
  attempted: number;
  maxLength: number;
}): void {
  exceedNotice.value = `已达字素簇上限 ${payload.maxLength}（当前 ${payload.current}，尝试写入 ${payload.attempted}），请精简后再输入。`;
}

function clearReplyDraft(): void {
  replyDraftHtml.value = "";
  exceedNotice.value = "";
}

function submitReply(): void {
  const plain = (
    composerRef.value?.getText() ?? replyDraftHtml.value.replace(/<[^>]+>/g, "")
  ).trim();
  const hasMediaOrAtom = /<(?:img|pre)\b|data-type="mention"/i.test(replyDraftHtml.value);
  if (!plain && !hasMediaOrAtom) {
    exceedNotice.value = "请先输入回帖内容再发布。";
    return;
  }

  userReplySeq += 1;
  comments.value.unshift({
    id: `user-${userReplySeq}`,
    floor: userReplySeq,
    author: "当前登录开发者",
    badge: "刚刚发布",
    kind: "user-reply",
    html: replyDraftHtml.value,
  });

  // 受控置空字符串 "" 清空编辑器文档
  replyDraftHtml.value = "";
  exceedNotice.value = `第 #${userReplySeq} 楼已通过零内核 <YanivContentView> 上屏！`;
}

async function mockForumImageUpload(_file: File): Promise<string> {
  return SAFE_THUMB_PNG;
}
</script>

<style scoped>
.forum-demo {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  color: #0f172a;
  background: #f1f5f9;
}

.forum-demo.is-dark {
  color: #f4f4f5;
  background: #09090b;
}

.forum-demo__topbar {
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

.forum-demo.is-dark .forum-demo__topbar {
  background: #18181b;
  border-bottom-color: #27272a;
}

.forum-demo__title-group {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}

.forum-demo__title {
  font-size: 17px;
  font-weight: 700;
}

.forum-demo__subtitle {
  margin-top: 3px;
  font-size: 13px;
  color: #64748b;
}

.forum-demo.is-dark .forum-demo__subtitle {
  color: #a1a1aa;
}

.forum-demo__subtitle code {
  padding: 1px 5px;
  font-size: 12px;
  color: #0284c7;
  background: rgb(2 132 199 / 10%);
  border-radius: 4px;
}

.forum-demo__telemetry {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.forum-demo__metric {
  padding: 4px 10px;
  font-size: 12px;
  background: rgb(148 163 184 / 14%);
  border-radius: 999px;
}

.forum-demo__metric--accent {
  color: #0369a1;
  background: #e0f2fe;
}

.forum-demo.is-dark .forum-demo__metric--accent {
  color: #38bdf8;
  background: rgb(56 189 248 / 16%);
}

.forum-demo__theme-btn {
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 500;
  color: inherit;
  cursor: pointer;
  background: transparent;
  border: 1px solid rgb(148 163 184 / 40%);
  border-radius: 7px;
}

.forum-demo__scroll {
  flex: 1;
  min-height: 0;
  padding: 20px 16px 48px;
  overflow-y: auto;
}

.forum-demo__container {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 920px;
  margin: 0 auto;
}

.forum-demo__topic-card,
.forum-demo__composer-card,
.forum-demo__comment-item {
  padding: 20px 22px;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
}

.forum-demo.is-dark .forum-demo__topic-card,
.forum-demo.is-dark .forum-demo__composer-card,
.forum-demo.is-dark .forum-demo__comment-item {
  background: #18181b;
  border-color: #27272a;
}

.forum-demo__topic-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: 12px;
  font-size: 12px;
  color: #64748b;
}

.forum-demo__topic-tag {
  padding: 2px 8px;
  font-weight: 600;
  color: #0284c7;
  background: rgb(2 132 199 / 12%);
  border-radius: 6px;
}

.forum-demo__composer-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 10px;
}

.forum-demo__composer-title {
  font-size: 15px;
  font-weight: 600;
}

.forum-demo__composer-hint {
  font-size: 12px;
  color: #64748b;
}

.forum-demo__composer-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  margin-top: 12px;
}

.forum-demo__draft-status {
  font-size: 12px;
  color: #64748b;
}

.forum-demo__composer-btns {
  display: flex;
  gap: 8px;
}

.forum-demo__btn {
  padding: 6px 14px;
  font-size: 13px;
  font-weight: 500;
  color: inherit;
  cursor: pointer;
  background: transparent;
  border: 1px solid rgb(148 163 184 / 40%);
  border-radius: 7px;
}

.forum-demo__btn--primary {
  color: #fff;
  background: #0284c7;
  border-color: #0284c7;
}

.forum-demo__btn--primary:hover {
  background: #0369a1;
}

.forum-demo__section-heading {
  margin-bottom: 12px;
  font-size: 16px;
  font-weight: 700;
}

.forum-demo__comment-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.forum-demo__comment-item {
  padding: 14px 18px;
}

.forum-demo__comment-header {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
  font-size: 12px;
}

.forum-demo__comment-author {
  font-weight: 600;
}

.forum-demo__comment-badge {
  padding: 1px 7px;
  font-size: 11px;
  color: #64748b;
  background: rgb(148 163 184 / 15%);
  border-radius: 999px;
}

.forum-demo__comment-floor {
  margin-left: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #94a3b8;
}
</style>
