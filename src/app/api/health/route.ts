import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';

// The build answering: the standalone server runs from its own folder (releases/<sha>), whose .next/BUILD_ID names it.
function buildId(): string | null {
  try { return fs.readFileSync(path.join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim(); } catch { return null; }
}

// GET /api/health - for the deploy script only (answered from this machine, see lib/health.ts). ok: the server is up and
// reaches the DB; build: which version answered, so the script knows the new one is running. Nothing else is told.
export async function GET() {
  let ok = true;
  try { await prisma.$queryRaw`SELECT 1`; } catch { ok = false; }
  return NextResponse.json({ ok, build: buildId() }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
