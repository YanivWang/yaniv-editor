import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import type { Step } from "@tiptap/pm/transform";

export interface DocRange {
  from: number;
  to: number;
}

const MAX_MERGED_RANGES = 64;
const FULL_SCAN_RATIO = 0.75;

/**
 * 提取单条 Step 在该步新文档坐标系下触及的区间（安全 Fail-Closed）：
 * - `ReplaceStep` / `ReplaceAroundStep`：取 `step.getMap()` 全部 `[newStart, newEnd]`；
 * - `AddMarkStep` / `RemoveMarkStep`：取 `from..to`；
 * - `AttrStep` / `AddNodeMarkStep` / `RemoveNodeMarkStep`：取 `pos..pos+1`；
 * - `DocAttrStep`：仅改顶层 doc 属性，返回 `[]`；
 * - 未知自定义 Step：返回 `null` 触发全树扫描。
 */
function extractStepRanges(step: Step): DocRange[] | null {
  const ranges: DocRange[] = [];
  step.getMap().forEach((_os, _oe, ns, ne) => {
    ranges.push({ from: ns, to: ne });
  });
  if (ranges.length) return ranges;

  const s = step as unknown as {
    jsonID?: unknown;
    from?: unknown;
    to?: unknown;
    pos?: unknown;
    toJSON?: () => { stepType?: string };
  };
  const stepType = typeof s.jsonID === "string" ? s.jsonID : s.toJSON?.().stepType;
  if (
    (stepType === "addMark" || stepType === "removeMark") &&
    typeof s.from === "number" &&
    typeof s.to === "number" &&
    Number.isFinite(s.from) &&
    Number.isFinite(s.to)
  ) {
    return [{ from: s.from, to: s.to }];
  }
  if (
    (stepType === "attr" || stepType === "addNodeMark" || stepType === "removeNodeMark") &&
    typeof s.pos === "number" &&
    Number.isFinite(s.pos)
  ) {
    return [{ from: s.pos, to: s.pos + 1 }];
  }
  if (stepType === "docAttr") return [];
  return null;
}

/** 将无序区间夹紧、排序并合并重叠或相邻区间 */
export function mergeDocRanges(ranges: readonly DocRange[], docSize: number): DocRange[] {
  if (!ranges.length || docSize <= 0) return [];
  const sorted = ranges
    .map((r) => ({
      from: Math.max(0, Math.min(docSize, r.from)),
      to: Math.max(0, Math.min(docSize, r.to)),
    }))
    .sort((a, b) => a.from - b.from || a.to - b.to);

  const out: DocRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i];
    const prev = out[out.length - 1];
    if (cur.from <= prev.to) {
      if (cur.to > prev.to) prev.to = cur.to;
    } else {
      out.push(cur);
    }
  }
  return out;
}

/** 收集一组 Transaction 在最终 `newDoc` 坐标系下的精确变更区间（含 1 格边界扩张） */
export function collectChangedRanges(
  transactions: readonly Transaction[],
  newDoc: ProseMirrorNode,
): DocRange[] {
  const size = newDoc.content.size;
  if (size <= 0) return [];
  const full: DocRange[] = [{ from: 0, to: size }];
  const raw: DocRange[] = [];

  for (let ti = 0; ti < transactions.length; ti += 1) {
    const tr = transactions[ti];
    if (!tr.docChanged) continue;
    const { steps, mapping } = tr;
    for (let si = 0; si < steps.length; si += 1) {
      const stepRanges = extractStepRanges(steps[si]);
      if (stepRanges === null) return full;
      for (const r of stepRanges) {
        let { from, to } = r;
        for (let j = si + 1; j < mapping.maps.length; j += 1) {
          from = mapping.maps[j].map(from, -1);
          to = mapping.maps[j].map(to, 1);
        }
        for (let nt = ti + 1; nt < transactions.length; nt += 1) {
          if (!transactions[nt].docChanged) continue;
          from = transactions[nt].mapping.map(from, -1);
          to = transactions[nt].mapping.map(to, 1);
        }
        raw.push({ from: from - 1, to: to + 1 });
      }
    }
  }

  const merged = mergeDocRanges(raw, size);
  if (!merged.length) return [];
  if (merged.length > MAX_MERGED_RANGES) return full;
  let covered = 0;
  for (const r of merged) covered += r.to - r.from;
  return covered >= size * FULL_SCAN_RATIO ? full : merged;
}

/** 仅遍历受变更区间影响的节点（按 `pos` 去重），大范围变更自动退回全树 `descendants` */
export function forEachChangedNode(
  transactions: readonly Transaction[],
  newDoc: ProseMirrorNode,
  visitor: (node: ProseMirrorNode, pos: number) => boolean | void,
): void {
  const ranges = collectChangedRanges(transactions, newDoc);
  if (!ranges.length) return;
  if (ranges.length === 1 && ranges[0].from === 0 && ranges[0].to >= newDoc.content.size) {
    newDoc.descendants((node, pos) => visitor(node, pos));
    return;
  }
  const visited = new Set<number>();
  for (const r of ranges) {
    if (r.from >= r.to) continue;
    newDoc.nodesBetween(r.from, r.to, (node, pos) => {
      if (visited.has(pos)) return true;
      visited.add(pos);
      return visitor(node, pos);
    });
  }
}

function childOffset(doc: ProseMirrorNode, index: number): number {
  let off = 0;
  for (let i = 0; i < index; i += 1) off += doc.child(i).nodeSize;
  return off;
}

/** 将变更区间/光标点对齐至完整顶层块（depth = 1）范围并合并去重 */
export function collectTopLevelBlockRanges(
  doc: ProseMirrorNode,
  ranges: readonly DocRange[],
): DocRange[] {
  const size = doc.content.size;
  const maxIdx = doc.childCount - 1;
  if (size <= 0 || maxIdx < 0 || !ranges.length) return [];

  const blocks: DocRange[] = [];
  for (const r of ranges) {
    const start = Math.max(0, Math.min(size, r.from));
    const end = Math.max(start, Math.min(size, r.to));
    const $s = doc.resolve(start);
    const $e = doc.resolve(end);

    let first = Math.min($s.index(0), maxIdx);
    let last = Math.min($e.index(0), maxIdx);
    if ($e.depth === 0 && last > 0 && end === start) first = Math.max(0, first - 1);
    if (last < first) last = first;

    const from = $s.depth >= 1 && first === $s.index(0) ? $s.before(1) : childOffset(doc, first);
    const to =
      $e.depth >= 1 && last === $e.index(0)
        ? $e.after(1)
        : childOffset(doc, last) + doc.child(last).nodeSize;
    if (to > from) blocks.push({ from, to });
  }
  return mergeDocRanges(blocks, size);
}
