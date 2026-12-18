// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { simpleParser } from 'mailparser';
import { bulkFromHeaders } from '@/lib/importance';

// The headers as the sync really gets them: mailparser folds every List-* header into one `list` key.
const parse = async (headers: string[]) => (await simpleParser(Buffer.from([...headers, '', 'body'].join('\r\n')))).headers;
const base = ['From: News <news@shop.example>', 'To: me@corp.example', 'Subject: sale'];

describe('bulkFromHeaders with mailparser', () => {
  it('finds List-Unsubscribe alone', async () => {
    expect(bulkFromHeaders(await parse([...base, 'List-Unsubscribe: <https://shop.example/u>, <mailto:u@shop.example>']))).toBe(true);
  });
  it('finds List-Id alone', async () => {
    expect(bulkFromHeaders(await parse([...base, 'List-Id: Shop News <news.shop.example>']))).toBe(true);
  });
  it('finds Precedence: bulk and Auto-Submitted', async () => {
    expect(bulkFromHeaders(await parse([...base, 'Precedence: bulk']))).toBe(true);
    expect(bulkFromHeaders(await parse([...base, 'Auto-Submitted: auto-replied']))).toBe(true);
  });
  it('is false for a person-to-person mail', async () => {
    expect(bulkFromHeaders(await parse(base))).toBe(false);
    expect(bulkFromHeaders(await parse([...base, 'Auto-Submitted: no']))).toBe(false);
  });
});
