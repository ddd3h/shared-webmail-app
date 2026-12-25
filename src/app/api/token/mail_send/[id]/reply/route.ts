import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toMailResponse } from '@/lib/mail/api-common';
import { sendReplyMail } from '@/lib/mail/api-write';

// API token (scope: mail_send) - docs/36_api_tokens.md
// POST /api/token/mail_send/:id/reply - an answer in the thread, sent at once
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await tokenActor(req, 'mail_send');
  if (t instanceof NextResponse) return t;
  return toMailResponse(await sendReplyMail(t.actor, (await params).id, await req.json().catch(() => ({})), t.via));
}
