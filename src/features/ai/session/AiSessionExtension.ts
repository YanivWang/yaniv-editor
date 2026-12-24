import { Extension } from "@tiptap/core";

import {
  localeText,
  type AiExtensionConfigureOptions,
} from "@/features/ai/shared/extensionOptions";
import { preventCommandAutoDispatch } from "@/features/ai/shared/preventCommandAutoDispatch";

import { getAiSessionController } from "./AiSessionController";
import { aiSessionPluginKey, createAiSessionPlugin, getAiSessionState } from "./aiSessionPlugin";

export type AiSessionExtensionOptions = Pick<AiExtensionConfigureOptions, "getLocaleText">;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    aiSession: {
      /** 采纳当前实例就绪的 AI 建议（单步可撤销事务） */
      acceptAiSuggestion: () => ReturnType;
      /** 放弃并清空当前实例 AI 建议会话 */
      rejectAiSuggestion: () => ReturnType;
      /** 暂存收起当前实例 AI 建议浮层（保留高亮/锚点装饰） */
      stashAiSuggestion: () => ReturnType;
      /** 重新唤起处于 stashed 暂存态的 AI 建议浮层 */
      reopenAiSuggestion: () => ReturnType;
    };
  }
}

export const AiSessionExtension = Extension.create<AiSessionExtensionOptions>({
  name: "aiSession",

  addOptions() {
    return {
      getLocaleText: undefined,
    };
  },

  onCreate() {
    const controller = getAiSessionController(this.editor);
    controller.bindLocale(this.options.getLocaleText);
  },

  onTransaction() {
    if (!this.editor.isEditable && getAiSessionState(this.editor.state).phase !== "idle") {
      getAiSessionController(this.editor).handleEditableLost();
    }
  },

  onUpdate() {
    if (!this.editor.isEditable && getAiSessionState(this.editor.state).phase !== "idle") {
      getAiSessionController(this.editor).handleEditableLost();
    }
  },

  onDestroy() {
    // 仅在编辑器真正销毁时释放控制器并中止在途请求（严守不变量 #38：绝不在 Plugin view.destroy 中 abort）
    getAiSessionController(this.editor).dispose();
  },

  addCommands() {
    return {
      acceptAiSuggestion:
        () =>
        ({ editor, state, tr, dispatch }) => {
          if (!editor.isEditable) return false;
          const current = getAiSessionState(state);
          const canAccept =
            (current.phase === "ready" || current.phase === "stashed") &&
            Boolean(current.suggestedText.trim());
          if (!dispatch) return canAccept;
          if (!canAccept) return false;
          preventCommandAutoDispatch(tr);
          return getAiSessionController(editor).accept();
        },
      rejectAiSuggestion:
        () =>
        ({ editor, state, tr, dispatch }) => {
          const current = getAiSessionState(state);
          const canReject = current.phase !== "idle";
          if (!dispatch) return canReject;
          if (!canReject) return false;
          preventCommandAutoDispatch(tr);
          getAiSessionController(editor).reject();
          return true;
        },
      stashAiSuggestion:
        () =>
        ({ editor, state, tr, dispatch }) => {
          const current = getAiSessionState(state);
          const canStash = current.phase !== "idle" && current.phase !== "stashed";
          if (!dispatch) return canStash;
          if (!canStash) return false;
          preventCommandAutoDispatch(tr);
          getAiSessionController(editor).cancel();
          return true;
        },
      reopenAiSuggestion:
        () =>
        ({ editor, state, tr, dispatch }) => {
          if (!editor.isEditable) return false;
          const current = getAiSessionState(state);
          const canReopen = current.phase === "stashed";
          if (!dispatch) return canReopen;
          if (!canReopen) return false;
          preventCommandAutoDispatch(tr);
          return getAiSessionController(editor).reopen();
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-a": () => {
        if (!this.editor.isEditable) return false;
        return getAiSessionController(this.editor).reopen();
      },
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const options = this.options;
    const existing = editor.state?.plugins?.some((p) => p.spec.key === aiSessionPluginKey);
    if (existing) return [];

    return [
      createAiSessionPlugin({
        getReopenLabel: () => {
          const fromController = getAiSessionController(editor).translate("editor.aiReopenStashed");
          if (fromController !== "editor.aiReopenStashed") return fromController;
          return localeText(options, "editor.aiReopenStashed");
        },
        onReopenFromStash: (sessionId) => {
          getAiSessionController(editor).reopen(sessionId);
        },
        onEditableLost: () => {
          getAiSessionController(editor).handleEditableLost();
        },
      }),
    ];
  },
});
