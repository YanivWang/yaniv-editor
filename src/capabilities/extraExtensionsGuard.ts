/**
 * `extraExtensions` 稳定描述符、递归 `addExtensions()` 子树冲突检测与只读守卫、
 * 以及关闭能力 gate 时的原子节点防静默蒸发保护（闭环 B6）。
 */
import { getExtensionField, type AnyExtension, type JSONContent } from "@tiptap/core";
import { DOMParser as ProseMirrorDOMParser, type Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";

import { EditorSessionError } from "@/core/session/sessionErrors";

import { BYPASS_GUARD_META } from "./transactionGuard";

import type { Ref } from "vue";

/**
 * 稳定扩展描述符：
 * - `key` + `revision` 参与 `sessionKey` 确定性计算，避免宿主每次渲染新建扩展数组导致无限重建，
 *   同时也避免直接传同名扩展改了内部选项却漏触发重建的问题。
 */
export interface ExtraExtensionDescriptor {
  key: string;
  revision?: string | number;
  create: () => AnyExtension | ReadonlyArray<AnyExtension>;
}

export type ExtraExtensionEntry = AnyExtension | ExtraExtensionDescriptor;

export function isExtraExtensionDescriptor(
  entry: ExtraExtensionEntry,
): entry is ExtraExtensionDescriptor {
  return (
    Boolean(entry) &&
    typeof entry === "object" &&
    "key" in entry &&
    typeof entry.key === "string" &&
    "create" in entry &&
    typeof entry.create === "function" &&
    !("config" in entry)
  );
}

/**
 * 计算 `extraExtensions` 的结构化稳定签名对象（供 `computeSessionKey` JSON 确定性序列化）。
 */
export function normalizeExtraExtensionsSignature(
  entries: ReadonlyArray<ExtraExtensionEntry> | undefined,
): Array<
  { kind: "descriptor"; key: string; revision: string | number } | { kind: "raw"; name: string }
> {
  if (!entries?.length) return [];
  return entries.map((entry, index) => {
    if (isExtraExtensionDescriptor(entry)) {
      return {
        kind: "descriptor" as const,
        key: entry.key,
        revision: entry.revision ?? 0,
      };
    }
    return {
      kind: "raw" as const,
      name: entry.name || `anonymous-${index}`,
    };
  });
}

interface ExtensionWithInternals {
  name: string;
  options?: Record<string, unknown>;
  storage?: Record<string, unknown>;
  parent?: unknown;
  config?: {
    addExtensions?: (this: unknown) => AnyExtension[];
  };
  extend: (config: Record<string, unknown>) => AnyExtension;
}

/**
 * 沿 `@tiptap/core` `.extend()` 原型链安全解析 `addExtensions()` 子树（完整支持 `this.parent()`）。
 */
function resolveChildExtensions(ext: AnyExtension): AnyExtension[] | undefined {
  const internal = ext as unknown as ExtensionWithInternals;
  const addExtensions = getExtensionField<(() => AnyExtension[]) | undefined>(
    ext,
    "addExtensions",
    {
      name: internal.name,
      options: internal.options ?? {},
      storage: internal.storage ?? {},
    },
  );
  if (typeof addExtensions !== "function") return undefined;
  return addExtensions() ?? [];
}

/**
 * 递归收集内置扩展及其 `addExtensions()` 子树的全部扩展名，用于前置冲突检测。
 */
export function collectExtensionTreeNames(
  extensions: ReadonlyArray<AnyExtension>,
  target = new Set<string>(),
): Set<string> {
  for (const ext of extensions) {
    const internal = ext as unknown as ExtensionWithInternals;
    if (internal.name) {
      target.add(internal.name);
    }
    try {
      const children = resolveChildExtensions(ext);
      if (Array.isArray(children) && children.length > 0) {
        collectExtensionTreeNames(children, target);
      }
    } catch {
      // 某些复杂官方父扩展在未挂载 Editor 实例前可能依赖运行时实例，交由实例化阶段兜底
    }
  }
  return target;
}

/** ProseMirror 默认匿名插件 key 形如 `plugin$` 或 `plugin$12`，具名 PluginKey("foo") 形如 `foo$` 或 `foo$1` */
function extractExplicitPluginKeyName(plugin: Plugin): string | null {
  const rawKey =
    (plugin.spec?.key as { key?: string } | undefined)?.key ??
    (plugin as unknown as { key?: string }).key;
  if (typeof rawKey !== "string" || !rawKey) return null;
  if (/^plugin\$\d*$/.test(rawKey)) return null;
  return rawKey;
}

function createReadonlyGuardPlugin(isEditable: Readonly<Ref<boolean>>): Plugin {
  return new Plugin({
    filterTransaction(tr) {
      if (!tr.docChanged) return true;
      if (tr.getMeta(BYPASS_GUARD_META) || tr.getMeta("__uniqueIDTransaction")) return true;
      return isEditable.value;
    },
  });
}

/**
 * 为内置扩展（递归穿透 `StarterKit` 等复合扩展的 `addExtensions()` 子树）追加非侵入式具名 `PluginKey`
 * 登记探针，使 `extraExtensions` 与内置扩展（含 `history$` 等子扩展插件）发生 `PluginKey`
 * 碰撞时也能在构造阶段精准识别并归类为 `extension-conflict`。
 */
export function collectBuiltInPluginKeysProbe(
  extensions: ReadonlyArray<AnyExtension>,
  seenPluginKeys: Set<string>,
): AnyExtension[] {
  return extensions.map((ext) => {
    const internal = ext as unknown as ExtensionWithInternals;
    let probedChildren: AnyExtension[] | undefined;
    try {
      const rawChildren = resolveChildExtensions(ext);
      if (Array.isArray(rawChildren)) {
        probedChildren = collectBuiltInPluginKeysProbe(rawChildren, seenPluginKeys);
      }
    } catch {
      probedChildren = undefined;
    }

    return internal.extend({
      ...(probedChildren !== undefined
        ? {
            addExtensions() {
              return probedChildren;
            },
          }
        : {}),
      addProseMirrorPlugins() {
        const self = this as { parent?: () => Plugin[] };
        const plugins = self.parent?.() ?? [];
        for (const p of plugins) {
          const explicitKey = extractExplicitPluginKeyName(p);
          if (explicitKey) {
            seenPluginKeys.add(explicitKey);
          }
        }
        return plugins;
      },
    });
  });
}

function guardSingleExtraExtension(
  ext: AnyExtension,
  isEditable: Readonly<Ref<boolean>>,
  seenNames: Set<string>,
  seenPluginKeys: Set<string>,
): AnyExtension {
  const internal = ext as unknown as ExtensionWithInternals;
  const extName = internal.name;

  if (extName) {
    if (seenNames.has(extName)) {
      throw new EditorSessionError(
        "extension-conflict",
        `Duplicate extension name "${extName}" detected in extraExtensions`,
        { conflictKey: extName },
      );
    }
    seenNames.add(extName);
  }

  const rawChildren = resolveChildExtensions(ext);
  const guardedChildren =
    rawChildren !== undefined
      ? rawChildren.map((child) =>
          guardSingleExtraExtension(child, isEditable, seenNames, seenPluginKeys),
        )
      : undefined;

  return internal.extend({
    ...(guardedChildren !== undefined
      ? {
          addExtensions() {
            return guardedChildren;
          },
        }
      : {}),
    addProseMirrorPlugins() {
      const self = this as { parent?: () => Plugin[] };
      const parentPlugins = self.parent?.() ?? [];
      for (const p of parentPlugins) {
        const explicitKey = extractExplicitPluginKeyName(p);
        if (explicitKey) {
          if (seenPluginKeys.has(explicitKey)) {
            throw new EditorSessionError(
              "extension-conflict",
              `Conflicting ProseMirror PluginKey "${explicitKey}" in extension "${extName || "unknown"}"`,
              { conflictKey: explicitKey },
            );
          }
          seenPluginKeys.add(explicitKey);
        }
      }
      return [...parentPlugins, createReadonlyGuardPlugin(isEditable)];
    },
  });
}

/**
 * 实例化 `extraExtensions` 描述符，递归遍历 `addExtensions()` 子树完成重名/PluginKey 冲突检测
 * 并为整棵子树统一挂载 `preview` 只读事务守卫。
 */
export function resolveAndGuardExtraExtensions(
  entries: ReadonlyArray<ExtraExtensionEntry> | undefined,
  builtInExtensions: ReadonlyArray<AnyExtension>,
  isEditable: Readonly<Ref<boolean>>,
  seenPluginKeys: Set<string>,
): AnyExtension[] {
  if (!entries?.length) return [];

  const seenNames = collectExtensionTreeNames(builtInExtensions);
  const rawList: AnyExtension[] = [];

  for (const entry of entries) {
    if (isExtraExtensionDescriptor(entry)) {
      if (!entry.key.trim()) {
        throw new EditorSessionError(
          "extension-conflict",
          "ExtraExtensionDescriptor requires a non-empty key",
        );
      }
      const created = entry.create();
      if (Array.isArray(created)) {
        rawList.push(...created);
      } else if (created) {
        rawList.push(created as AnyExtension);
      }
    } else if (entry) {
      rawList.push(entry);
    }
  }

  return rawList.map((ext) =>
    guardSingleExtraExtension(ext, isEditable, seenNames, seenPluginKeys),
  );
}

/** 无子内容、一旦 Schema 移除对应节点即会永久蒸发用户数据的受保护原子节点集合 */
const PROTECTED_ATOMIC_NODE_TYPES = new Set(["image", "video", "math", "embed", "mention"]);

function collectProtectedNodesFromJson(node: JSONContent | undefined, found: Set<string>): void {
  if (!node || typeof node !== "object") return;
  if (typeof node.type === "string" && PROTECTED_ATOMIC_NODE_TYPES.has(node.type)) {
    found.add(node.type);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectProtectedNodesFromJson(child, found);
    }
  }
}

function collectProtectedNodesFromHtml(
  html: string,
  previousSchema: Schema | null,
  found: Set<string>,
): void {
  if (!html || typeof window === "undefined" || typeof window.DOMParser !== "function") return;
  if (previousSchema) {
    try {
      const body = new window.DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
      const doc = ProseMirrorDOMParser.fromSchema(previousSchema).parse(body);
      doc.descendants((node) => {
        if (
          PROTECTED_ATOMIC_NODE_TYPES.has(node.type.name) ||
          (node.isAtom && node.type.name !== "hardBreak" && node.type.name !== "text")
        ) {
          found.add(node.type.name);
        }
      });
      return;
    } catch {
      // 回退至 DOM 标签特征扫描
    }
  }

  const doc = new window.DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  if (doc.querySelector("img")) found.add("image");
  if (doc.querySelector("video")) found.add("video");
  if (doc.querySelector('[data-type="math"]')) found.add("math");
  if (doc.querySelector('[data-type="embed"]')) found.add("embed");
  if (doc.querySelector('[data-type="mention"]')) found.add("mention");
}

/**
 * 运行时关闭能力 gate 重建 Schema 前的原子节点保护：
 * 若当前编辑快照包含在新 Schema 中已不存在的无子原子节点（如 `image`、`mention`、`math`、`video`、`embed`），
 * 显式抛出 `content-incompatible` 错误并保留 `lastGoodSnapshot`，绝不静默丢弃用户数据。
 */
export function assertNoIncompatibleAtomicNodes(
  snapshot: JSONContent | string | null,
  previousSchema: Schema | null,
  nextSchema: Schema,
): void {
  if (!snapshot) return;

  const presentAtomicTypes = new Set<string>();
  if (typeof snapshot === "string") {
    collectProtectedNodesFromHtml(snapshot, previousSchema, presentAtomicTypes);
  } else {
    collectProtectedNodesFromJson(snapshot, presentAtomicTypes);
    if (previousSchema) {
      // 同时识别来自第三方 extraExtensions 的自定义无子原子节点
      const walkCustomAtoms = (n: JSONContent) => {
        if (typeof n.type === "string") {
          const prevType = previousSchema.nodes[n.type];
          if (prevType?.isAtom && n.type !== "hardBreak" && n.type !== "text") {
            presentAtomicTypes.add(n.type);
          }
        }
        n.content?.forEach(walkCustomAtoms);
      };
      walkCustomAtoms(snapshot);
    }
  }

  if (presentAtomicTypes.size === 0) return;

  const validNextNodes = new Set(Object.keys(nextSchema.nodes));
  const incompatible = [...presentAtomicTypes]
    .filter((type) => {
      if (validNextNodes.has(type)) return false;
      // 若提供了迁移前的 previousSchema，仅在原本该节点受旧 Schema 支持、现因关闭 gate 被移除时才拦截
      if (previousSchema && !previousSchema.nodes[type]) return false;
      return true;
    })
    .sort();

  if (incompatible.length > 0) {
    throw new EditorSessionError(
      "content-incompatible",
      `Cannot disable capability while document contains atomic node(s): ${incompatible.join(", ")}`,
      { incompatibleNodes: incompatible },
    );
  }
}
