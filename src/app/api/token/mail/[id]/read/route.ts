import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toMailResponse } from '@/lib/mail/api-common';
import { readMail } from '@/lib/mail/api-read';

// API token (scope: mail) - docs/36_api_tokens.md
// POST /api/token/mail/:id/read - mark as read, for the token owner
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await tokenActor(req, 'mail');
  if (t instanceof NextResponse) return t;
  return toMailResponse(await readMail(t.actor, (await params).id, t.via));
}
