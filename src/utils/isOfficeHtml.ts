/** 仅提取 HTML 标签/属性/注释与 `<style>` 样式块，彻底剥离正文纯文本防误判。 */
export function extractHtmlMarkupTokens(html: string): string[] {
  if (!html) return [];
  const parts: string[] = [];
  for (let i = 0, len = html.length; i < len;) {
    const open = html.indexOf("<", i);
    if (open === -1) break;
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      parts.push(end === -1 ? html.slice(open) : html.slice(open, end + 3));
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    const nextCh = html[open + 1];
    if (!nextCh || !/[a-zA-Z/!?]/.test(nextCh)) {
      i = open + 1;
      continue;
    }
    let j = open + 1;
    let quote = "";
    for (; j < len; j += 1) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
    }
    if (j >= len) break;
    const tag = html.slice(open, j + 1);
    parts.push(tag);
    i = j + 1;
    if (/^<\s*style\b/i.test(tag) && !tag.endsWith("/>")) {
      const closeRel = html.slice(i).toLowerCase().indexOf("</style");
      if (closeRel !== -1) {
        parts.push(html.slice(i, i + closeRel));
        i += closeRel;
      }
    }
  }
  return parts;
}

export function extractHtmlMarkupOnly(html: string): string {
  return extractHtmlMarkupTokens(html).join(" ");
}

const OFFICE_MARKUP_RE =
  /urn:schemas-microsoft-com:office|class=["']?mso|mso-|w:worddocument|wps office|kingsoft|xmlns:wps|name="generator" content="wps/;

export function isOfficeHtml(html: string): boolean {
  if (!html) return false;
  const n = extractHtmlMarkupOnly(html).toLowerCase();
  if (!n) return false;
  return OFFICE_MARKUP_RE.test(n) || (n.includes("microsoft-com") && n.includes("office"));
}
