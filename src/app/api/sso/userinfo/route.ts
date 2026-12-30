import { NextRequest, NextResponse } from 'next/server';
import { userinfoFor } from '@/lib/sso-server';

// GET (or POST) /api/sso/userinfo with `Authorization: Bearer <access token>` - the same facts about the person as in the ID token
async function answer(req: NextRequest) {
  const token = /^Bearer (\S{1,200})$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  const claims = token ? await userinfoFor(token) : null;
  if (!claims) return NextResponse.json({ error: 'invalid_token' }, { status: 401, headers: { 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Bearer error="invalid_token"' } });
  return NextResponse.json(claims, { headers: { 'Cache-Control': 'no-store' } });
}
export const GET = answer;
export const POST = answer;
