// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { htmlToLines, htmlToText } from '@/lib/html-text';

const HTML = '<style>p{color:red}</style><p>A社 御中</p>\n<p>見積もりは<br>1,000円 &amp; 税です。</p><!-- 隠し --><table><tr><td>品名</td><td>机</td></tr></table><script>alert(1)</script>';
describe('html to text', () => {
  it('on one line', () => expect(htmlToText(HTML)).toBe('A社 御中 見積もりは 1,000円 & 税です。 品名 机'));
  it('with its lines', () => expect(htmlToLines(HTML)).toBe('A社 御中\n見積もりは\n1,000円 & 税です。\n品名\t机'));
  it('an escaped tag stays text', () => expect(htmlToLines('<p>&amp;lt;b&amp;gt; &lt;b&gt;</p>')).toBe('&lt;b&gt; <b>'));
});
