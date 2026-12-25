// Whose signature goes under a mail, and whether a body already carries it. Pure: used by the screen's routes and by the mail API (docs/36).

/** What is put under a person's mails: the signature they saved; never saved = their name and address; saved empty = none (''). */
export function effectiveSignature(u: { name?: string | null; email?: string | null; signature?: string | null }): string {
  return u.signature ?? (u.name ? `${u.name}${u.email ? '\n' + u.email : ''}` : '');
}

/** A line as it is compared: full-width and half-width alike, spaces dropped. */
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
/** "---", "=====", "―――": a rule drawn above or below a signature. Says nothing about whose it is. */
const isRule = (s: string) => /^[-=_*~#+.‐-―─━ー]+$/.test(s);

type Line = { text: string; at: number };
const meaningful = (s: string): Line[] => s.split(/\r?\n/).map((l, at) => ({ text: norm(l), at })).filter(l => l.text !== '' && !isRule(l.text));

/** How many lines above the length of the signature still count as the end of the body. */
const TAIL_EXTRA = 3;

/**
 * An AI that writes a mail tends to sign it, and the server signs it too. So the end of the body is looked at first:
 *  - `none`: no signature there; the body stays as it is
 *  - `same`: it ends with exactly this signature; `body` is the body without it (the server adds it once, in its place)
 *  - `mixed`: parts of it are there (two lines or more, or its last line is a line of the signature), but not the same: whoever wrote it has to take them out
 */
export function checkBodySignature(body: string, signature: string): { found: 'none' | 'same' | 'mixed'; body: string } {
  const sig = meaningful(signature).map(l => l.text);
  const lines = meaningful(body);
  if (sig.length === 0 || lines.length === 0) return { found: 'none', body };

  const end = lines.slice(-sig.length);
  if (end.length === sig.length && end.every((l, i) => l.text === sig[i])) {
    const raw = body.split(/\r?\n/).slice(0, end[0].at);
    while (raw.length > 0 && (raw[raw.length - 1].trim() === '' || isRule(norm(raw[raw.length - 1])))) raw.pop();
    return { found: 'same', body: raw.join('\n') };
  }

  const known = new Set(sig);
  const hits = new Set(lines.slice(-(sig.length + TAIL_EXTRA)).filter(l => known.has(l.text)).map(l => l.text));
  return { found: hits.size >= 2 || known.has(lines[lines.length - 1].text) ? 'mixed' : 'none', body };
}
