import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";

import { isSafeSearchRegexPattern, SearchReplace } from "./searchReplace";

import type { SearchReplaceOptions, UnsafeRegexReason } from "./searchReplace";

type Storage = {
  searchTerm: string;
  replaceTerm: string;
  results: Array<{ from: number; to: number }>;
  resultIndex: number;
  regexRejected: boolean;
  regexRejectedReason: UnsafeRegexReason | null;
  searchTruncated: boolean;
};

let editor: Editor | null = null;

function mount(content: string, options: Partial<SearchReplaceOptions> = {}): Editor {
  editor = new Editor({
    extensions: [StarterKit, SearchReplace.configure(options)],
    content,
  });
  return editor;
}

function storageOf(ed: Editor): Storage {
  return (ed.storage as unknown as { searchReplace: Storage }).searchReplace;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("SearchReplace —— 默认字面量模式", () => {
  it("正则元字符按字面量匹配", () => {
    const ed = mount("<p>hello (world) hello</p>");
    ed.commands.setSearchReplaceTerm("(world)");
    expect(storageOf(ed).results).toHaveLength(1);
  });

  it("匹配可以跨越 mark 边界", () => {
    const ed = mount("<p>foo<strong>bar</strong></p>");
    ed.commands.setSearchReplaceTerm("ooba");

    const [hit] = storageOf(ed).results;
    expect(hit).toBeDefined();
    // 位置必须落在真实文档坐标上，而不是拼接字符串的下标
    expect(ed.state.doc.textBetween(hit.from, hit.to)).toBe("ooba");
  });

  it("匹配不跨越块边界", () => {
    const ed = mount("<p>foo</p><p>bar</p>");
    ed.commands.setSearchReplaceTerm("foobar");
    expect(storageOf(ed).results).toHaveLength(0);
  });

  it("大小写敏感开关生效", () => {
    const ed = mount("<p>Hello hello</p>");
    ed.commands.setSearchReplaceTerm("hello");
    expect(storageOf(ed).results).toHaveLength(2);

    ed.commands.setSearchReplaceCaseSensitive(true);
    expect(storageOf(ed).results).toHaveLength(1);
  });
});

describe("SearchReplace —— 正则模式（disableRegex: false）", () => {
  it("合法正则按正则匹配", () => {
    const ed = mount("<p>hello hello</p>", { disableRegex: false });
    ed.commands.setSearchReplaceTerm("h(e)llo");
    expect(storageOf(ed).results).toHaveLength(2);
  });

  it("半截正则不抛错，按无命中处理", () => {
    const ed = mount("<p>hello</p>", { disableRegex: false });

    // 回归：此前 RegExp() 的 SyntaxError 会从插件 apply 里抛出来打断整条 transaction
    expect(() => ed.commands.setSearchReplaceTerm("(")).not.toThrow();
    expect(storageOf(ed).results).toHaveLength(0);
  });

  it("坏搜索词不会卡死后续的正常编辑", () => {
    const ed = mount("<p>hello</p>", { disableRegex: false });
    ed.commands.setSearchReplaceTerm("(");

    // 回归：坏词已存进 storage，此后**每一次**事务都会重新编译它再抛一次，
    // 于是正文里打字也一起失败，编辑器被卡死。
    expect(() => ed.commands.insertContentAt(1, "X")).not.toThrow();
    expect(ed.getText()).toBe("Xhello");

    // 敲完整之后应恢复正常匹配
    ed.commands.setSearchReplaceTerm("(h)");
    expect(storageOf(ed).results).toHaveLength(1);
  });
});

describe("SearchReplace —— 替换", () => {
  it("replaceAll 从后往前替换，位置不串位", () => {
    const ed = mount("<p>a foo b foo c</p>");
    ed.commands.setSearchReplaceTerm("foo");
    ed.commands.setSearchReplaceReplaceTerm("longer-replacement");
    ed.commands.searchReplaceReplaceAll();

    expect(ed.getText()).toBe("a longer-replacement b longer-replacement c");
  });

  it("replaceCurrent 只替换当前命中", () => {
    const ed = mount("<p>foo foo</p>");
    ed.commands.setSearchReplaceTerm("foo");
    ed.commands.setSearchReplaceReplaceTerm("bar");
    ed.commands.searchReplaceReplaceCurrent();

    expect(ed.getText()).toBe("bar foo");
  });

  it("无命中时 replaceAll / replaceCurrent 返回 false", () => {
    const ed = mount("<p>hello</p>");
    ed.commands.setSearchReplaceTerm("nope");
    expect(ed.commands.searchReplaceReplaceAll()).toBe(false);
    expect(ed.commands.searchReplaceReplaceCurrent()).toBe(false);
  });
});

describe("SearchReplace —— 命中导航", () => {
  it("findNext 走到末尾后回到第一个", () => {
    const ed = mount("<p>x x x</p>");
    ed.commands.setSearchReplaceTerm("x");
    expect(storageOf(ed).results).toHaveLength(3);

    ed.commands.searchReplaceFindNext();
    expect(storageOf(ed).resultIndex).toBe(1);
    ed.commands.searchReplaceFindNext();
    expect(storageOf(ed).resultIndex).toBe(2);
    ed.commands.searchReplaceFindNext();
    expect(storageOf(ed).resultIndex).toBe(0);
  });

  it("findPrevious 从第一个回卷到最后一个", () => {
    const ed = mount("<p>x x x</p>");
    ed.commands.setSearchReplaceTerm("x");
    ed.commands.searchReplaceFindPrevious();
    expect(storageOf(ed).resultIndex).toBe(2);
  });
});

describe("SearchReplace —— 退出编辑态自清理", () => {
  it("editable 由 true 变 false 时清空搜索状态", () => {
    const ed = mount("<p>hello</p>");
    ed.commands.setSearchReplaceTerm("hello");
    ed.commands.setSearchReplaceReplaceTerm("bye");
    expect(storageOf(ed).results).toHaveLength(1);

    ed.setEditable(false);

    expect(storageOf(ed).searchTerm).toBe("");
    expect(storageOf(ed).replaceTerm).toBe("");
    expect(storageOf(ed).results).toHaveLength(0);
    expect(storageOf(ed).regexRejected).toBe(false);
    expect(storageOf(ed).searchTruncated).toBe(false);
  });
});

describe("SearchReplace —— G6 ReDoS 静态安全拒绝与运行期预算熔断", () => {
  const EVIL_PATTERNS: Array<{ pattern: string; expectedReason: UnsafeRegexReason }> = [
    { pattern: "(a+)+$", expectedReason: "nested-quantifier" },
    { pattern: "([a-zA-Z]+)*$", expectedReason: "nested-quantifier" },
    { pattern: "(a|aa)+$", expectedReason: "ambiguous-alternation" },
    { pattern: "(\\w|\\d)+$", expectedReason: "ambiguous-alternation" },
    { pattern: "a{1,10000}", expectedReason: "quantifier-limit" },
    { pattern: "(a+)\\1+", expectedReason: "quantified-backreference" },
    { pattern: ".*.*.*a", expectedReason: "polynomial-backtracking" },
    { pattern: "a+a+a+", expectedReason: "polynomial-backtracking" },
    { pattern: "a".repeat(300), expectedReason: "pattern-too-long" },
    // 红队 [C-1] 7 类真实绕过 PoC 全部清零回归
    { pattern: "[]|(a+)+!", expectedReason: "nested-quantifier" },
    { pattern: "[^]Z|(a+)+!", expectedReason: "nested-quantifier" },
    { pattern: "(a?a)+!", expectedReason: "nested-quantifier" },
    { pattern: "(a?){24}a{24}!", expectedReason: "nested-quantifier" },
    { pattern: "(?:a?b?)+!", expectedReason: "nested-quantifier" },
    { pattern: "(a|A)+!", expectedReason: "ambiguous-alternation" },
    { pattern: "(a|\\x61)+!", expectedReason: "ambiguous-alternation" },
    { pattern: "(a|\\u0061)+!", expectedReason: "ambiguous-alternation" },
    { pattern: "((?!b)a|a)+!", expectedReason: "ambiguous-alternation" },
    { pattern: ".*a.*a.*a.*a.*a.*a!", expectedReason: "polynomial-backtracking" },
    {
      pattern: ".{0,100}.{0,100}.{0,100}.{0,100}.{0,100}!",
      expectedReason: "polynomial-backtracking",
    },
    { pattern: "()()()()()()()()()(a)\\10+!", expectedReason: "quantified-backreference" },
    { pattern: "a?".repeat(12) + "a".repeat(12), expectedReason: "polynomial-backtracking" },
  ];

  it.each(EVIL_PATTERNS)(
    "静态拦截灾难性回溯正则 $pattern（原因：$expectedReason），毫秒级拒绝且绝不卡死编辑器",
    ({ pattern, expectedReason }) => {
      expect(isSafeSearchRegexPattern(pattern)).toEqual({
        safe: false,
        reason: expectedReason,
      });

      const bombText = `${"a".repeat(35)}!`;
      const ed = mount(`<p>${bombText}</p>`, { disableRegex: false });

      const t0 = performance.now();
      ed.commands.setSearchReplaceTerm(pattern);
      const elapsed = performance.now() - t0;

      expect(elapsed).toBeLessThan(20);
      expect(storageOf(ed).results).toHaveLength(0);
      expect(storageOf(ed).regexRejected).toBe(true);
      expect(storageOf(ed).regexRejectedReason).toBe(expectedReason);

      // 后续打字与合法正则搜索完全恢复正常
      ed.commands.insertContentAt(1, "X");
      expect(ed.getText().startsWith("X")).toBe(true);
      ed.commands.setSearchReplaceTerm("X");
      expect(storageOf(ed).regexRejected).toBe(false);
      expect(storageOf(ed).results).toHaveLength(1);
    },
  );

  it("合法常用正则正常放行并精准命中", () => {
    for (const safePat of [
      "(foo|bar)+",
      "\\d{4}-\\d{2}-\\d{2}",
      "h(e)llo",
      "\\bword\\b",
      "[a-z]+@[a-z]+\\.[a-z]+",
    ]) {
      expect(isSafeSearchRegexPattern(safePat), safePat).toEqual({ safe: true });
    }

    const ed = mount("<p>日期 2026-12-25 与 foo bar foobar 邮件 a@b.com</p>", {
      disableRegex: false,
    });
    ed.commands.setSearchReplaceTerm("\\d{4}-\\d{2}-\\d{2}");
    expect(storageOf(ed).regexRejected).toBe(false);
    expect(storageOf(ed).results).toHaveLength(1);

    ed.commands.setSearchReplaceTerm("(foo|bar)+");
    expect(storageOf(ed).results).toHaveLength(3);
  });

  it("运行期 maxSearchResults 命中上限安全截断并置位 searchTruncated，零宽正则不死循环", () => {
    const manyHits = `<p>${"foo ".repeat(120)}</p>`;
    const ed = mount(manyHits, { disableRegex: false, maxSearchResults: 25 });
    ed.commands.setSearchReplaceTerm("foo");

    expect(storageOf(ed).results).toHaveLength(25);
    expect(storageOf(ed).searchTruncated).toBe(true);

    // 零宽匹配（如 (?=foo) / ^ / \b）在含代理对 emoji 文本上不死循环
    const emojiEd = mount("<p>😀 foo 😀 foo</p>", { disableRegex: false });
    expect(() => emojiEd.commands.setSearchReplaceTerm("(?=foo)")).not.toThrow();
    expect(storageOf(emojiEd).results).toHaveLength(0);
    emojiEd.destroy();
  });
});
