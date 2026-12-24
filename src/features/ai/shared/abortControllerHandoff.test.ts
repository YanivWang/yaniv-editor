import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, describe, expect, it } from "vitest";

import { AiSessionExtension, getAiSessionController } from "@/features/ai/session";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("实例级 AiSessionController.setAbortController 接管语义", () => {
  it("换成另一个 controller 时取消上一个，按身份 clearAbortController 不误伤新流", () => {
    editor = new Editor({ extensions: [StarterKit, AiSessionExtension], content: "<p>test</p>" });
    const sessionCtrl = getAiSessionController(editor);

    const first = new AbortController();
    const second = new AbortController();

    sessionCtrl.setAbortController(first);
    expect(first.signal.aborted).toBe(false);

    sessionCtrl.setAbortController(second);
    expect(first.signal.aborted, "第一个流应被取消").toBe(true);
    expect(second.signal.aborted, "新流不该被取消").toBe(false);

    // 旧流的 clear 不得清掉新流
    sessionCtrl.clearAbortController(first);
    sessionCtrl.reset();
    expect(second.signal.aborted).toBe(true);
  });

  it("重复传同一个 controller 不自我取消", () => {
    editor = new Editor({ extensions: [StarterKit, AiSessionExtension], content: "<p>test</p>" });
    const sessionCtrl = getAiSessionController(editor);
    const ctrl = new AbortController();

    sessionCtrl.setAbortController(ctrl);
    sessionCtrl.setAbortController(ctrl);
    expect(ctrl.signal.aborted).toBe(false);
    sessionCtrl.clearAbortController(ctrl);
    expect(ctrl.signal.aborted).toBe(false);
  });
});

const SOURCE_ROOT = resolve(__dirname, "../../..");

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "testing" ? [] : listSourceFiles(path);
    if (!/\.(ts|vue)$/.test(entry.name) || entry.name.endsWith(".test.ts")) return [];
    return [path];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function findUnconditionalClears(source: string): string[] {
  return [...stripComments(source).matchAll(/setAbortController\(\s*null\s*\)/g)].map(
    (match) => match[0],
  );
}

describe("静态护栏：流结束清句柄严禁用 setAbortController(null) 且旧单例已彻底移除", () => {
  it("源码里不得出现 setAbortController(null)", () => {
    const offenders = listSourceFiles(SOURCE_ROOT).flatMap((file) => {
      const hits = findUnconditionalClears(readFileSync(file, "utf8"));
      return hits.length > 0 ? [`${file.slice(SOURCE_ROOT.length + 1)}（${hits.length} 处）`] : [];
    });
    expect(offenders).toEqual([]);
  });

  it("源码里已彻底物理移除模块级单例 aiSuggestionManager 与持久化 AiHighlightMark", () => {
    const legacyHits = listSourceFiles(SOURCE_ROOT).flatMap((file) => {
      const code = stripComments(readFileSync(file, "utf8"));
      if (/\baiSuggestionManager\b|\bAiHighlightMark\b/.test(code)) {
        return [file.slice(SOURCE_ROOT.length + 1)];
      }
      return [];
    });
    expect(legacyHits).toEqual([]);
  });

  it("自检：扫描器认得出 setAbortController(null) 形态且忽略注释", () => {
    expect(findUnconditionalClears("manager.setAbortController(null);")).toHaveLength(1);
    expect(findUnconditionalClears("manager.setAbortController( null )")).toHaveLength(1);
    expect(findUnconditionalClears("// setAbortController(null)")).toHaveLength(0);
    expect(findUnconditionalClears("/* setAbortController(null) */")).toHaveLength(0);
    expect(findUnconditionalClears("manager.clearAbortController(controller);")).toHaveLength(0);
  });
});
