import { NextRequest, NextResponse } from 'next/server';
import { recentAuthOrResponse } from '@/lib/reauth';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { financeActor, forbidden } from '@/lib/finance-guard';
import { createBatch, isValidTransferDate } from '@/lib/transfer-server';
import type { CategoryCode } from '@/lib/zengin';
import { loadConfig } from '@/lib/autoflow/config-server';
import { notifyBatchConfirmed } from '@/lib/work-notify';

const day = (d: Date) => d.toISOString().slice(0, 10);

// GET /api/transfers/batches - history of generated 全銀 files (finance staff only)
// source_count: the list lines in the file (more than item_count when transfers were merged; null before merging existed).
// downloaded: a file not paid yet that somebody downloaded may already be at the bank (a warning before making it again).
export async function GET() {
  if (!(await financeActor())) return forbidden();
  const rows = await prisma.transfer_batches.findMany({
    orderBy: { created_at: 'desc' }, take: 100,
    select: { id: true, kind: true, category_code: true, transfer_date: true, item_count: true, source_count: true, total_amount: true, file_name: true, created_at: true, paid_at: true, creator: { select: { name: true } } },
  });
  const open = rows.filter(r => !r.paid_at).map(r => r.id);
  const downloads = open.length
    ? await prisma.audit_logs.findMany({ where: { action_type: 'transfer_batch_download', target_type: 'transfer_batches', target_id: { in: open } }, select: { target_id: true } })
    : [];
  const downloaded = new Set(downloads.map(d => d.target_id));
  return NextResponse.json({
    items: rows.map(r => ({ ...r, transfer_date: day(r.transfer_date), paid_at: r.paid_at ? day(r.paid_at) : null, creator: r.creator?.name ?? null, downloaded: downloaded.has(r.id) })),
  });
}

const itemSchema = z.object({ type: z.enum(['payslip', 'payment', 'expense']), ids: z.array(z.string().min(1)).min(1).max(500) });
const schema = z.object({
  kind: z.enum(['payment', 'payroll', 'monthly']),
  ids: z.array(z.string().min(1)).max(500).default([]),
  // monthly: everything to be transferred in one file
  items: z.array(itemSchema).max(500).optional(),
  category: z.enum(['21', '11', '12']).optional(),
  transfer_date: z.string().refine(isValidTransferDate),
  force: z.boolean().default(false),
  // transfers to the same account become one transfer (one fee); left out, one transfer per line as before
  merge: z.boolean().default(false),
}).refine(v => (v.kind === 'monthly' ? (v.items?.length ?? 0) > 0 : v.ids.length > 0), { message: 'nothing_selected' });

/** Payments are always 総合振込; payroll is 給与 unless 賞与 (or 総合) was asked for. */
function categoryFor(kind: 'payment' | 'payroll' | 'monthly', asked: string | undefined): CategoryCode {
  if (kind === 'payment' || kind === 'monthly') return '21'; // a file that mixes salaries, fees and payments is a 総合振込
  return asked === '12' ? '12' : asked === '21' ? '21' : '11';
}

// POST /api/transfers/batches - make a 全銀 file from payment requests or pay statements (finance staff only)
export async function POST(req: NextRequest) {
  const actor = await financeActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking (lib/reauth.ts)
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const d = parsed.data;
  const category = categoryFor(d.kind, d.category);

  const result = await createBatch({ kind: d.kind, ids: d.ids, items: d.items, category, transferDate: d.transfer_date, force: d.force, merge: d.merge, actorId: actor.id });
  if (!result.ok) return NextResponse.json({ error: result.error, message: result.message, problems: result.problems }, { status: result.status });
  await logAudit({
    actorUserId: actor.id, actionType: 'transfer_batch_create', targetType: 'transfer_batches', targetId: result.id,
    metadata: { kind: d.kind, category, items: d.items?.map(i => ({ type: i.type, n: i.ids.length })), merge: d.merge, count: result.count, source_count: result.sourceCount, total: result.total, transfer_date: d.transfer_date, force: d.force },
  });
  // 月次まとめの「承認して確定」: 振り込まれる人に知らせる（オートフローの「振込の確定の通知」がONのときだけ）。
  // 「作成済みも含める」で作り直したときは、前のファイルで知らせているので、もう一度は送らない。
  if (d.kind === 'monthly' && !d.force && (await loadConfig()).confirm.enabled) void notifyBatchConfirmed(result.id);
  return NextResponse.json({ id: result.id, count: result.count, source_count: result.sourceCount, total: result.total, file_name: result.fileName }, { status: 201 });
}
