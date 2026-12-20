<template>
  <div
    v-if="rootTag === 'div'"
    :ref="bindRootEl"
    :class="rootClasses"
    :data-color-mode="effectiveColorMode"
    :data-shadcn-color-format="appearance === 'shadcn' ? shadcnColorFormat : undefined"
    :data-shadcn-explicit-override="shadcnExplicitOverride ? 'true' : undefined"
    :style="customVarsStyle"
    v-html="renderedHtml"
  />
  <section
    v-else-if="rootTag === 'section'"
    :ref="bindRootEl"
    :class="rootClasses"
    :data-color-mode="effectiveColorMode"
    :data-shadcn-color-format="appearance === 'shadcn' ? shadcnColorFormat : undefined"
    :data-shadcn-explicit-override="shadcnExplicitOverride ? 'true' : undefined"
    :style="customVarsStyle"
    v-html="renderedHtml"
  />
  <article
    v-else
    :ref="bindRootEl"
    :class="rootClasses"
    :data-color-mode="effectiveColorMode"
    :data-shadcn-color-format="appearance === 'shadcn' ? shadcnColorFormat : undefined"
    :data-shadcn-explicit-override="shadcnExplicitOverride ? 'true' : undefined"
    :style="customVarsStyle"
    v-html="renderedHtml"
  />
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";

import { renderYanivContentAsync, renderYanivContentSync } from "./enhanceHast";

import type { YanivContentViewProps } from "./types";

const props = withDefaults(defineProps<YanivContentViewProps>(), {
  content: "",
  as: "article",
  appearance: "default",
  colorMode: "light",
  shadcnColorFormat: "css-color",
  customAppearanceVars: undefined,
  headingIdPrefix: "ye-h-",
  math: true,
  codeHighlight: true,
  allowEmbedIframe: false,
  allowedIframeHosts: undefined,
  ssrEnhance: false,
});

const FORBIDDEN_CUSTOM_VAR_VALUE_RE =
  /[\u0000-\u001F\u007F;{}\\]|\/\*|\*\/|!|\b(?:url|expression|image-set)\s*\(|@/i;
const VALID_YE_VAR_NAME_RE = /^--ye-[a-z0-9-]+$/;

const rootEl = ref<HTMLElement | null>(null);
const isClientMounted = ref(false);
const hostObservedMode = ref<"light" | "dark">("light");
const systemPrefersDark = ref(false);

function bindRootEl(target: Element | ComponentPublicInstance | null): void {
  rootEl.value = target instanceof HTMLElement ? target : null;
}

const rootTag = computed(() => {
  if (props.as === "div" || props.as === "section") return props.as;
  return "article";
});

const rootClasses = computed(() => ["yaniv-prose", `appearance-${props.appearance}`]);

const effectiveColorMode = computed<"light" | "dark">(() => {
  if (props.colorMode === "dark") return "dark";
  if (props.colorMode === "light") return "light";
  // SSR 与客户端水合首帧保持确定性 "light" 防止 hydration mismatch，挂载后立即同步宿主/系统真实暗色态
  if (!isClientMounted.value) return "light";
  return hostObservedMode.value;
});

const shadcnExplicitOverride = computed<boolean>(() => {
  if (!isClientMounted.value) return false;
  if (props.appearance !== "shadcn") return false;
  if (props.colorMode !== "light" && props.colorMode !== "dark") return false;
  return hostObservedMode.value !== props.colorMode;
});

const customVarsStyle = computed<Record<string, string> | undefined>(() => {
  if (props.appearance !== "custom" || !props.customAppearanceVars) {
    return undefined;
  }
  const safeStyle: Record<string, string> = {};
  let count = 0;
  for (const [key, rawVal] of Object.entries(props.customAppearanceVars)) {
    if (!VALID_YE_VAR_NAME_RE.test(key) || typeof rawVal !== "string") continue;
    const trimmed = rawVal.trim();
    if (!trimmed || trimmed.length > 160 || FORBIDDEN_CUSTOM_VAR_VALUE_RE.test(trimmed)) continue;
    safeStyle[key] = trimmed;
    count += 1;
  }
  return count > 0 ? safeStyle : undefined;
});

function buildRenderOptions() {
  return {
    headingIdPrefix: props.headingIdPrefix,
    math: props.math,
    codeHighlight: props.codeHighlight,
    allowEmbedIframe: props.allowEmbedIframe,
    allowedIframeHosts: props.allowedIframeHosts,
  };
}

// 首帧同步确定性计算（Node 22 SSR 与客户端 Hydration 首帧 100% 逐字节一致）
const initialSync = renderYanivContentSync(props.content, {
  ...buildRenderOptions(),
  usePreloadedEnhancers: props.ssrEnhance,
});

const renderedHtml = ref<string>(initialSync.html);
let pendingAsyncUpgrade = initialSync.needsAsyncEnhancement;
let renderGeneration = 0;
let unmounted = false;

async function scheduleAsyncEnhancement(ticket: number, rawContent: string | null | undefined) {
  const optionsSnapshot = buildRenderOptions();
  const enhanced = await renderYanivContentAsync(rawContent, optionsSnapshot);
  if (unmounted || ticket !== renderGeneration) {
    return;
  }
  renderedHtml.value = enhanced;
}

watch(
  () =>
    [
      props.content,
      props.headingIdPrefix,
      props.math,
      props.codeHighlight,
      props.allowEmbedIframe,
      props.ssrEnhance,
      (props.allowedIframeHosts ?? []).join(","),
    ] as const,
  () => {
    renderGeneration += 1;
    const ticket = renderGeneration;
    const syncRes = renderYanivContentSync(props.content, {
      ...buildRenderOptions(),
      // 客户端已挂载后若增强器已在内存中预热，可直接同步一步到位零闪烁
      usePreloadedEnhancers: isClientMounted.value || props.ssrEnhance,
    });
    renderedHtml.value = syncRes.html;
    pendingAsyncUpgrade = syncRes.needsAsyncEnhancement;

    if (isClientMounted.value && syncRes.needsAsyncEnhancement) {
      void scheduleAsyncEnhancement(ticket, props.content);
    }
  },
);

function readElementThemeMarker(node: Element): "light" | "dark" | null {
  const dataMode = node.getAttribute("data-color-mode");
  if (dataMode === "dark" || dataMode === "light") return dataMode;
  const dataTheme = node.getAttribute("data-theme");
  if (dataTheme === "dark" || dataTheme === "light") return dataTheme;
  if (node.classList.contains("dark")) return "dark";
  if (node.classList.contains("light")) return "light";
  return null;
}

function detectHostThemeMode(el: HTMLElement | null): "light" | "dark" {
  let cursor: HTMLElement | null = el?.parentElement ?? null;
  while (cursor) {
    const marker = readElementThemeMarker(cursor);
    if (marker) return marker;
    cursor = cursor.parentElement;
  }
  if (typeof document !== "undefined") {
    for (const rootCandidate of [document.body, document.documentElement]) {
      if (rootCandidate) {
        const marker = readElementThemeMarker(rootCandidate);
        if (marker) return marker;
      }
    }
  }
  if (props.colorMode === "auto") {
    return systemPrefersDark.value ? "dark" : "light";
  }
  // 显式模式下未标注 .dark 的默认宿主页面按浅色基线判定是否需要开启 Shadcn explicit-override
  return "light";
}

let mutationObserver: MutationObserver | null = null;
let mediaQueryList: MediaQueryList | null = null;
let mediaListener: ((e: MediaQueryListEvent) => void) | null = null;

function refreshObservedTheme(): void {
  hostObservedMode.value = detectHostThemeMode(rootEl.value);
}

function teardownThemeWatchers(): void {
  if (mutationObserver) {
    mutationObserver.disconnect();
    mutationObserver = null;
  }
  if (mediaQueryList && mediaListener) {
    mediaQueryList.removeEventListener("change", mediaListener);
  }
  mediaQueryList = null;
  mediaListener = null;
}

function setupThemeWatchers(): void {
  teardownThemeWatchers();
  if (typeof window === "undefined") return;

  if (typeof window.matchMedia === "function") {
    mediaQueryList = window.matchMedia("(prefers-color-scheme: dark)");
    systemPrefersDark.value = mediaQueryList.matches;
    mediaListener = (event: MediaQueryListEvent) => {
      systemPrefersDark.value = event.matches;
      refreshObservedTheme();
    };
    mediaQueryList.addEventListener("change", mediaListener);
  }

  refreshObservedTheme();

  if (
    typeof MutationObserver !== "undefined" &&
    (props.colorMode === "auto" || props.appearance === "shadcn")
  ) {
    mutationObserver = new MutationObserver(() => {
      refreshObservedTheme();
    });
    const observed = new Set<Element>();
    let cursor: HTMLElement | null = rootEl.value?.parentElement ?? null;
    while (cursor) {
      observed.add(cursor);
      cursor = cursor.parentElement;
    }
    if (typeof document !== "undefined") {
      if (document.body) observed.add(document.body);
      if (document.documentElement) observed.add(document.documentElement);
    }
    for (const target of observed) {
      mutationObserver.observe(target, {
        attributes: true,
        attributeFilter: ["class", "data-color-mode", "data-theme"],
      });
    }
  }
}

watch(
  () => [props.colorMode, props.appearance, rootTag.value] as const,
  () => {
    if (isClientMounted.value) {
      setupThemeWatchers();
    }
  },
  { flush: "post" },
);

onMounted(() => {
  isClientMounted.value = true;
  setupThemeWatchers();

  if (pendingAsyncUpgrade) {
    const ticket = renderGeneration;
    pendingAsyncUpgrade = false;
    void scheduleAsyncEnhancement(ticket, props.content);
  }
});

onBeforeUnmount(() => {
  unmounted = true;
  renderGeneration += 1;
  teardownThemeWatchers();
});
</script>
