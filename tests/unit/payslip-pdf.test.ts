import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generatePayslipPdf, payslipPdfTitle } from '@/lib/payslip-pdf';

const base = {
  id: 'slip-1', pay_month: '2026-12', title: '給与', status: 'paid', pay_date: '2026-12-25', note: null,
  user: { name: '佐藤 花子' },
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

  it('項目が多くても自動でページを分ける', async () => {
    const items = Array.from({ length: 45 }, (_, i) => ({ kind: i % 2 ? 'deduction' : 'earning', label: `手当・控除の項目 ${i + 1}`, amount: 1000 + i }));
    const bytes = await generatePayslipPdf({
      ...base, items, claims: [],
      note: '長い備考です。'.repeat(40),
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });

  it('フォントにない文字や制御文字が入っていても失敗しない', async () => {
    const bytes = await generatePayslipPdf({
      ...base,
      user: { name: '山田 😀' },
      items: [{ kind: 'earning', label: '基本給\ud83d\ude00', amount: 1000 }],
      note: '改行\nあり\tタブ😀',
    });
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-');
  });

  it('帳票の見出しは「給与明細」「報酬明細」などになる', () => {
    expect(payslipPdfTitle('給与')).toBe('給与明細');
    expect(payslipPdfTitle('報酬')).toBe('報酬明細');
    expect(payslipPdfTitle('賞与')).toBe('賞与明細');
    expect(payslipPdfTitle('給与明細')).toBe('給与明細');
  });
});
