// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildMailBody, quoteOf, replyTarget, textToHtml } from '@/lib/mail/compose-body';

const m = (id: string, direction: string, from_email: string) => ({ id, direction, from_email });

describe('replyTarget', () => {
  it('the newest mail from somebody else, also when we wrote last', () => {
    const list = [m('1', 'incoming', 'a@x.test'), m('2', 'incoming', 'b@x.test'), m('3', 'outgoing', 'sales@e.test')];
    expect(replyTarget(list, 'sales@e.test')).toEqual({ target: list[1], incoming: true });
  });
  it('a mail from our own address does not count; with nothing else, the newest one', () => {
    const list = [m('1', 'outgoing', 'sales@e.test'), m('2', 'incoming', 'sales@e.test')];
    expect(replyTarget(list, 'sales@e.test')).toEqual({ target: list[1], incoming: false });
    expect(replyTarget([], 'x')).toEqual({ target: null, incoming: false });
  });
});

describe('textToHtml', () => {
  it('paragraphs, line breaks, and nothing of the text becomes markup', () => {
    expect(textToHtml('A社 御中\n担当 様\n\n\n<b>1 & 2</b>\r\n以上')).toBe('<p>A社 御中<br>担当 様</p><p>&lt;b&gt;1 &amp; 2&lt;/b&gt;<br>以上</p>');
  });
});

describe('buildMailBody', () => {
  const quote = quoteOf({ direction: 'incoming', from_name: '田中', from_email: 't@x.test', sent_at: '2026-12-25T01:05:00Z', text_body: '<元の文>' }, 'Asia/Tokyo');
  it('body, signature, quote: in this order; the signature is escaped', () => {
    const r = buildMailBody({ html: '<p>本文</p>', text: '本文', signature: '佐藤 <営業>\ns@e.test', quote });
    expect(r.html.startsWith('<p>本文</p><p>佐藤 &lt;営業&gt;<br>s@e.test</p><p style=')).toBe(true);
    expect(r.html.indexOf('佐藤')).toBeLessThan(r.html.indexOf('元の文'));
    expect(r.text).toBe('本文\n\n佐藤 <営業>\ns@e.test');
  });
  it('no signature: nothing in its place', () => {
    expect(buildMailBody({ html: '<p>本文</p>', text: '本文', signature: '' })).toEqual({ html: '<p>本文</p>', text: '本文' });
  });
  it('the quote says when (Japan time on the server) and who', () => {
    expect(quote.header).toBe('2026年12月25日 10:05、田中:');
    expect(quote.html).toContain('&lt;元の文&gt;');
  });
});
