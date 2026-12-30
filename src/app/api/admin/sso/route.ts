import { NextResponse } from 'next/server';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { ssoOverview } from '@/lib/sso-admin';

// GET /api/admin/sso - the registered apps, the latest logins, and the logouts an app could not be told
export async function GET() {
  if (!(await adminActor())) return forbidden();
  return NextResponse.json(await ssoOverview());
}
