import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toMailResponse } from '@/lib/mail/api-common';
import { getMail } from '@/lib/mail/api-read';

// API token (scope: mail) - docs/36_api_tokens.md
// GET /api/token/mail/:id - one exchange with its texts; it stays unread
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await tokenActor(req, 'mail');
  if (t instanceof NextResponse) return t;
  return toMailResponse(await getMail(t.actor, (await params).id));
}
