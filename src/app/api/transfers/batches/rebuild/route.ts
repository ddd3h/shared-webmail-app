import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { recentAuthOrResponse } from '@/lib/reauth';
import { logAudit } from '@/lib/audit';
import { financeActor, forbidden } from '@/lib/finance-guard';
import { isValidTransferDate, rebuildBatches } from '@/lib/transfer-server';

const schema = z.object({
  batch_ids: z.array(z.string().min(1)).min(1).max(20),
  merge: z.boolean().default(true),
  transfer_date: z.string().refine(isValidTransferDate),
  // the old files are replaced: one already uploaded to the bank would be paid twice, so the person has to say it was not
  confirm_not_sent: z.literal(true),
});

// POST /api/transfers/batches/rebuild - make files that are not paid yet again as ONE file, merging transfers to the
// same account (finance staff only). The items move to the new file and the old files are deleted.
export async function POST(req: NextRequest) {
  const actor = await financeActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking (lib/reauth.ts)
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const d = parsed.data;
  const result = await rebuildBatches({ batchIds: d.batch_ids, merge: d.merge, transferDate: d.transfer_date, actorId: actor.id });
  if (!result.ok) return NextResponse.json({ error: result.error, message: result.message, problems: result.problems }, { status: result.status });
  await logAudit({
    actorUserId: actor.id, actionType: 'transfer_batch_rebuild', targetType: 'transfer_batches', targetId: result.id,
    metadata: { from: [...new Set(d.batch_ids)], kind: result.kind, category: result.category, merge: d.merge, count: result.count, source_count: result.sourceCount, total: result.total, transfer_date: d.transfer_date },
  });
  return NextResponse.json({ id: result.id, count: result.count, source_count: result.sourceCount, total: result.total, file_name: result.fileName }, { status: 201 });
}
