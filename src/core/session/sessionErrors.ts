/**
 * 编辑器会话（Session）细化错误分类与可观测诊断模型（闭环 B6）。
 */

export type EditorSessionErrorKind =
  "dependency-missing" | "extension-conflict" | "content-incompatible" | "runtime-error";

export interface EditorSessionErrorDiagnostic {
  kind: EditorSessionErrorKind;
  message: string;
  /** `extension-conflict` 时的冲突扩展名或 PluginKey 标识 */
  conflictKey?: string;
  /** `content-incompatible` 时当前文档中即将因关闭 gate 而丢失的原子节点类型列表 */
  incompatibleNodes?: string[];
  /** `dependency-missing` 时缺失的依赖包名 */
  missingPackage?: string;
  cause?: unknown;
}

export class EditorSessionError extends Error {
  readonly kind: EditorSessionErrorKind;
  readonly conflictKey?: string;
  readonly incompatibleNodes?: string[];
  readonly missingPackage?: string;

  constructor(
    kind: EditorSessionErrorKind,
    message: string,
    extra?: {
      conflictKey?: string;
      incompatibleNodes?: string[];
      missingPackage?: string;
      cause?: unknown;
    },
  ) {
    super(message, extra?.cause !== undefined ? { cause: extra.cause } : undefined);
    this.name = "EditorSessionError";
    this.kind = kind;
    this.conflictKey = extra?.conflictKey;
    this.incompatibleNodes = extra?.incompatibleNodes;
    this.missingPackage = extra?.missingPackage;
  }

  toDiagnostic(): EditorSessionErrorDiagnostic {
    return {
      kind: this.kind,
      message: this.message,
      ...(this.conflictKey ? { conflictKey: this.conflictKey } : {}),
      ...(this.incompatibleNodes?.length ? { incompatibleNodes: this.incompatibleNodes } : {}),
      ...(this.missingPackage ? { missingPackage: this.missingPackage } : {}),
      ...(this.cause !== undefined ? { cause: this.cause } : {}),
    };
  }
}

export function classifySessionError(
  error: unknown,
  fallbackMessage: string,
): EditorSessionErrorDiagnostic {
  if (error instanceof EditorSessionError) {
    return error.toDiagnostic();
  }

  if (error instanceof Error) {
    const msg = error.message || fallbackMessage;
    if (
      /Cannot find module|Failed to fetch dynamically imported module|ERR_MODULE_NOT_FOUND/i.test(
        msg,
      )
    ) {
      return {
        kind: "dependency-missing",
        message: msg,
        cause: error,
      };
    }
    if (/Adding different instances of a keyed plugin|Duplicate extension/i.test(msg)) {
      return {
        kind: "extension-conflict",
        message: msg,
        cause: error,
      };
    }
    return {
      kind: "runtime-error",
      message: msg,
      cause: error,
    };
  }

  return {
    kind: "runtime-error",
    message: typeof error === "string" && error ? error : fallbackMessage,
    cause: error,
  };
}
