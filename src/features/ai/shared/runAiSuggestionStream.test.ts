// @vitest-environment jsdom

import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { AiSessionExtension, getAiSessionController } from "@/features/ai/session";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";

import { runAiSuggestionStream } from "./runAiSuggestionStream";

import type { AiStreamCallbacks } from "../types";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

const editors: Editor[] = [];

function createEditor(): Editor {
  const root = document.createElement("div");
  root.className = "yaniv-editor";
  const portal = document.createElement("div");
  portal.className = "yaniv-editor__overlay-portal";
  const host = document.createElement("div");
  root.append(portal, host);
  document.body.append(root);

  const editor = new Editor({
    element: host,
    extensions: [StarterKit, AiSessionExtension],
    content: "<p>一二三四五六</p>",
  });
  editors.push(editor);
  return editor;
}

function abortError(): Error {
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

afterEach(() => {
  while (editors.length) {
    const editor = editors.pop();
    if (editor && !editor.isDestroyed) editor.destroy();
  }
  document.body.innerHTML = "";
});

describe("换流后的取消能力（实例级 AiSessionController）", () => {
  it("旧流的 AbortError 不得清掉新流的句柄", () => {
    const editor = createEditor();
    const controller = getAiSessionController(editor);
    const captured: AiStreamCallbacks[] = [];
    const stream = (_content: string, _sys: string, callbacks: AiStreamCallbacks) => {
      captured.push(callbacks);
    };

    runAiSuggestionStream(editor, "一二", { from: 1, to: 3 }, stream, "润色失败");
    runAiSuggestionStream(editor, "三四", { from: 3, to: 5 }, stream, "润色失败");

    const [first, second] = captured;
    expect(first.signal!.aborted, "换流时旧流应被取消").toBe(true);
    expect(second.signal!.aborted).toBe(false);

    first.onError!(abortError());

    controller.cancel();

    expect(second.signal!.aborted, "用户点取消时，正在跑的新流必须被停掉").toBe(true);
  });

  it("旧流的 onComplete 晚于新流启动时，也不得清掉新流的句柄或污染新流文本", () => {
    const editor = createEditor();
    const controller = getAiSessionController(editor);
    const captured: AiStreamCallbacks[] = [];
    const stream = (_content: string, _sys: string, callbacks: AiStreamCallbacks) => {
      captured.push(callbacks);
    };

    runAiSuggestionStream(editor, "一二", { from: 1, to: 3 }, stream, "润色失败");
    captured[0].onStart?.();
    captured[0].onToken?.("旧流结果");

    runAiSuggestionStream(editor, "三四", { from: 3, to: 5 }, stream, "润色失败");
    const second = captured[1];

    // 旧流延迟到达的 onComplete 因 requestId 四元组不匹配被丢弃
    captured[0].onComplete!("旧流结果");
    expect(controller.getState().suggestedText).toBe("");

    controller.cancel();
    expect(second.signal!.aborted, "旧流收尾不该带走新流的取消能力").toBe(true);
  });

  it("流正常结束时把建议文本写入实例会话状态且不污染文档 HTML", () => {
    const editor = createEditor();
    const controller = getAiSessionController(editor);
    const captured: AiStreamCallbacks[] = [];
    const stream = (_content: string, _sys: string, callbacks: AiStreamCallbacks) => {
      captured.push(callbacks);
    };

    runAiSuggestionStream(editor, "一二", { from: 1, to: 3 }, stream, "润色失败");
    captured[0].onStart?.();
    captured[0].onToken?.("润色结果");
    captured[0].onComplete!("润色结果");

    expect(controller.getState().suggestedText).toBe("润色结果");
    expect(controller.getState().phase).toBe("ready");
    expect(editor.getHTML()).toBe("<p>一二三四五六</p>");
  });

  it("非 AbortError 走提示路径，同样只清自己的句柄", () => {
    const editor = createEditor();
    const controller = getAiSessionController(editor);
    const captured: AiStreamCallbacks[] = [];
    const stream = (_content: string, _sys: string, callbacks: AiStreamCallbacks) => {
      captured.push(callbacks);
    };

    runAiSuggestionStream(editor, "一二", { from: 1, to: 3 }, stream, "润色失败");
    runAiSuggestionStream(editor, "三四", { from: 3, to: 5 }, stream, "润色失败");

    captured[0].onError!(new Error("网络错误"));

    controller.cancel();
    expect(captured[1].signal!.aborted, "新流仍要能被取消").toBe(true);
  });

  it("累积 token 而不是覆盖，空 token 不派发多余插件事务", () => {
    const editor = createEditor();
    const controller = getAiSessionController(editor);
    const captured: AiStreamCallbacks[] = [];
    const stream = (_content: string, _sys: string, callbacks: AiStreamCallbacks) => {
      captured.push(callbacks);
    };

    runAiSuggestionStream(editor, "一二", { from: 1, to: 3 }, stream, "润色失败");
    const callbacks = captured[0];
    callbacks.onStart?.();

    let trCount = 0;
    const countTr = () => {
      trCount += 1;
    };
    editor.on("transaction", countTr);

    try {
      callbacks.onToken?.("润");
      callbacks.onToken?.("");
      callbacks.onToken?.("色");
      expect(trCount, "两个非空 token 应只派发两次插件 meta 事务").toBe(2);
      expect(controller.getState().suggestedText).toBe("润色");
    } finally {
      editor.off("transaction", countTr);
    }
  });
});
