// How a mail is put together: the text, the signature, then the mail it answers. Pure: the compose screen and the mail API (docs/36) use the
// same functions, so a mail sent through the API looks like one sent from the screen.

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Msg = { direction: string; from_name?: string | null; from_email: string; sent_at: string | Date; html_body?: string | null; text_body?: string | null };

/** The message a reply to a thread answers: the newest one that came from somebody else, else the newest one. Messages are oldest first. */
export function replyTarget<T extends { direction: string; from_email: string }>(messages: T[], mailboxEmail?: string | null): { target: T | null; incoming: boolean } {
  const incoming = messages.slice().reverse().find(m => m.direction === 'incoming' && m.from_email !== mailboxEmail);
  return { target: incoming ?? messages[messages.length - 1] ?? null, incoming: !!incoming };
}

export type Quote = { header: string; html: string };

/** The earlier mail as it is quoted. `timeZone`: only the server needs one (the browser has the reader's own). */
export function quoteOf(m: Msg, timeZone?: string): Quote {
  const when = new Date(m.sent_at).toLocaleString('ja-JP', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
  return {
    header: `${when}、${m.from_name || m.from_email || ''}:`,
    html: m.html_body || `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(m.text_body || '')}</pre>`,
  };
}

/** Plain text as the editor would hold it: a blank line starts a paragraph, a line break stays one. */
export function textToHtml(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/).filter(Boolean).map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
}

/** Body, signature ('' = none), quote: always in this order. */
export function buildMailBody(a: { html: string; text: string; signature: string; quote?: Quote | null }): { html: string; text: string } {
  let html = a.html;
  if (a.signature) html += `<p>${escapeHtml(a.signature).replace(/\r?\n/g, '<br>')}</p>`;
  if (a.quote) {
    html += `<p style="color:#6b7280;font-size:12px;margin-top:16px">${escapeHtml(a.quote.header)}</p><blockquote style="border-left:3px solid #d1d5db;margin:8px 0;padding:4px 12px;color:#6b7280">${a.quote.html}</blockquote>`;
  }
  return { html, text: a.signature ? `${a.text}\n\n${a.signature}` : a.text };
}
