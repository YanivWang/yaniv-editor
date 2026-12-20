/**
 * MaxLengthGuard — 零静默裁剪、动态免重建的字素簇上限守护扩展（闭环 H11）。
 *
 * 核心行为契约：
 * 1. `maxLength === undefined`（或 `< 0` / 非有限数）：不拦截任何输入；
 * 2. `maxLength >= 0`（含 `0`）：
 *    - 绝不自动裁剪初始内容或历史超长旧文档（完整保留展示）；
 *    - 始终放行携带 `BYPASS_GUARD_META` 或 `EXTERNAL_CONTENT_META` 的外部权威受控同步；
 *    - 当用户编辑事务导致 `nextCount > limit` 时：
 *      - 若 `nextCount < prevCount`（用户在超长历史旧文档中执行删减），放行！
 *      - 若 `nextCount >= prevCount`（新增输入或等长/变长替换使文档超过上限），拦截该事务并触发可选 `onExceed` 通知；
 * 3. 通过 `getMaxLength()` 动态现取，宿主运行期修改 `maxLength` prop 零 Session 重建。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

import { BYPASS_GUARD_META } from "@/capabilities/transactionGuard";
import { EXTERNAL_CONTENT_META } from "@/core/session/externalContentMeta";
import { countDocumentGraphemes, extractCountableDocumentText } from "@/utils/graphemeCount";

export interface MaxLengthExceedPayload {
  current: number;
  attempted: number;
  maxLength: number;
}

export interface MaxLengthGuardOptions {
  getMaxLength: () => number | undefined;
  onExceed?: (payload: MaxLengthExceedPayload) => void;
}

export const maxLengthGuardPluginKey = new PluginKey("yanivMaxLengthGuard");

export function normalizeMaxLengthLimit(raw: number | undefined | null): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return undefined;
  return Math.floor(raw);
}

export const MaxLengthGuard = Extension.create<MaxLengthGuardOptions>({
  name: "maxLengthGuard",

  addOptions() {
    return {
      getMaxLength: () => undefined,
      onExceed: undefined,
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;

    return [
      new Plugin({
        key: maxLengthGuardPluginKey,
        filterTransaction(tr, oldState) {
          if (!tr.docChanged) return true;
          if (tr.getMeta(BYPASS_GUARD_META) || tr.getMeta(EXTERNAL_CONTENT_META)) {
            return true;
          }
          if (tr.getMeta("yaniv:source") === "external") {
            return true;
          }

          const limit = normalizeMaxLengthLimit(options.getMaxLength());
          if (limit === undefined) return true;

          const nextCount = countDocumentGraphemes(tr.doc);
          if (nextCount <= limit) return true;

          const prevCount = countDocumentGraphemes(oldState.doc);
          // 1) 允许用户在历史超长旧文档中删减字符
          if (nextCount < prevCount) return true;

          // 2) 允许在历史超长旧文档中执行不改变任何可计数文本/换行/原子占位的纯属性或样式变更
          // （如 setNodeMarkup 展开 ToggleBlock、勾选 TaskItem、切换对齐、加粗高亮），防止超长旧文档交互死锁
          if (
            nextCount === prevCount &&
            extractCountableDocumentText(tr.doc) === extractCountableDocumentText(oldState.doc)
          ) {
            return true;
          }

          options.onExceed?.({
            current: prevCount,
            attempted: nextCount,
            maxLength: limit,
          });
          return false;
        },
      }),
    ];
  },
});
