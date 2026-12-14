import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { toResponse, tripOptions } from '@/lib/trip-actions';

// GET /api/token/trips/options - the 日当・加算金 rates to choose from and the 部署 the owner can apply for (unit_id)
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await tripOptions(t.actor));
}
