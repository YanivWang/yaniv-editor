import { computed, inject, provide, shallowRef, watch, type InjectionKey, type Ref } from "vue";

import {
  loadLocale,
  normalizeLocaleCode,
  resolveMergedLocaleMessages,
  type LocaleCode,
} from "@/locales/manager";
import { interpolate, resolveMessage } from "@/locales/resolveMessage";
import type { TiptapLocale } from "@/locales/types";

export interface EditorLocaleContext {
  locale: Ref<LocaleCode>;
  messages: Ref<TiptapLocale | null>;
  error: Ref<Error | null>;
  retry: () => Promise<void>;
  t: (key: string, params?: Record<string, string | number>) => string;
}

export const editorLocaleKey: InjectionKey<EditorLocaleContext> = Symbol("editorLocale");

export function provideEditorLocale(
  localeSource: Ref<string | undefined>,
  instanceMessagesSource?: Ref<Record<string, unknown> | undefined>,
): EditorLocaleContext {
  const locale = computed(() => normalizeLocaleCode(localeSource.value));
  // 绑定已加载语言包及其所属 code：避免切换语言尚未落地期间用新 code 去合并旧内置词表造成短暂混血与双倍重建
  const loadedLocaleState = shallowRef<{ code: LocaleCode; messages: TiptapLocale } | null>(null);
  const errorRef = shallowRef<Error | null>(null);
  let activeRequestId = 0;

  const mergedMessages = computed<TiptapLocale | null>(() => {
    const loaded = loadedLocaleState.value;
    if (!loaded) return null;
    return resolveMergedLocaleMessages(loaded.code, loaded.messages, instanceMessagesSource?.value);
  });

  async function loadCurrentLocale(code: LocaleCode): Promise<void> {
    const requestId = ++activeRequestId;
    errorRef.value = null;

    try {
      const messages = await loadLocale(code);
      if (requestId !== activeRequestId) return;
      errorRef.value = null;
      loadedLocaleState.value = { code, messages };
    } catch (err) {
      if (requestId !== activeRequestId) return;
      errorRef.value = err instanceof Error ? err : new Error(String(err));
    }
  }

  watch(
    locale,
    (code, _prev, onCleanup) => {
      onCleanup(() => {
        activeRequestId += 1;
      });
      void loadCurrentLocale(code);
    },
    { immediate: true },
  );

  async function retry(): Promise<void> {
    await loadCurrentLocale(locale.value);
  }

  const ctx: EditorLocaleContext = {
    locale: computed(() => locale.value),
    messages: mergedMessages,
    error: computed(() => errorRef.value),
    retry,
    t(key: string, params?: Record<string, string | number>) {
      const message = resolveMessage(mergedMessages.value, key);
      if (message === undefined) return key;
      return interpolate(message, params);
    },
  };

  provide(editorLocaleKey, ctx);
  return ctx;
}

export function useEditorLocaleOptional(): EditorLocaleContext | null {
  return inject(editorLocaleKey, null);
}

export function useEditorLocaleContext(): EditorLocaleContext {
  const ctx = useEditorLocaleOptional();
  if (!ctx) {
    throw new Error("[useEditorLocale] must be used within EditorShell");
  }
  return ctx;
}

/** Chrome 组件内读取实例 locale 文案（禁止 import 全局 t） */
export function useEditorT(): EditorLocaleContext["t"] {
  return useEditorLocaleContext().t;
}
