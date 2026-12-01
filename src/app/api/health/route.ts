import { NextResponse } from 'next/server';

// GET /api/health - 200 while the server is up. Answered only from this machine (see lib/health.ts); nothing about the app is told.
export async function GET() {
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
