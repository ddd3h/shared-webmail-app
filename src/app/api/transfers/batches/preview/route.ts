import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { financeActor, forbidden } from '@/lib/finance-guard';
import { previewTransfers } from '@/lib/transfer-server';

const itemSchema = z.object({ type: z.enum(['payslip', 'payment', 'expense']), ids: z.array(z.string().min(1)).min(1).max(500) });
const schema = z.union([
  // a file about to be made from the list
  z.object({
    kind: z.enum(['payment', 'payroll', 'monthly']),
    ids: z.array(z.string().min(1)).max(500).default([]),
    items: z.array(itemSchema).max(500).optional(),
    force: z.boolean().default(false),
    merge: z.boolean().default(false),
  }),
  // files not paid yet, about to be made again as one
  z.object({ batch_ids: z.array(z.string().min(1)).min(1).max(20), merge: z.boolean().default(false) }),
]);

// POST /api/transfers/batches/preview - what each transfer of a file would pay, merged by account or not (finance staff only).
// Nothing is made or saved; the answer has names, bank and branch, the last 4 digits and amounts, never an account number.
export async function POST(req: NextRequest) {
  if (!(await financeActor())) return forbidden();
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const d = parsed.data;
  const r = await previewTransfers('batch_ids' in d ? { batchIds: d.batch_ids, merge: d.merge } : { kind: d.kind, ids: d.ids, items: d.items, force: d.force, merge: d.merge });
  if (!r.ok) return NextResponse.json({ error: r.error, message: r.message }, { status: r.status });
  const p = r.preview;
  return NextResponse.json({ count: p.count, source_count: p.sourceCount, total: p.total, transfers: p.transfers, problems: p.problems, category: p.category ?? null });
}
