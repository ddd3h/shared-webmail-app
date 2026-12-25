import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toMailResponse } from '@/lib/mail/api-common';
import { listMailboxes } from '@/lib/mail/api-read';

// API token (scope: mail) - docs/36_api_tokens.md
// GET /api/token/mail/mailboxes - the mailboxes the token owner sees, and the signature that goes under their mails
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'mail');
  if (t instanceof NextResponse) return t;
  return toMailResponse(await listMailboxes(t.actor));
}
