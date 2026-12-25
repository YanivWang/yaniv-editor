/**
 * Find / Replace — 简化自 Umo search-replace 思路（ProseMirror 装饰高亮）
 * G6 性能优化与安全加固：可选正则模式静态 ReDoS 拦截 + 运行期时间预算与命中数上限熔断。
 */
import { Extension, type Editor } from "@tiptap/core";
import { EditorState, Plugin, PluginKey, TextSelection, Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const searchReplacePluginKey = new PluginKey("yanivSearchReplace");

const META_FORCE = "yanivSearchReplaceForce";

const DEFAULT_MAX_REGEX_PATTERN_LENGTH = 256;
const DEFAULT_MAX_SEARCH_RESULTS = 2000;
const DEFAULT_MAX_REGEX_TIME_MS = 16;
const DEFAULT_MAX_LITERAL_TIME_MS = 200;
const MAX_QUANTIFIER_BOUND = 100;
const MAX_VARIABLE_REPEATS_PER_BRANCH = 3;
const MAX_TOTAL_VARIABLE_QUANTIFIERS_PER_BRANCH = 8;

export type UnsafeRegexReason =
  | "pattern-too-long"
  | "quantifier-limit"
  | "nested-quantifier"
  | "ambiguous-alternation"
  | "quantified-backreference"
  | "polynomial-backtracking";

export type RegexSafetyCheckResult = { safe: true } | { safe: false; reason: UnsafeRegexReason };

export interface RegexSafetyCheckOptions {
  maxLength?: number;
  caseSensitive?: boolean;
}

interface ParsedQuantifier {
  end: number;
  min: number;
  max: number;
  isRepeating: boolean;
  isVariable: boolean;
  isVariableRepeat: boolean;
  exceedsLimit: boolean;
}

function readQuantifier(source: string, index: number): ParsedQuantifier | null {
  const ch = source[index];
  if (!ch) return null;

  let min = 1;
  let max = 1;
  let end = index;
  let exceedsLimit = false;

  if (ch === "*") {
    min = 0;
    max = Number.POSITIVE_INFINITY;
    end = index + 1;
  } else if (ch === "+") {
    min = 1;
    max = Number.POSITIVE_INFINITY;
    end = index + 1;
  } else if (ch === "?") {
    min = 0;
    max = 1;
    end = index + 1;
  } else if (ch === "{") {
    const m = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(index));
    if (!m) return null;
    min = Number.parseInt(m[1], 10);
    if (m[2] === undefined) {
      max = min;
    } else if (m[2] === "") {
      max = Number.POSITIVE_INFINITY;
    } else {
      max = Number.parseInt(m[2], 10);
    }
    if (min > MAX_QUANTIFIER_BOUND || (Number.isFinite(max) && max > MAX_QUANTIFIER_BOUND)) {
      exceedsLimit = true;
    }
    end = index + m[0].length;
  } else {
    return null;
  }

  // 跳过懒惰修饰符 `?`
  if (source[end] === "?") {
    end += 1;
  }

  return {
    end,
    min,
    max,
    isRepeating: max > 1,
    isVariable: max > min,
    isVariableRepeat: max > min && max > 1,
    exceedsLimit,
  };
}

/**
 * 严格遵循 ECMAScript RegExp 词法跳过字符类：
 * `[]` 与 `[^]` 在首位遇 `]` 即合法闭合（绝不套用 POSIX 规则吞掉后续分支）。
 */
function skipCharClass(source: string, start: number): number {
  let i = start + 1;
  if (i < source.length && source[i] === "^") i += 1;
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === "]") {
      return i + 1;
    }
    i += 1;
  }
  return source.length;
}

interface BranchMeta {
  literalText: string;
  onlyLiterals: boolean;
  canMatchEmpty: boolean;
  hasWildcardOrClass: boolean;
  hasTokens: boolean;
  variableRepeatsInBranch: number;
  totalVariableInBranch: number;
  lastAtomWasVarRepeat: boolean;
  lastAtomWasWildcard: boolean;
  lastAtomSignature: string;
}

function createBranchMeta(): BranchMeta {
  return {
    literalText: "",
    onlyLiterals: true,
    canMatchEmpty: true,
    hasWildcardOrClass: false,
    hasTokens: false,
    variableRepeatsInBranch: 0,
    totalVariableInBranch: 0,
    lastAtomWasVarRepeat: false,
    lastAtomWasWildcard: false,
    lastAtomSignature: "",
  };
}

interface GroupFrame {
  isAssertion: boolean;
  hasVariableQuantifier: boolean;
  hasAssertion: boolean;
  hasBackref: boolean;
  branches: BranchMeta[];
  currentBranch: BranchMeta;
}

function createGroupFrame(isAssertion = false): GroupFrame {
  const first = createBranchMeta();
  return {
    isAssertion,
    hasVariableQuantifier: false,
    hasAssertion: isAssertion,
    hasBackref: false,
    branches: [first],
    currentBranch: first,
  };
}

function hasAmbiguousAlternation(branches: BranchMeta[], caseSensitive: boolean): boolean {
  if (branches.length <= 1) return false;
  for (const b of branches) {
    if (!b.hasTokens || b.canMatchEmpty || b.hasWildcardOrClass || !b.onlyLiterals) {
      return true;
    }
  }
  const normalized = branches.map((b) =>
    caseSensitive ? b.literalText : b.literalText.toLowerCase(),
  );
  // 纯字面量交替组下任意重叠必然表现为前缀包含（大小写折叠且已解码十六进制/Unicode 转义后校验）
  for (let i = 0; i < normalized.length; i += 1) {
    const a = normalized[i];
    for (let j = i + 1; j < normalized.length; j += 1) {
      const b = normalized[j];
      if (a === b || a.startsWith(b) || b.startsWith(a)) {
        return true;
      }
    }
  }
  return false;
}

function recordQuantifierOnBranch(
  branch: BranchMeta,
  q: ParsedQuantifier | null,
  isWildcard: boolean,
  atomSig: string,
): UnsafeRegexReason | null {
  if (q?.isVariable) {
    branch.totalVariableInBranch += 1;
    if (branch.totalVariableInBranch > MAX_TOTAL_VARIABLE_QUANTIFIERS_PER_BRANCH) {
      return "polynomial-backtracking";
    }
  }
  if (q?.isVariableRepeat) {
    branch.variableRepeatsInBranch += 1;
    if (branch.variableRepeatsInBranch > MAX_VARIABLE_REPEATS_PER_BRANCH) {
      return "polynomial-backtracking";
    }
    const overlapsPrev =
      branch.lastAtomWasVarRepeat &&
      (isWildcard ||
        branch.lastAtomWasWildcard ||
        atomSig === "group" ||
        branch.lastAtomSignature === "group" ||
        branch.lastAtomSignature === atomSig);
    if (overlapsPrev) {
      return "polynomial-backtracking";
    }
    branch.lastAtomWasVarRepeat = true;
    branch.lastAtomWasWildcard = isWildcard;
    branch.lastAtomSignature = atomSig;
  } else {
    branch.lastAtomWasVarRepeat = false;
    branch.lastAtomWasWildcard = false;
    branch.lastAtomSignature = "";
  }
  return null;
}

/**
 * 静态检测可选正则搜索模式是否存在灾难性回溯（ReDoS）风险：
 * 严格遵循 ECMAScript 词法，拦截超长模式、超大有界量词、任意可变宽嵌套重复（含 `?`/`{m,n}`）、
 * 含断言/空分支/大小写折叠或转义解码后前缀重叠的重复交替组、带量词反向引用（含多位数 `\10`）
 * 以及有界/无界可变宽重复链。
 */
export function isSafeSearchRegexPattern(
  source: string,
  maxLengthOrOptions: number | RegexSafetyCheckOptions = DEFAULT_MAX_REGEX_PATTERN_LENGTH,
): RegexSafetyCheckResult {
  const maxLength =
    typeof maxLengthOrOptions === "number"
      ? maxLengthOrOptions
      : (maxLengthOrOptions.maxLength ?? DEFAULT_MAX_REGEX_PATTERN_LENGTH);
  const caseSensitive =
    typeof maxLengthOrOptions === "number" ? false : (maxLengthOrOptions.caseSensitive ?? false);

  if (source.length > maxLength) {
    return { safe: false, reason: "pattern-too-long" };
  }

  const stack: GroupFrame[] = [createGroupFrame(false)];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const frame = stack[stack.length - 1];
    const branch = frame.currentBranch;

    if (ch === "|") {
      const nextBranch = createBranchMeta();
      frame.branches.push(nextBranch);
      frame.currentBranch = nextBranch;
      i += 1;
      continue;
    }

    if (ch === "(") {
      let isAssertion = false;
      i += 1;
      if (source[i] === "?") {
        i += 1;
        if (source[i] === ":") {
          i += 1;
        } else if (source[i] === "=" || source[i] === "!") {
          isAssertion = true;
          i += 1;
        } else if (source[i] === "<") {
          i += 1;
          if (source[i] === "=" || source[i] === "!") {
            isAssertion = true;
            i += 1;
          } else {
            const close = source.indexOf(">", i);
            if (close !== -1) i = close + 1;
          }
        }
      }
      stack.push(createGroupFrame(isAssertion));
      continue;
    }

    if (ch === ")") {
      if (stack.length <= 1) {
        i += 1;
        continue;
      }
      const closed = stack.pop()!;
      const parent = stack[stack.length - 1];
      const pBranch = parent.currentBranch;
      i += 1;

      const q = readQuantifier(source, i);
      if (q) {
        if (q.exceedsLimit) return { safe: false, reason: "quantifier-limit" };
        i = q.end;
      }

      if (closed.isAssertion) {
        if (q?.isRepeating) {
          return { safe: false, reason: "nested-quantifier" };
        }
        parent.hasAssertion = true;
        parent.hasVariableQuantifier ||= closed.hasVariableQuantifier || Boolean(q?.isVariable);
        parent.hasBackref ||= closed.hasBackref;
        pBranch.hasTokens = true;
        pBranch.onlyLiterals = false;
        pBranch.hasWildcardOrClass = true;
        const polyErr = recordQuantifierOnBranch(pBranch, q, true, "assertion");
        if (polyErr) return { safe: false, reason: polyErr };
        continue;
      }

      const groupCanMatchEmpty = closed.branches.some((b) => !b.hasTokens || b.canMatchEmpty);
      const groupHasWildcard = closed.branches.some((b) => b.hasWildcardOrClass);
      const groupOnlyLiteral =
        closed.branches.length === 1 &&
        closed.branches[0].onlyLiterals &&
        closed.branches[0].hasTokens &&
        !closed.hasAssertion &&
        !closed.hasBackref;

      if (q?.isRepeating) {
        if (closed.hasVariableQuantifier) {
          return { safe: false, reason: "nested-quantifier" };
        }
        if (closed.hasBackref) {
          return { safe: false, reason: "quantified-backreference" };
        }
        if (closed.hasAssertion || groupCanMatchEmpty) {
          return { safe: false, reason: "ambiguous-alternation" };
        }
        if (hasAmbiguousAlternation(closed.branches, caseSensitive)) {
          return { safe: false, reason: "ambiguous-alternation" };
        }
      }

      parent.hasVariableQuantifier ||= closed.hasVariableQuantifier || Boolean(q?.isVariable);
      parent.hasAssertion ||= closed.hasAssertion;
      parent.hasBackref ||= closed.hasBackref;

      pBranch.hasTokens = true;
      pBranch.hasWildcardOrClass ||= groupHasWildcard || closed.branches.length > 1;
      if (groupOnlyLiteral && (!q || (q.min === 1 && q.max === 1))) {
        pBranch.literalText += closed.branches[0].literalText;
      } else {
        pBranch.onlyLiterals = false;
      }
      if (!groupCanMatchEmpty && (!q || q.min > 0)) {
        pBranch.canMatchEmpty = false;
      }
      const polyErr = recordQuantifierOnBranch(
        pBranch,
        q,
        groupHasWildcard || closed.branches.length > 1,
        "group",
      );
      if (polyErr) return { safe: false, reason: polyErr };
      continue;
    }

    // 锚点不消耗字符，标记断言态防止拼入纯字面量交替误判
    if (ch === "^" || ch === "$") {
      frame.hasAssertion = true;
      branch.onlyLiterals = false;
      i += 1;
      continue;
    }

    let atomSig = "";
    let isWildcard = false;
    let isBackref = false;
    let literalChar: string | null = null;

    if (ch === "\\") {
      const next = source[i + 1];
      if (!next) {
        i += 1;
        continue;
      }
      if (next >= "1" && next <= "9") {
        // 完整消费多位数反向引用（如 \10），避免尾数误当字面量挂接量词
        i += 2;
        while (i < source.length && source[i] >= "0" && source[i] <= "9") {
          i += 1;
        }
        isBackref = true;
        frame.hasBackref = true;
        atomSig = "backref";
      } else if (next === "k" && source[i + 2] === "<") {
        isBackref = true;
        frame.hasBackref = true;
        atomSig = "backref";
        const close = source.indexOf(">", i + 3);
        i = close === -1 ? source.length : close + 1;
      } else if ("dDwWsSpP".includes(next)) {
        isWildcard = true;
        atomSig = `\\${next}`;
        if ((next === "p" || next === "P") && source[i + 2] === "{") {
          const close = source.indexOf("}", i + 3);
          i = close === -1 ? source.length : close + 1;
        } else {
          i += 2;
        }
      } else if (next === "b" || next === "B") {
        frame.hasAssertion = true;
        branch.onlyLiterals = false;
        i += 2;
        continue;
      } else if (next === "x") {
        const hex = source.slice(i + 2, i + 4);
        if (/^[0-9a-f]{2}$/i.test(hex)) {
          literalChar = String.fromCharCode(Number.parseInt(hex, 16));
          atomSig = `lit:${literalChar}`;
        } else {
          branch.onlyLiterals = false;
          atomSig = "esc:x";
        }
        i += Math.min(4, source.length - i);
      } else if (next === "u") {
        if (source[i + 2] === "{") {
          const close = source.indexOf("}", i + 3);
          const hex = close === -1 ? "" : source.slice(i + 3, close);
          if (/^[0-9a-f]+$/i.test(hex)) {
            const cp = Number.parseInt(hex, 16);
            if (cp >= 0 && cp <= 0x10ffff) {
              literalChar = String.fromCodePoint(cp);
              atomSig = `lit:${literalChar}`;
            } else {
              branch.onlyLiterals = false;
              atomSig = "esc:u";
            }
          } else {
            branch.onlyLiterals = false;
            atomSig = "esc:u";
          }
          i = close === -1 ? source.length : close + 1;
        } else {
          const hex = source.slice(i + 2, i + 6);
          if (/^[0-9a-f]{4}$/i.test(hex)) {
            literalChar = String.fromCharCode(Number.parseInt(hex, 16));
            atomSig = `lit:${literalChar}`;
          } else {
            branch.onlyLiterals = false;
            atomSig = "esc:u";
          }
          i += Math.min(6, source.length - i);
        }
      } else if (next === "c") {
        branch.onlyLiterals = false;
        atomSig = "esc:c";
        i += Math.min(3, source.length - i);
      } else {
        const mapped =
          next === "n"
            ? "\n"
            : next === "r"
              ? "\r"
              : next === "t"
                ? "\t"
                : next === "f"
                  ? "\f"
                  : next === "v"
                    ? "\v"
                    : next === "0"
                      ? "\0"
                      : next;
        literalChar = mapped;
        atomSig = `lit:${mapped}`;
        i += 2;
      }
    } else if (ch === "[") {
      isWildcard = true;
      const endClass = skipCharClass(source, i);
      atomSig = source.slice(i, endClass);
      i = endClass;
    } else if (ch === ".") {
      isWildcard = true;
      atomSig = ".";
      i += 1;
    } else {
      literalChar = ch;
      atomSig = `lit:${ch}`;
      i += 1;
    }

    const q = readQuantifier(source, i);
    if (q) {
      if (q.exceedsLimit) return { safe: false, reason: "quantifier-limit" };
      i = q.end;
    }

    if (isBackref && q?.isRepeating) {
      return { safe: false, reason: "quantified-backreference" };
    }

    branch.hasTokens = true;
    if (isWildcard || isBackref) {
      branch.hasWildcardOrClass = true;
      branch.onlyLiterals = false;
    } else if (literalChar !== null && (!q || (q.min === 1 && q.max === 1))) {
      branch.literalText += literalChar;
    } else {
      branch.onlyLiterals = false;
    }

    if (!q || q.min > 0) {
      branch.canMatchEmpty = false;
    }

    if (q?.isVariable) {
      frame.hasVariableQuantifier = true;
    }

    const polyErr = recordQuantifierOnBranch(branch, q, isWildcard || isBackref, atomSig);
    if (polyErr) return { safe: false, reason: polyErr };
  }

  return { safe: true };
}

type SearchReplaceStorage = {
  searchTerm: string;
  replaceTerm: string;
  results: Array<{ from: number; to: number }>;
  lastSearchTerm: string;
  caseSensitive: boolean;
  lastCaseSensitive: boolean;
  resultIndex: number;
  lastResultIndex: number;
  pendingFocusRafId: number | null;
  regexRejected: boolean;
  regexRejectedReason: UnsafeRegexReason | null;
  searchTruncated: boolean;
};

/**
 * 编译搜索词；**模式非法或命中 ReDoS 静态安全拒绝时返回 `null` 而不是抛错或冻结主线程**。
 */
function compileSearchRegex(
  s: string,
  disableRegex: boolean,
  caseSensitive: boolean,
  maxRegexPatternLength: number,
): { regex: RegExp | null; rejectedReason: UnsafeRegexReason | null } {
  if (!disableRegex) {
    const check = isSafeSearchRegexPattern(s, {
      maxLength: maxRegexPatternLength,
      caseSensitive,
    });
    if (!check.safe) {
      return { regex: null, rejectedReason: check.reason };
    }
  }
  try {
    return {
      regex: new RegExp(
        disableRegex ? s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : s,
        caseSensitive ? "gu" : "gui",
      ),
      rejectedReason: null,
    };
  } catch {
    return { regex: null, rejectedReason: null };
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function processSearches(
  doc: EditorState["doc"],
  pattern: RegExp,
  searchResultClass: string,
  resultIndex: number,
  maxResults: number,
  maxTimeMs: number,
): {
  decorationsToReturn: DecorationSet;
  results: Array<{ from: number; to: number }>;
  truncated: boolean;
} {
  const decorations: Decoration[] = [];
  const results: Array<{ from: number; to: number }> = [];

  const textNodesWithPosition: { text: string; pos: number }[] = [];
  let index = 0;

  doc.descendants((node, pos) => {
    if (node.isText) {
      const last = textNodesWithPosition[index];
      if (last) last.text += node.text ?? "";
      else textNodesWithPosition[index] = { text: node.text ?? "", pos };
    } else {
      index += 1;
    }
  });

  const startTime = nowMs();
  const maxIterations = Math.max(5000, maxResults * 3);
  let iterations = 0;
  let truncated = false;

  outer: for (const element of textNodesWithPosition) {
    if (!element) continue;
    const { text, pos } = element;
    pattern.lastIndex = 0;

    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      iterations += 1;
      if (iterations >= maxIterations) {
        truncated = true;
        break outer;
      }
      if ((iterations & 15) === 0 && maxTimeMs > 0 && nowMs() - startTime > maxTimeMs) {
        truncated = true;
        break outer;
      }

      if (m[0] === "") {
        // 零宽匹配按 Unicode 码点安全步进，防止死循环
        const cp = text.codePointAt(pattern.lastIndex);
        pattern.lastIndex += cp !== undefined && cp > 0xffff ? 2 : 1;
        if (pattern.lastIndex > text.length) break;
        continue;
      }

      if (m[0].trim()) {
        results.push({ from: pos + m.index, to: pos + m.index + m[0].length });
        if (results.length >= maxResults) {
          truncated = true;
          break outer;
        }
      }
    }

    if (maxTimeMs > 0 && nowMs() - startTime > maxTimeMs) {
      truncated = true;
      break;
    }
  }

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const className =
      i === resultIndex ? `${searchResultClass} ${searchResultClass}-current` : searchResultClass;
    decorations.push(Decoration.inline(r.from, r.to, { class: className }));
  }

  return { decorationsToReturn: DecorationSet.create(doc, decorations), results, truncated };
}

function bumpTransaction(state: EditorState): Transaction {
  return state.tr.setMeta(searchReplacePluginKey, { [META_FORCE]: Date.now() });
}

/** 命令回调拿到的那部分 props（只用得到这三个） */
interface SearchCommandProps {
  editor: Editor;
  tr: Transaction;
  dispatch?: (tr: Transaction) => void;
}

/**
 * 把选区落到命中上，并把焦点还给正文（严守不变量 #58）。
 */
function focusSearchHit(
  { editor, tr, dispatch }: SearchCommandProps,
  hit: { from: number; to: number },
  scroll: boolean,
): boolean {
  if (!dispatch) return true;
  if (hit.to > tr.doc.content.size) return false;

  tr.setSelection(TextSelection.create(tr.doc, hit.from, hit.to));
  if (scroll) tr.scrollIntoView();

  // 用户正在外部输入框（如查找/替换框）中通过 Enter / Shift+Enter 连续跳转时，
  // 不得把焦点偷回正文，否则下一次 Enter 会直接删除选中的命中词；点击按钮时照常交还焦点（不变量 #58）。
  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (
    (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
    !editor.view.dom.contains(active)
  ) {
    return true;
  }

  const storage = (editor.storage as unknown as { searchReplace: SearchReplaceStorage })
    .searchReplace;
  if (storage.pendingFocusRafId !== null) {
    cancelAnimationFrame(storage.pendingFocusRafId);
    storage.pendingFocusRafId = null;
  }
  storage.pendingFocusRafId = requestAnimationFrame(() => {
    storage.pendingFocusRafId = null;
    if (editor.isDestroyed || !editor.view.dom.isConnected) return;
    editor.view.focus();
  });
  return true;
}

export interface SearchReplaceOptions {
  disableRegex: boolean;
  searchResultClass: string;
  /**
   * 查找上一处/下一处、选中当前命中后是否滚入视口；默认 true。
   * 若由宿主接管滚动可设 false。
   */
  scrollIntoViewOnNavigate: boolean;
  /** 单次查找最大高亮命中数，默认 2000（超出熔断防大文档 DOM 装饰爆炸） */
  maxSearchResults?: number;
  /** 单次查找主线程时间预算（毫秒），默认 16ms（超出安全熔断防阻塞主线程） */
  maxSearchTimeMs?: number;
  /** 可选正则搜索词最大长度，默认 256 */
  maxRegexPatternLength?: number;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    setSearchReplaceTerm: {
      setSearchReplaceTerm: (term: string) => ReturnType;
    };
    setSearchReplaceReplaceTerm: {
      setSearchReplaceReplaceTerm: (replace: string) => ReturnType;
    };
    setSearchReplaceCaseSensitive: {
      setSearchReplaceCaseSensitive: (v: boolean) => ReturnType;
    };
    resetSearchReplaceIndex: {
      resetSearchReplaceIndex: () => ReturnType;
    };
    searchReplaceFindNext: {
      searchReplaceFindNext: () => ReturnType;
    };
    searchReplaceFindPrevious: {
      searchReplaceFindPrevious: () => ReturnType;
    };
    searchReplaceReplaceCurrent: {
      searchReplaceReplaceCurrent: () => ReturnType;
    };
    searchReplaceReplaceAll: {
      searchReplaceReplaceAll: () => ReturnType;
    };
    searchReplaceSelectCurrent: {
      searchReplaceSelectCurrent: () => ReturnType;
    };
  }
}

export const SearchReplace = Extension.create<SearchReplaceOptions>({
  name: "searchReplace",

  addOptions() {
    return {
      searchResultClass: "search-result",
      disableRegex: true,
      scrollIntoViewOnNavigate: true,
      maxSearchResults: DEFAULT_MAX_SEARCH_RESULTS,
      maxSearchTimeMs: undefined,
      maxRegexPatternLength: DEFAULT_MAX_REGEX_PATTERN_LENGTH,
    };
  },

  addStorage(): SearchReplaceStorage {
    return {
      searchTerm: "",
      replaceTerm: "",
      results: [],
      lastSearchTerm: "",
      caseSensitive: false,
      lastCaseSensitive: false,
      resultIndex: 0,
      lastResultIndex: 0,
      pendingFocusRafId: null,
      regexRejected: false,
      regexRejectedReason: null,
      searchTruncated: false,
    };
  },

  onDestroy() {
    const storage = (this.editor.storage as unknown as { searchReplace?: SearchReplaceStorage })
      .searchReplace;
    if (storage && storage.pendingFocusRafId !== null) {
      cancelAnimationFrame(storage.pendingFocusRafId);
      storage.pendingFocusRafId = null;
    }
  },

  addCommands() {
    const opts = this.options;
    const shouldScroll = () => opts.scrollIntoViewOnNavigate !== false;
    const storageOf = (editor: Editor) =>
      (editor.storage as unknown as { searchReplace: SearchReplaceStorage }).searchReplace;

    const bump = (tr: Transaction) =>
      tr.setMeta(searchReplacePluginKey, { [META_FORCE]: Date.now() });

    return {
      setSearchReplaceTerm:
        (searchTerm: string) =>
        ({ editor, tr, dispatch }) => {
          if (!dispatch) return true;
          storageOf(editor).searchTerm = searchTerm;
          bump(tr);
          return true;
        },
      setSearchReplaceReplaceTerm:
        (replaceTerm: string) =>
        ({ editor, tr, dispatch }) => {
          if (!dispatch) return true;
          storageOf(editor).replaceTerm = replaceTerm;
          bump(tr);
          return true;
        },
      setSearchReplaceCaseSensitive:
        (caseSensitive: boolean) =>
        ({ editor, tr, dispatch }) => {
          if (!dispatch) return true;
          storageOf(editor).caseSensitive = caseSensitive;
          bump(tr);
          return true;
        },
      resetSearchReplaceIndex:
        () =>
        ({ editor, tr, dispatch }) => {
          if (!dispatch) return true;
          storageOf(editor).resultIndex = 0;
          bump(tr);
          return true;
        },
      searchReplaceFindNext: () => (props) => {
        const { editor, tr, dispatch } = props;
        if (!dispatch) return true;
        const s = storageOf(editor);
        const nextIdx = s.resultIndex + 1;
        s.resultIndex = s.results[nextIdx] ? nextIdx : 0;
        bump(tr);
        const hit = s.results[s.resultIndex];
        if (!hit) return true;
        return focusSearchHit(props, hit, shouldScroll());
      },
      searchReplaceFindPrevious: () => (props) => {
        const { editor, tr, dispatch } = props;
        if (!dispatch) return true;
        const s = storageOf(editor);
        const prevIdx = s.resultIndex - 1;
        s.resultIndex =
          prevIdx >= 0 && s.results[prevIdx] ? prevIdx : Math.max(s.results.length - 1, 0);
        bump(tr);
        const hit = s.results[s.resultIndex];
        if (!hit) return true;
        return focusSearchHit(props, hit, shouldScroll());
      },
      searchReplaceReplaceCurrent:
        () =>
        ({ editor, tr, dispatch }) => {
          const s = storageOf(editor);
          const hit = s.results[s.resultIndex];
          if (!hit) return false;
          if (!dispatch) return true;
          bump(tr.insertText(s.replaceTerm, hit.from, hit.to));
          return true;
        },
      searchReplaceReplaceAll:
        () =>
        ({ editor, tr, dispatch }) => {
          const s = storageOf(editor);
          if (!s.results.length) return false;
          if (!dispatch) return true;
          const sorted = [...s.results].sort((a, b) => b.from - a.from);
          for (const r of sorted) {
            tr.insertText(s.replaceTerm, r.from, r.to);
          }
          bump(tr);
          return true;
        },
      searchReplaceSelectCurrent: () => (props) => {
        const s = storageOf(props.editor);
        const hit = s.results[s.resultIndex];
        if (!hit) return false;
        return focusSearchHit(props, hit, shouldScroll());
      },
    };
  },

  addProseMirrorPlugins() {
    const { editor } = this;
    const {
      searchResultClass,
      disableRegex,
      maxSearchResults = DEFAULT_MAX_SEARCH_RESULTS,
      maxSearchTimeMs,
      maxRegexPatternLength = DEFAULT_MAX_REGEX_PATTERN_LENGTH,
    } = this.options;
    const effectiveMaxTimeMs =
      maxSearchTimeMs ?? (disableRegex ? DEFAULT_MAX_LITERAL_TIME_MS : DEFAULT_MAX_REGEX_TIME_MS);

    return [
      new Plugin({
        key: searchReplacePluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr: Transaction, _oldDeco: DecorationSet) {
            const storage = (editor.storage as unknown as { searchReplace: SearchReplaceStorage })
              .searchReplace;

            const metaBump = !!(
              tr.getMeta(searchReplacePluginKey) as Record<string, unknown> | undefined
            )?.[META_FORCE];
            const forced = tr.docChanged || metaBump;

            const {
              searchTerm,
              lastSearchTerm,
              caseSensitive,
              lastCaseSensitive,
              resultIndex,
              lastResultIndex,
            } = storage;

            const termTrimmed = searchTerm.trim();

            if (
              !forced &&
              lastSearchTerm === searchTerm &&
              lastCaseSensitive === caseSensitive &&
              lastResultIndex === resultIndex &&
              !!termTrimmed
            ) {
              return _oldDeco;
            }

            storage.lastSearchTerm = searchTerm;
            storage.lastCaseSensitive = caseSensitive;
            storage.lastResultIndex = resultIndex;

            if (!termTrimmed) {
              storage.results = [];
              storage.regexRejected = false;
              storage.regexRejectedReason = null;
              storage.searchTruncated = false;
              return DecorationSet.empty;
            }

            const { regex, rejectedReason } = compileSearchRegex(
              searchTerm,
              disableRegex,
              caseSensitive,
              maxRegexPatternLength,
            );
            if (!regex) {
              storage.results = [];
              storage.regexRejected = rejectedReason !== null;
              storage.regexRejectedReason = rejectedReason;
              storage.searchTruncated = false;
              return DecorationSet.empty;
            }

            storage.regexRejected = false;
            storage.regexRejectedReason = null;

            const { decorationsToReturn, results, truncated } = processSearches(
              tr.doc,
              regex,
              searchResultClass,
              resultIndex,
              maxSearchResults,
              effectiveMaxTimeMs,
            );

            storage.results = results;
            storage.searchTruncated = truncated;

            return decorationsToReturn;
          },
        },
        props: {
          decorations(state: EditorState): DecorationSet {
            return searchReplacePluginKey.getState(state) ?? DecorationSet.empty;
          },
        },
        view() {
          let wasEditable: boolean | null = null;

          return {
            update(view) {
              const isEditable = view.editable;
              if (wasEditable === isEditable) return;

              const leftEditMode = wasEditable === true && !isEditable;
              wasEditable = isEditable;
              if (!leftEditMode) return;
              if (editor.isDestroyed) return;

              const storage = (editor.storage as unknown as { searchReplace: SearchReplaceStorage })
                .searchReplace;
              if (storage.pendingFocusRafId !== null) {
                cancelAnimationFrame(storage.pendingFocusRafId);
                storage.pendingFocusRafId = null;
              }
              if (!storage.searchTerm && !storage.replaceTerm) return;

              storage.searchTerm = "";
              storage.replaceTerm = "";
              storage.resultIndex = 0;
              storage.regexRejected = false;
              storage.regexRejectedReason = null;
              storage.searchTruncated = false;
              editor.view.dispatch(bumpTransaction(editor.state));
            },
          };
        },
      }),
    ];
  },
});
