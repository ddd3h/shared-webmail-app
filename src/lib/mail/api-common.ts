// The mail API for tokens (docs/36): answers and addresses, shared by reading (api-read.ts) and writing (api-write.ts).
import { NextResponse } from 'next/server';
import type { ZodError } from 'zod';

export type MailResult = { status: number; body: Record<string, unknown>; retryAfterSec?: number };
export const done = (body: Record<string, unknown>, status = 200): MailResult => ({ status, body });
export const fail = (status: number, error: string, more: Record<string, unknown> = {}): MailResult => ({ status, body: { error, ...more } });

/** Says which fields are wrong, unknown ones included, so an AI can put them right by itself. */
export const badInput = (e: ZodError, error = 'invalid_body'): MailResult =>
  fail(400, error, { fields: [...new Set(e.issues.flatMap(i => (i.code === 'unrecognized_keys' ? i.keys : [String(i.path[0] ?? '')])).filter(Boolean))] });

/** Mail content must not stay in a cache on the way. */
export const toMailResponse = (r: MailResult) => NextResponse.json(r.body, {
  status: r.status, headers: { 'Cache-Control': 'no-store', ...(r.retryAfterSec ? { 'Retry-After': String(r.retryAfterSec) } : {}) },
});

const ADDRESS = /[^\s<>,;:"'()[\]\\]+@[^\s<>,;:"'()[\]\\]+/g;
/** The bare addresses in a To / Cc line ("山田, 太郎" <a@x.test>, b@x.test), each once. */
export function addressesIn(raw: string | null | undefined): string[] {
  const seen = new Set<string>();
  return (raw?.match(ADDRESS) ?? []).filter(a => { const k = a.toLowerCase(); return seen.has(k) ? false : (seen.add(k), true); });
}

/** Who a reply goes to when nobody is named: as on the screen, the sender, with the Cc of their mail kept (our own address left out). */
export function replyRecipients(target: { direction: string; from_email: string; to_raw: string; cc_raw: string | null }, mailboxEmail: string): { to: string[]; cc: string[] } {
  const to = target.direction === 'incoming' ? [target.from_email].filter(Boolean) : addressesIn(target.to_raw);
  const skip = new Set([mailboxEmail, ...to].map(a => a.toLowerCase()));
  return { to, cc: addressesIn(target.cc_raw).filter(a => !skip.has(a.toLowerCase())) };
}
