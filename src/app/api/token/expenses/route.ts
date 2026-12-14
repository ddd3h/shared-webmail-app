import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { createClaim, listOwnClaims, toResponse } from '@/lib/expense-actions';

// API token (scope: expenses) - docs/36_api_tokens.md
// GET /api/token/expenses?month=YYYY-MM - the token owner's own claims
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await listOwnClaims(t.actor, new URL(req.url).searchParams.get('month')));
}

// POST /api/token/expenses - a new claim (multipart/form-data: the same fields as the screen, receipts as `file`)
export async function POST(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  let fd: FormData;
  try { fd = await req.formData(); } catch { return NextResponse.json({ error: 'invalid_body' }, { status: 400 }); }
  return toResponse(await createClaim(t.actor, fd, t.via));
}
