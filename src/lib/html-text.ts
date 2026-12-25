// HTML mail bodies as plain text.

const unescape = (s: string) => s
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

const withoutCode = (html: string) => html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '');

/** All on one line: for a prompt, where only the words matter. */
export function htmlToText(html: string): string {
  return unescape(withoutCode(html).replace(/<[^>]+>/g, ' ')).replace(/\s{2,}/g, ' ').trim();
}

/** With its lines kept: for somebody who reads the mail (the mail API, docs/36). */
export function htmlToLines(html: string): string {
  const text = withoutCode(html).replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table|pre)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '');
  return unescape(text).split('\n').map(l => l.replace(/[ \u00a0]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
