// What a pay statement needs from the database besides the statement itself: the company's name and the attendance of its period.
import { prisma } from '@/lib/db';
import { getSetting } from '@/lib/settings';
import { closingDate, periodStart } from '@/lib/pay-schedule';
import { loadSchedule } from '@/lib/pay-schedule-server';
import { getWorkSettings } from '@/lib/work-auth';
import { isBonusTitle, summarizeMonth, toDbDate, usesAttendance, type WorkerType } from '@/lib/work';
import type { PayslipPdfData } from '@/lib/payslip-sheet';

/** The payer's name on a statement: what was typed in under 区分・設定, or the company freee is connected to. */
export async function companyName(): Promise<{ name: string | null; saved: string; fallback: string }> {
  const [typed, freee] = await Promise.all([getSetting('COMPANY_NAME'), getSetting('FREEE_COMPANY_NAME')]);
  const saved = typed?.trim() ?? '', fallback = freee?.trim() ?? '';
  return { name: saved || fallback || null, saved, fallback };
}

/**
 * The 勤怠 block: the days from one closing date to the next, counted as on the attendance screen.
 * None for people who do not clock in, for a bonus, for a statement that only pays back expenses, and when nothing was clocked
 * (a row of zeros would say the person did not work).
 */
export async function payslipAttendance(p: {
  pay_month: string; title: string; user: { id: string; worker_type: WorkerType }; items: { kind: string; system_key?: string | null }[];
}): Promise<PayslipPdfData['attendance']> {
  if (!usesAttendance(p.user.worker_type) || isBonusTitle(p.title) || !p.items.some(i => i.kind === 'earning' && !i.system_key)) return null;
  const [schedule, settings] = await Promise.all([loadSchedule(p.user.worker_type), getWorkSettings()]);
  const from = periodStart(p.pay_month, schedule), to = closingDate(p.pay_month, schedule);
  const rows = await prisma.attendance_records.findMany({
    where: { user_id: p.user.id, work_date: { gte: toDbDate(from), lte: toDbDate(to) } },
    select: { clock_in_at: true, clock_out_at: true, break_minutes: true },
  });
  const sum = summarizeMonth(rows, settings.daily_minutes, settings.auto_break_minutes);
  return sum.days > 0 ? { from, to, ...sum } : null;
}
