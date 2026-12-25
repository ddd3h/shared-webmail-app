import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toMailResponse } from '@/lib/mail/api-common';
import { sendNewMail } from '@/lib/mail/api-write';

// API token (scope: mail_send) - docs/36_api_tokens.md
// POST /api/token/mail_send - a new mail, sent at once
export async function POST(req: NextRequest) {
  const t = await tokenActor(req, 'mail_send');
  if (t instanceof NextResponse) return t;
  return toMailResponse(await sendNewMail(t.actor, await req.json().catch(() => ({})), t.via));
}
