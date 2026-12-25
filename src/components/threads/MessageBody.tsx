'use client';
// The text of one mail. HTML mail is shown in an iframe that runs no scripts; what was quoted from earlier mail is folded away.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FIT_CSS, fitMail } from '@/lib/mail/fit-body';

// Detect if HTML email contains quoted/previous content
function htmlHasQuote(html: string): boolean {
  return /<blockquote/i.test(html)
    || /class="gmail_quote"/i.test(html)
    || /class="gmail_extra"/i.test(html)
    || /class="yahoo_quoted"/i.test(html)
    || /id="divRplyFwdMsg"/i.test(html)
    || /id="appendonsend"/i.test(html);
}

// Find the line index where quoted content begins in plain text
function findTextQuoteBoundary(text: string): number | null {
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    // Classic "> " quoting
    if (line.startsWith('>')) {
      return i > 1 && lines[i - 1].trim() === '' ? i - 1 : i;
    }
    // "On [date], [name] wrote:" (single or two-line version)
    const twoLine = line + ' ' + (lines[i + 1] || '');
    if (/^On .{5,250} wrote:\s*$/.test(twoLine) || /^On .{5,250} wrote:\s*$/.test(line)) {
      return i > 1 && lines[i - 1].trim() === '' ? i - 1 : i;
    }
    // Outlook-style separators
    if (/_{10,}/.test(line) || /^-{5,}\s*(Original Message|転送済みのメッセージ)\s*-{5,}$/i.test(line)) {
      return i > 1 && lines[i - 1].trim() === '' ? i - 1 : i;
    }
  }
  return null;
}

// A line drawn with characters (━━━, ----, ====) is made for a wide window: on a phone it would wrap into a second, shorter one
const DRAWN_LINE = /^([ \t]*[━─―=＝\-－_＿*＊~〜・◆■□◇]{12,}[ \t]*)$/m;

function textBody(text: string, onEmail?: (addr: string) => void) {
  return text.split(DRAWN_LINE).map((part, i) => (i % 2
    // a block takes a line by itself: the line break after it is already there
    ? <span key={i} className="block overflow-hidden whitespace-pre">{part}</span>
    : <Fragment key={i}>{linkifyText(i > 0 ? part.replace(/^\n/, '') : part, onEmail)}</Fragment>));
}

function linkifyText(text: string, onEmail?: (addr: string) => void): (string | JSX.Element)[] {
  const parts: (string | JSX.Element)[] = [];
  const re = /(https?:\/\/\S+)|([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  let lastIndex = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    if (match[1]) {
      const url = match[1].replace(/[.,!?;:'")\]>]+$/, '');
      parts.push(<a key={match.index} href={url} target="_blank" rel="noopener noreferrer" className="text-mark hover:underline break-all">{url}</a>);
    } else {
      const addr = match[2];
      parts.push(<a key={match.index} href={`mailto:${addr}`} onClick={e => { e.preventDefault(); onEmail?.(addr); }} className="text-mark hover:underline break-all">{addr}</a>);
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

export default function MessageBody({ html, text }: { html: string | null; text: string | null }) {
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const router = useRouter();
  const composeTo = (addr: string) => router.push(`/threads?compose=${encodeURIComponent(addr)}`);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const undoFit = useRef<(() => void) | null>(null);
  const fit = useCallback(() => {
    const frame = frameRef.current, doc = frame?.contentDocument;
    if (!frame || !doc?.body || !frame.clientWidth) return;
    undoFit.current?.();
    undoFit.current = fitMail(doc, frame.clientWidth);
    // The iframe keeps the browser's default 150px height until we size it, and documentElement.scrollHeight is never smaller than
    // the iframe viewport. Collapse it first so the measurement is the mail's own height (margins included) and a short mail does
    // not keep a large empty area below it.
    frame.style.height = '0px';
    frame.style.height = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight) + 'px';
  }, []);
  // the phone was turned, or the window made wider
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let width = frame.clientWidth;
    const watch = new ResizeObserver(() => { if (frame.clientWidth !== width) { width = frame.clientWidth; fit(); } });
    watch.observe(frame);
    return () => watch.disconnect();
  }, [fit, html, quoteExpanded]);

  const quoteToggleClass = 'mt-2 inline-flex min-h-10 items-center gap-1.5 rounded-md bg-soft px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-line focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-7';

  if (html) {
    const hasQuote = htmlHasQuote(html);
    const quoteHideStyle = !quoteExpanded && hasQuote
      ? 'blockquote,.gmail_quote,.gmail_extra,.yahoo_quoted,[id="divRplyFwdMsg"],[id="appendonsend"]{display:none!important}'
      : '';
    const srcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><style>
html,body{margin:0;padding:0}
body{font-family:'Hiragino Sans','Noto Sans JP','Noto Sans CJK JP','Yu Gothic UI',Meiryo,system-ui,sans-serif;font-size:15px;line-height:1.8;color:#171b22;word-break:break-word;overflow-wrap:break-word}
a{color:#2257d6}img{max-width:100%!important;height:auto!important}
table{max-width:100%!important}td,th{word-break:normal;overflow-wrap:break-word}th{white-space:nowrap}
blockquote{border-left:2px solid #c9ced6;margin:8px 0;padding:4px 12px;color:#5f6773}
pre{white-space:pre-wrap;font-family:inherit;word-break:break-word}
${FIT_CSS}
${quoteHideStyle}
</style></head><body>${html}</body></html>`;
    return (
      <div>
        <iframe
          ref={frameRef}
          key={quoteExpanded ? 'expanded' : 'collapsed'}
          srcDoc={srcDoc}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          className="w-full border-0 block"
          style={{ minHeight: 24 }}
          onLoad={(e) => {
            const doc = e.currentTarget.contentDocument;
            if (!doc) return;
            undoFit.current = null; // a new document: nothing was changed in it yet
            fit();
            // many mails carry images without width/height, so the size is only final once they arrive
            for (const img of Array.from(doc.images)) {
              if (img.complete) continue;
              img.addEventListener('load', fit, { once: true });
              img.addEventListener('error', fit, { once: true });
            }
            doc.addEventListener('click', (ev) => {
              const a = (ev.target as HTMLElement)?.closest?.('a[href^="mailto:"]') as HTMLAnchorElement | null;
              if (a) {
                ev.preventDefault();
                const addr = decodeURIComponent(a.getAttribute('href')!.slice(7).split('?')[0].split(',')[0]);
                composeTo(addr);
              }
            });
          }}
          title="メール本文"
        />
        {hasQuote && (
          <button
            type="button"
            aria-expanded={quoteExpanded}
            onClick={() => setQuoteExpanded(v => !v)}
            className={quoteToggleClass}
          >
            <span className="tracking-widest leading-none">···</span>
            {quoteExpanded ? '引用を閉じる' : '前のメールを表示'}
          </button>
        )}
      </div>
    );
  }

  if (text) {
    const boundary = findTextQuoteBoundary(text);
    const bodyClass = 'whitespace-pre-wrap break-words font-sans text-[15px] leading-[1.8] text-ink';
    if (boundary === null) {
      return <pre className={bodyClass}>{textBody(text, composeTo)}</pre>;
    }
    const lines = text.split('\n');
    const main = lines.slice(0, boundary).join('\n').trimEnd();
    const quote = lines.slice(boundary).join('\n');
    return (
      <div>
        <pre className={bodyClass}>{textBody(main, composeTo)}</pre>
        <button
          type="button"
          aria-expanded={quoteExpanded}
          onClick={() => setQuoteExpanded(v => !v)}
          className={quoteToggleClass}
        >
          <span className="tracking-widest leading-none">···</span>
          {quoteExpanded ? '引用を閉じる' : '前のメールを表示'}
        </button>
        {quoteExpanded && (
          <pre className="mt-3 whitespace-pre-wrap break-words border-l-2 border-edge pl-3 font-sans text-[15px] leading-[1.8] text-ink-3">
            {textBody(quote, composeTo)}
          </pre>
        )}
      </div>
    );
  }

  return <p className="text-sm text-ink-3">本文なし</p>;
}
