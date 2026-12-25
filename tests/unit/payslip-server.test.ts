import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db', () => ({ prisma: { attendance_records: { findMany: vi.fn() } } }));
vi.mock('@/lib/settings', () => ({ getSetting: vi.fn() }));
vi.mock('@/lib/pay-schedule-server', () => ({ loadSchedule: vi.fn() }));
vi.mock('@/lib/work-auth', () => ({ getWorkSettings: vi.fn(async () => ({ daily_minutes: 480, auto_break_minutes: 60 })) }));

import { companyName, payslipAttendance } from '@/lib/payslip-server';
import { prisma } from '@/lib/db';
import { getSetting } from '@/lib/settings';
import { loadSchedule } from '@/lib/pay-schedule-server';
import { DEFAULT_SCHEDULE } from '@/lib/pay-schedule';

const find = prisma.attendance_records.findMany as any;
const day = (d: string, from: string, to: string | null) => ({ clock_in_at: new Date(`${d}T${from}+09:00`), clock_out_at: to && new Date(`${d}T${to}+09:00`), break_minutes: 0 });
const slip = { pay_month: '2026-11', title: '給与', user: { id: 'u', worker_type: 'regular' as const }, items: [{ kind: 'earning', system_key: null }] };

beforeEach(() => {
  vi.clearAllMocks();
  (loadSchedule as any).mockResolvedValue({ ...DEFAULT_SCHEDULE, closing_day: 15 });
  find.mockResolvedValue([day('2026-11-02', '09:00', '18:00'), day('2026-11-04', '09:00', '20:30'), day('2026-11-05', '09:00', null)]);
});

describe('明細書の勤怠', () => {
  it('締め日から締め日までを、勤怠の画面と同じ数え方で集計する（退勤していない日は数えない）', async () => {
    expect(await payslipAttendance(slip)).toEqual({ from: '2026-10-16', to: '2026-11-15', days: 2, workedMinutes: 480 + 630, overtimeMinutes: 150 });
    expect(find.mock.calls[0][0].where).toEqual({ user_id: 'u', work_date: { gte: new Date('2026-10-16T00:00:00Z'), lte: new Date('2026-11-15T00:00:00Z') } });
  });

  it('打刻のない区分・賞与・立替金だけの明細・記録なしのときは出さない', async () => {
    for (const p of [
      { ...slip, user: { id: 'u', worker_type: 'executive' as const } }, { ...slip, user: { id: 'u', worker_type: 'contractor' as const } },
      { ...slip, title: '賞与（冬）' }, { ...slip, title: '立替金精算', items: [{ kind: 'earning', system_key: 'expense_reimbursement' }] },
    ]) expect(await payslipAttendance(p)).toBeNull();
    expect(find).not.toHaveBeenCalled();
    find.mockResolvedValue([]);
    expect(await payslipAttendance(slip)).toBeNull();
  });
});

describe('明細書の会社名', () => {
  const set = (v: Record<string, string | null>) => (getSetting as any).mockImplementation(async (k: string) => v[k] ?? null);
  it('入力した名前、なければ freee の会社名、どちらもなければ空', async () => {
    set({ COMPANY_NAME: '株式会社A', FREEE_COMPANY_NAME: 'B社' });
    expect(await companyName()).toEqual({ name: '株式会社A', saved: '株式会社A', fallback: 'B社' });
    set({ COMPANY_NAME: ' ', FREEE_COMPANY_NAME: 'B社' });
    expect((await companyName()).name).toBe('B社');
    set({});
    expect((await companyName()).name).toBeNull();
  });
});
