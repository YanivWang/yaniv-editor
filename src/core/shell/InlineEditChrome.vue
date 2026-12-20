<template>
  <LinkBubbleMenu v-if="chrome.showLinkBubble && editor" />
  <ImageToolbar v-if="chrome.showImageToolbar && editor" />
  <MentionSuggestionMenu v-if="chrome.showMentionMenu && editor" />
  <div
    v-if="chrome.showCharacterCount && editor"
    class="yaniv-inline-editor__char-count"
    :class="{ 'is-limit-reached': isAtOrOverLimit }"
    role="status"
    aria-live="polite"
    :aria-label="limitAriaLabel"
  >
    <template v-if="normalizedLimit !== undefined">
      {{ graphemeCount }} / {{ normalizedLimit }}
    </template>
    <template v-else>{{ graphemeCount }} {{ t("stats.characters") }}</template>
  </div>
</template>

<script setup lang="ts">
/**
 * InlineEditChrome — 依据 `InlineChromePolicy` 显式五项策略按需挂载的上下文浮层与字素角标（闭环 H8 & H11）。
 * 所有可选浮层均通过 `defineGatedAsyncComponent` 按需加载，保持 `/inline` 首屏轻量分包边界（闭环 M2）。
 */
import { computed, ref, watch } from "vue";

import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import type { InlineChromePolicy } from "@/core/runtime/types";
import { normalizeMaxLengthLimit } from "@/extensions/maxLengthGuard";
import { defineGatedAsyncComponent } from "@/shared/gatedAsyncComponent";
import { countDocumentGraphemes } from "@/utils/graphemeCount";

const LinkBubbleMenu = defineGatedAsyncComponent("LinkBubbleMenu", () =>
  import("@/components/tools/link-bubble").then((m) => m.LinkBubbleMenu),
);
const ImageToolbar = defineGatedAsyncComponent("ImageToolbar", () =>
  import("@/components/tools/image-toolbar").then((m) => m.ImageToolbar),
);
const MentionSuggestionMenu = defineGatedAsyncComponent("MentionSuggestionMenu", () =>
  import("@/components/tools/mention-suggestion").then((m) => m.MentionSuggestionMenu),
);

const props = defineProps<{
  chrome: InlineChromePolicy;
  maxLength?: number;
}>();

const t = useEditorT();
const editor = useYanivEditor();
const graphemeCount = ref(0);

const normalizedLimit = computed(() => normalizeMaxLengthLimit(props.maxLength));
const isAtOrOverLimit = computed(
  () => normalizedLimit.value !== undefined && graphemeCount.value >= normalizedLimit.value,
);
const limitAriaLabel = computed(() =>
  normalizedLimit.value !== undefined
    ? t("stats.characterLimitAria", {
        count: graphemeCount.value,
        max: normalizedLimit.value,
      })
    : `${graphemeCount.value} ${t("stats.characters")}`,
);

watch(
  editor,
  (e, _prev, onCleanup) => {
    if (!e) {
      graphemeCount.value = 0;
      return;
    }
    const syncCount = () => {
      if (!e.isDestroyed) {
        graphemeCount.value = countDocumentGraphemes(e.state.doc);
      }
    };
    syncCount();
    e.on("update", syncCount);
    onCleanup(() => {
      e.off("update", syncCount);
    });
  },
  { immediate: true },
);
</script>
