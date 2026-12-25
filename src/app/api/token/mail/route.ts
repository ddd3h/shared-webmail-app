import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toMailResponse } from '@/lib/mail/api-common';
import { listMail } from '@/lib/mail/api-read';

// API token (scope: mail) - docs/36_api_tokens.md
// GET /api/token/mail?unread=1&q=&mailbox_id=&limit=&cursor= - the mail the token owner sees on the screen, newest first
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'mail');
  if (t instanceof NextResponse) return t;
  return toMailResponse(await listMail(t.actor, new URL(req.url).searchParams));
}
