import { Extension } from "@tiptap/core";

import { showEditorNotice } from "@/core/overlayFeedback";
import { getAiSessionController } from "@/features/ai/session/AiSessionController";
import {
  createConfiguredAiClient,
  localeText,
  type AiExtensionConfigureOptions,
} from "@/features/ai/shared/extensionOptions";
import { preventCommandAutoDispatch } from "@/features/ai/shared/preventCommandAutoDispatch";

export type CustomAiOptions = AiExtensionConfigureOptions;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    customAi: {
      customAi: () => ReturnType;
    };
  }
}

export const CustomAiExtension = Extension.create<CustomAiOptions>({
  name: "customAi",

  addCommands() {
    return {
      customAi:
        () =>
        ({ state, editor, tr, dispatch }) => {
          if (!editor.isEditable) return false;
          const { selection } = state;
          const { from, to } = selection;
          const selectedText = state.doc.textBetween(from, to, " ");

          if (!dispatch) {
            return Boolean(selectedText.trim());
          }

          if (!selectedText.trim()) {
            showEditorNotice(editor, {
              message: localeText(this.options, "editor.pleaseSelectText"),
              description: localeText(this.options, "editor.customAiRequiresSelection"),
              kind: "warning",
              duration: 2,
            });
            return false;
          }

          preventCommandAutoDispatch(tr);
          const controller = getAiSessionController(editor);
          controller.startCustomSession(
            selectedText,
            { from, to },
            createConfiguredAiClient(this.options),
            {
              documentContextLimit: this.options.getDocumentContextLimit?.(),
              getLocaleText: this.options.getLocaleText,
            },
          );
          return true;
        },
    };
  },
});
