/**
 * 纯字符串 Office / WPS 剪贴板 HTML 签名识别（无 DOM 依赖、无模块级副作用，供 office-paste 与 /markdown 共用）。
 */
export function isOfficeHtml(html: string): boolean {
  if (!html) return false;
  const n = html.toLowerCase();
  const hasMsOfficeSignature =
    (n.includes("microsoft-com") && n.includes("office")) ||
    n.includes("urn:schemas-microsoft-com:office") ||
    n.includes("class=mso") ||
    n.includes('class="mso') ||
    n.includes("mso-") ||
    n.includes("w:worddocument");

  const hasWpsSignature =
    n.includes("wps office") ||
    n.includes("kingsoft") ||
    n.includes("xmlns:wps") ||
    n.includes('name="generator" content="wps');

  return hasMsOfficeSignature || hasWpsSignature;
}
