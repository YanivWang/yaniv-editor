/**
 * Math Rendering
 * @description KaTeX 渲染的纯函数封装，供 MathNodeView 使用。
 *
 * 零顶层 `katex` 静态导入（PLAN-v0.4.0 B1）：
 * - 通过 `optionalPeer.ts` 的 `ensureKatexPeerLoaded()` 动态加载并校验 `renderToString` 导出符号；
 * - 若宿主未安装可选依赖 `katex`（或 Vite 生产返回空 shim），优雅降级为安全转义的 LaTeX 源码文本，
 *   绝不导致宿主构建失败或编辑器 Session 降为 `"error"`。
 */
import { escapeHtml } from "@/utils/escapeHtml";
import { ensureKatexPeerLoaded, getLoadedKatexPeer, type KatexPeerApi } from "@/utils/optionalPeer";

import { DEFAULT_KATEX_OPTIONS } from "./types";

import type { KatexRenderOptions } from "./types";

export interface MathRenderResult {
  /** 可直接注入 `v-html` 的 HTML 片段 */
  html: string;
  /** 渲染失败时的错误文案；成功或无 KaTeX 安全降级时为 `null` */
  error: string | null;
}

const MAX_LATEX_INPUT_LENGTH = 10_000;

export { ensureKatexPeerLoaded };

/**
 * 渲染 LaTeX。
 *
 * @param latex 公式源码；非字符串（来自宿主传入的畸形 JSON）按空串处理
 * @param displayMode 块级公式为 `true`
 * @param options 扩展选项里的 KaTeX 配置，缺省项由 `DEFAULT_KATEX_OPTIONS` 补齐（`trust` 强制锁定 `false`）
 * @param emptyLabel 公式为空时显示的占位文案
 * @param explicitKatex 可选显式传入的 KaTeX 实例（缺省读取已预加载的 `getLoadedKatexPeer()`）
 */
export function renderMath(
  latex: unknown,
  displayMode: boolean,
  options: KatexRenderOptions | undefined,
  emptyLabel: string,
  explicitKatex?: KatexPeerApi | null,
): MathRenderResult {
  const source = typeof latex === "string" ? latex : "";

  if (!source.trim()) {
    return {
      html: `<span class="math-placeholder">${escapeHtml(emptyLabel)}</span>`,
      error: null,
    };
  }

  if (source.length > MAX_LATEX_INPUT_LENGTH) {
    const msg = `LaTeX exceeds maximum length (${MAX_LATEX_INPUT_LENGTH})`;
    return {
      html: `<span class="math-error">${escapeHtml(msg)}</span>`,
      error: msg,
    };
  }

  const katexApi = explicitKatex !== undefined ? explicitKatex : getLoadedKatexPeer();
  if (!katexApi) {
    // 宿主未安装可选依赖 katex 或异步模块尚未落地：输出安全转义的源码文本，不抛错
    return {
      html: `<code class="math-fallback">${escapeHtml(source)}</code>`,
      error: null,
    };
  }

  try {
    return {
      html: katexApi.renderToString(source, {
        ...DEFAULT_KATEX_OPTIONS,
        ...options,
        // 安全铁律：即便外部 options 误传 trust: true，仍强制锁定 trust: false 防御 \href / \htmlData XSS
        trust: false,
        displayMode,
      }),
      error: null,
    };
  } catch (e) {
    const error = e instanceof Error ? e.message : "Render error";
    return { html: `<span class="math-error">${escapeHtml(error)}</span>`, error };
  }
}

/**
 * 先确保尝试动态加载 `katex` 后再执行渲染。
 */
export async function renderMathAsync(
  latex: unknown,
  displayMode: boolean,
  options: KatexRenderOptions | undefined,
  emptyLabel: string,
): Promise<MathRenderResult> {
  const katexApi = await ensureKatexPeerLoaded();
  return renderMath(latex, displayMode, options, emptyLabel, katexApi);
}
