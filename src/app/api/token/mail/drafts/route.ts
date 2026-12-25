import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toMailResponse } from '@/lib/mail/api-common';
import { createMailDraft } from '@/lib/mail/api-write';

// API token (scope: mail) - docs/36_api_tokens.md
// POST /api/token/mail/drafts - a draft (a reply with thread_id, else a new mail) for the token owner to check and send in the app
export async function POST(req: NextRequest) {
  const t = await tokenActor(req, 'mail');
  if (t instanceof NextResponse) return t;
  return toMailResponse(await createMailDraft(t.actor, await req.json().catch(() => ({})), t.via));
}
