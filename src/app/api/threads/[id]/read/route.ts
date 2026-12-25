import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { markThreadRead } from '@/lib/thread-read';

// POST /api/threads/[id]/read
// Marks the thread as read for the current user (see lib/thread-read.ts for shared mail).
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  if ((await markThreadRead(session!.userId, id)) === 'forbidden') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return NextResponse.json({ ok: true });
}
