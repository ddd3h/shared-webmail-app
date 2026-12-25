import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db', () => ({
  prisma: { payslips: { findUnique: vi.fn() } },
}));
vi.mock('@/lib/auth', () => ({
  getSession: vi.fn(),
  requireAuth: vi.fn(),
}));
vi.mock('@/lib/work-auth', () => ({
  getActor: vi.fn(),
  isFinance: vi.fn((a: { role: string; is_accounting?: boolean } | null) => !!a && (a.role === 'admin' || !!a.is_accounting)),
}));
vi.mock('@/lib/payslip-pdf', () => ({ generatePayslipPdf: vi.fn() }));
vi.mock('@/lib/payslip-server', () => ({
  companyName: vi.fn(async () => ({ name: '株式会社サンプル', saved: '株式会社サンプル', fallback: '' })),
  payslipAttendance: vi.fn(async () => null),
}));

import { GET } from '@/app/api/work/payslips/[id]/pdf/route';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { generatePayslipPdf } from '@/lib/payslip-pdf';

const db = prisma as any;
const req = () => new NextRequest('http://localhost/api/work/payslips/slip-1/pdf');
const ctx = (id = 'slip-1') => ({ params: Promise.resolve({ id }) });
const slip = {
  id: 'slip-1', user_id: 'u_owner', pay_month: '2026-12', title: '給与', status: 'paid', pay_date: new Date('2026-12-25T00:00:00Z'), note: 'メモ',
  user: { id: 'u_owner', name: '佐藤 花子', worker_type: 'regular', org_memberships: [{ unit: { name: '営業部' } }] },
  items: [{ kind: 'earning', label: '基本給', amount: 300000, sort: 0 }],
  expense_claims: [{ id: 'c1', title: '新幹線', amount: 2500, expense_date: new Date('2026-12-03T00:00:00Z') }],
};

beforeEach(() => {
  vi.clearAllMocks();
  (getSession as any).mockResolvedValue({ userId: 'u_owner' });
  (getActor as any).mockResolvedValue({ id: 'u_owner', role: 'user' });
  db.payslips.findUnique.mockResolvedValue(slip);
  (generatePayslipPdf as any).mockResolvedValue(new TextEncoder().encode('%PDF-1.7 test'));
});

describe('GET /api/work/payslips/:id/pdf', () => {
  it('本人は自分の明細をPDFでダウンロードできる', async () => {
    const res = await GET(req(), ctx());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('content-disposition')).toContain(encodeURIComponent('給与明細_2026-12.pdf'));
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toMatch(/^%PDF-/);
    expect(generatePayslipPdf).toHaveBeenCalledWith(expect.objectContaining({
      pay_month: '2026-12', pay_date: '2026-12-25', user: { name: '佐藤 花子', worker_type: 'regular' }, company: '株式会社サンプル', units: ['営業部'], attendance: null,
      items: [{ kind: 'earning', label: '基本給', amount: 300000 }],
      claims: [{ id: 'c1', title: '新幹線', amount: 2500, expense_date: '2026-12-03' }],
    }));
  });

  it('経理担当・管理者は他人の明細もダウンロードできる', async () => {
    (getSession as any).mockResolvedValue({ userId: 'u_fin' });
    (getActor as any).mockResolvedValue({ id: 'u_fin', role: 'user', is_accounting: true });
    expect((await GET(req(), ctx())).status).toBe(200);
  });

  it('他人の明細は404（存在するかどうかも返さない）', async () => {
    (getSession as any).mockResolvedValue({ userId: 'u_other' });
    (getActor as any).mockResolvedValue({ id: 'u_other', role: 'user' });
    expect((await GET(req(), ctx())).status).toBe(404);
    expect(generatePayslipPdf).not.toHaveBeenCalled();
  });

  it('支払予定の明細はPDFにしない（本人も経理も409）', async () => {
    db.payslips.findUnique.mockResolvedValue({ ...slip, status: 'planned', pay_date: null });
    const own = await GET(req(), ctx());
    expect(own.status).toBe(409);
    expect(await own.json()).toEqual({ error: 'payslip_not_paid' });
    (getSession as any).mockResolvedValue({ userId: 'u_fin' });
    (getActor as any).mockResolvedValue({ id: 'u_fin', role: 'admin' });
    expect((await GET(req(), ctx())).status).toBe(409);
    expect(generatePayslipPdf).not.toHaveBeenCalled();
  });

  it('他人の支払予定の明細も404（状態を漏らさない）', async () => {
    db.payslips.findUnique.mockResolvedValue({ ...slip, status: 'planned', pay_date: null });
    (getSession as any).mockResolvedValue({ userId: 'u_other' });
    (getActor as any).mockResolvedValue({ id: 'u_other', role: 'user' });
    expect((await GET(req(), ctx())).status).toBe(404);
  });

  it('存在しない明細は404', async () => {
    db.payslips.findUnique.mockResolvedValue(null);
    expect((await GET(req(), ctx('nope'))).status).toBe(404);
  });

  it('PDF生成に失敗したら500', async () => {
    (generatePayslipPdf as any).mockRejectedValue(new Error('font missing'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await GET(req(), ctx());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'pdf_failed' });
    spy.mockRestore();
  });
});
