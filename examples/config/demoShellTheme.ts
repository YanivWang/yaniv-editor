import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";

import type { EditorColorMode } from "@yanivjs/yaniv-editor";

const pageColorMode = ref<EditorColorMode>("light");
const prefersDark = ref(false);
let mediaQuery: MediaQueryList | null = null;
let listenerCount = 0;

function onMediaChange(event: MediaQueryListEvent): void {
  prefersDark.value = event.matches;
}

function retainMediaListener(): void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  if (listenerCount === 0) {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    prefersDark.value = mediaQuery.matches;
    mediaQuery.addEventListener("change", onMediaChange);
  }
  listenerCount += 1;
}

function releaseMediaListener(): void {
  listenerCount = Math.max(0, listenerCount - 1);
  if (listenerCount === 0 && mediaQuery) {
    mediaQuery.removeEventListener("change", onMediaChange);
    mediaQuery = null;
  }
}

export const isDemoShellDark = computed(() => {
  if (pageColorMode.value === "dark") return true;
  if (pageColorMode.value === "auto") return prefersDark.value;
  return false;
});

/** 让单编辑器演示页的 colorMode 联动演示站外框暗色（卸载时自动复位为浅色） */
export function useSyncDemoShellTheme(colorMode: Ref<EditorColorMode>): void {
  onMounted(() => {
    retainMediaListener();
    pageColorMode.value = colorMode.value;
  });

  watch(colorMode, (next) => {
    pageColorMode.value = next;
  });

  onBeforeUnmount(() => {
    pageColorMode.value = "light";
    releaseMediaListener();
  });
}
