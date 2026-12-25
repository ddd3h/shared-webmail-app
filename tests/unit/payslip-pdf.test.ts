import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generatePayslipPdf } from '@/lib/payslip-pdf';
import type { PayslipPdfData } from '@/lib/payslip-sheet';

const base: PayslipPdfData = {
  id: 'slip-1', pay_month: '2026-12', title: '給与', pay_date: '2026-12-25', note: null,
  user: { name: '佐藤 花子', worker_type: 'regular' }, company: '株式会社サンプル', units: ['営業部'],
  attendance: { from: '2026-12-01', to: '2026-12-31', days: 20, workedMinutes: 9600, overtimeMinutes: 90 },
  items: [
    { kind: 'earning', label: '基本給', amount: 300000 },
    { kind: 'earning', label: '通勤手当', amount: 12000 },
    { kind: 'earning', label: '立替金精算（2件）', amount: 4500 },
    { kind: 'deduction', label: '社会保険料', amount: 46800 },
    { kind: 'deduction', label: '所得税（甲欄）', amount: 8200 },
  ],
  claims: [
    { id: 'c1', title: '新幹線', amount: 2500, expense_date: '2026-12-03' },
    { id: 'c2', title: '宿泊費', amount: 2000, expense_date: '2026-12-04' },
  ],
};

describe('給与明細のPDF', () => {
  it('日本語の項目を含むPDFを生成できる', async () => {
    const bytes = await generatePayslipPdf(base);
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(new TextDecoder().decode(bytes)).not.toContain('pdf_failed');
  });

  it('項目が45行と長い備考でも、1ページに収まる', async () => {
    const items = Array.from({ length: 45 }, (_, i) => ({ kind: i % 2 ? 'deduction' : 'earning', label: `手当・控除の項目 ${i + 1}`, amount: 1000 + i }));
    const doc = await PDFDocument.load(await generatePayslipPdf({ ...base, items, claims: [], note: '長い備考です。'.repeat(40) }));
    expect(doc.getPageCount()).toBe(1);
  });

  it('フォントにない文字や制御文字が入っていても失敗しない', async () => {
    const bytes = await generatePayslipPdf({
      ...base,
      user: { name: '山田 😀', worker_type: 'regular' }, company: '😀\t', units: ['\ud83d'],
      items: [{ kind: 'earning', label: '基本給\ud83d\ude00', amount: 1000 }],
      note: '改行\nあり\tタブ😀',
    });
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-');
  });

  it('長い項目名・大きな金額・禁則文字だけの備考・立替金が多数でも失敗しない', async () => {
    const bytes = await generatePayslipPdf({
      ...base, company: '長い会社名'.repeat(20), units: Array.from({ length: 12 }, (_, i) => `長い部署名その${i}`),
      items: Array.from({ length: 50 }, (_, i) => ({ kind: i % 2 ? 'deduction' : 'earning', label: '項'.repeat(100), amount: 1_000_000_000 })),
      claims: Array.from({ length: 80 }, (_, i) => ({ id: String(i), title: '長い件名'.repeat(25), amount: i, expense_date: '2026-12-03' })),
      note: `${'。'.repeat(500)}\n${'ー'.repeat(400)}`,
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(3);
  });

  it('項目が1つもなくても、枠だけの明細になる', async () => {
    const doc = await PDFDocument.load(await generatePayslipPdf({ ...base, items: [], claims: [], company: null, units: [], attendance: null, pay_date: null }));
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe('給与明細書 2026年（令和8年）12月分');
  });
});
