/**
 * HTTP `Accept` header content negotiation for Markdown twins.
 *
 * Returns true only when `text/markdown` is explicitly listed with a positive
 * quality factor strictly greater than any explicit `text/html` quality factor
 * (RFC 9110 §12.5.1). Standard browsers (`text/html,application/xhtml+xml,...`)
 * and tie preferences (`text/html, text/markdown`) always stay on HTML.
 */
export function prefersMarkdown(accept: string | null | undefined): boolean {
  if (!accept) return false;
  let mdQ = 0;
  let htmlQ = 0;

  for (const part of accept.split(',')) {
    const segments = part.trim().split(';');
    const mediaType = segments[0]?.trim().toLowerCase();
    if (mediaType !== 'text/markdown' && mediaType !== 'text/html') continue;

    let q = 1;
    for (let i = 1; i < segments.length; i++) {
      const m = /^q\s*=\s*(\d(?:\.\d{0,3})?)$/i.exec(segments[i].trim());
      if (m) {
        const parsed = Number(m[1]);
        if (!Number.isNaN(parsed)) q = Math.min(1, Math.max(0, parsed));
      }
    }

    if (mediaType === 'text/markdown') mdQ = Math.max(mdQ, q);
    if (mediaType === 'text/html') htmlQ = Math.max(htmlQ, q);
  }

  return mdQ > 0 && mdQ > htmlQ;
}
