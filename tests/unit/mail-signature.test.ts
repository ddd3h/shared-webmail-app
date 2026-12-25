// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { checkBodySignature, effectiveSignature } from '@/lib/mail/signature';

const SIG = '--------------------\n株式会社サンプル 営業部\n佐藤 花子\nTEL: 03-1234-5678\nsato@example.com\n--------------------';

describe('effectiveSignature', () => {
  it('the saved one; never saved = name and address; saved empty = none', () => {
    expect(effectiveSignature({ name: '佐藤', email: 's@e.test', signature: '佐藤（営業）' })).toBe('佐藤（営業）');
    expect(effectiveSignature({ name: '佐藤', email: 's@e.test', signature: null })).toBe('佐藤\ns@e.test');
    expect(effectiveSignature({ name: '佐藤', email: null })).toBe('佐藤');
    expect(effectiveSignature({ name: '佐藤', email: 's@e.test', signature: '' })).toBe('');
    expect(effectiveSignature({})).toBe('');
  });
});

describe('checkBodySignature', () => {
  it('a body without it stays as it is', () => {
    const body = 'お世話になっております。\n\n見積もりをお送りします。\nよろしくお願いいたします。';
    expect(checkBodySignature(body, SIG)).toEqual({ found: 'none', body });
  });
  it('the same signature at the end is taken off, with the rule and blank lines above it', () => {
    expect(checkBodySignature(`本文です。\n\n${SIG}\n`, SIG)).toEqual({ found: 'same', body: '本文です。' });
  });
  it('is the same also when written full-width, with other spaces or without the rules', () => {
    const r = checkBodySignature('本文です。\n\n株式会社サンプル　営業部\n佐藤花子\nＴＥＬ：03-1234-5678\nSATO@example.com', SIG);
    expect(r).toEqual({ found: 'same', body: '本文です。' });
  });
  it('part of it, or a changed one, is mixed: nothing is guessed', () => {
    expect(checkBodySignature('本文です。\n\n佐藤 花子\nsato@example.com', SIG).found).toBe('mixed');
    expect(checkBodySignature('本文です。\n\n株式会社サンプル 営業部\n佐藤 花子\nTEL: 03-9999-9999\nsato@example.com', SIG).found).toBe('mixed');
    expect(checkBodySignature('本文です。\n\n佐藤 花子', SIG).found).toBe('mixed'); // signed with the name alone
  });
  it('one line of it in the middle of the text is fine', () => {
    expect(checkBodySignature('ご返信は\nsato@example.com\nまでお願いします。', SIG).found).toBe('none');
  });
  it('lines far above the end do not count', () => {
    const body = `佐藤 花子\nsato@example.com\n${Array.from({ length: 12 }, (_, i) => `項目 ${i}`).join('\n')}`;
    expect(checkBodySignature(body, SIG).found).toBe('none');
  });
  it('a body that is nothing but the signature is left empty', () => {
    expect(checkBodySignature(SIG, SIG)).toEqual({ found: 'same', body: '' });
  });
  it('no signature, or only a rule: nothing to look for', () => {
    expect(checkBodySignature('本文\n---', '').found).toBe('none');
    expect(checkBodySignature('本文\n---', '-----').found).toBe('none');
  });
});
