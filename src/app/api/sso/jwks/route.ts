import { NextResponse } from 'next/server';
import { publicKeys } from '@/lib/sso-keys';

// GET /api/sso/jwks - the public halves of the keys that sign the tokens
export async function GET() {
  return NextResponse.json({ keys: await publicKeys() }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
