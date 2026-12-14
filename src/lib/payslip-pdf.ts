// Payslip PDF generation (server-side, Japanese text embedded from assets/fonts/ipaexg.ttf).
// Layout is deliberately simple and self-contained: A4 portrait, summary, earnings/deductions, claims and note,
// with automatic page breaks for long statements (a statement can have up to 50 item rows and a long note).
import { readFile } from 'fs/promises';
import path from 'path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { jstDateString, payslipTotals } from '@/lib/work';

export type PayslipPdfData = {
  id: string;
  pay_month: string;
  title: string;
  status: string;
  pay_date: string | null;
  note: string | null;
  user: { name: string };
  items: { kind: string; label: string; amount: number }[];
  claims: { id: string; title: string; amount: number; expense_date: string }[];
};

const FONT_PATH = path.join(process.cwd(), 'assets', 'fonts', 'ipaexg.ttf');
let fontBytesPromise: Promise<Uint8Array> | null = null;
function loadFontBytes(): Promise<Uint8Array> {
  if (!fontBytesPromise) {
    fontBytesPromise = readFile(FONT_PATH).then(b => new Uint8Array(b)).catch(err => {
      fontBytesPromise = null;
      throw err;
    });
  }
  return fontBytesPromise;
}

const A4: [number, number] = [595.28, 841.89];
const PAGE_W = A4[0];
const PAGE_H = A4[1];
const MARGIN = 48;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM_LIMIT = MARGIN + 28;

const TEXT = rgb(0.11, 0.13, 0.17);
const MUTED = rgb(0.38, 0.42, 0.48);
const LINE = rgb(0.82, 0.84, 0.87);
const BOX_BG = rgb(0.96, 0.97, 0.98);
const ACCENT = rgb(0.12, 0.35, 0.75);

const yen = (n: number) => `${n < 0 ? '−' : ''}¥${Math.abs(n).toLocaleString('ja-JP')}`;
const monthLabel = (m: string) => `${m.slice(0, 4)}年${Number(m.slice(5))}月分`;
const dateLabel = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
export function payslipPdfTitle(title: string): string {
  const t = title.trim();
  return t.includes('明細') ? t : `${t}明細`;
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw) { lines.push(''); continue; }
    let line = '';
    for (const ch of raw) {
      const next = line + ch;
      if (line && font.widthOfTextAtSize(next, size) > maxWidth) {
        lines.push(line);
        line = ch;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

export async function generatePayslipPdf(data: PayslipPdfData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await loadFontBytes(), { subset: true });
  const supported = new Set(font.getCharacterSet());
  // Some labels/notes can contain characters outside the embedded font (emoji, rare CJK, control chars).
  // Replace them so PDF generation never fails because of user-entered text.
  const safe = (s: string) => [...s].map(ch => {
    if (ch === '\n') return ch;
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20) return ' ';
    return supported.has(code) ? ch : '？';
  }).join('');

  const pages: PDFPage[] = [];
  let page!: PDFPage; // assigned by newPage() before anything is drawn
  let y = 0;
  const newPage = () => {
    page = pdf.addPage(A4);
    pages.push(page);
    y = PAGE_H - MARGIN;
  };
  const ensure = (needed: number) => {
    if (y - needed < BOTTOM_LIMIT) newPage();
  };
  const line = (x1: number, x2: number, top: number, color = LINE, thickness = 0.6) =>
    page.drawLine({ start: { x: x1, y: top }, end: { x: x2, y: top }, color, thickness });
  const textAt = (text: string, x: number, top: number, size: number, color = TEXT, align: 'left' | 'right' = 'left') => {
    const s = safe(text);
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: align === 'right' ? x - w : x, y: top - size, size, font, color });
  };
  const heading = (title: string) => {
    ensure(36);
    textAt(title, MARGIN, y, 12, TEXT);
    y -= 19;
    line(MARGIN, MARGIN + CONTENT_W, y);
    y -= 9;
  };
  const row = (label: string, amount: number, o: { negative?: boolean; size?: number; indent?: number } = {}) => {
    const size = o.size ?? 10;
    const indent = o.indent ?? 0;
    const amountText = `${o.negative ? '−' : ''}${yen(amount)}`;
    const amountW = font.widthOfTextAtSize(amountText, size);
    const labelX = MARGIN + 6 + indent;
    const labelMax = CONTENT_W - 12 - indent - amountW - 16;
    const lines = wrapText(safe(label), font, size, Math.max(40, labelMax));
    const lineH = size + 4;
    const rowH = Math.max(18, lines.length * lineH + 4);
    ensure(rowH);
    lines.forEach((l, i) => textAt(l, labelX, y - i * lineH, size, TEXT));
    textAt(amountText, MARGIN + CONTENT_W - 6, y, size, TEXT, 'right');
    y -= rowH;
  };

  newPage();

  // Header
  const title = payslipPdfTitle(data.title);
  const issueDate = jstDateString(new Date());
  textAt(title, MARGIN, y, 21, TEXT);
  const sub = monthLabel(data.pay_month);
  textAt(sub, MARGIN, y - 29, 11, MUTED);
  textAt(`発行日: ${dateLabel(issueDate)}`, MARGIN + CONTENT_W, y - 5, 9, MUTED, 'right');
  textAt(data.user.name ? `${data.user.name} 様` : '', MARGIN + CONTENT_W, y - 25, 12, TEXT, 'right');
  y -= 44;
  line(MARGIN, MARGIN + CONTENT_W, y, ACCENT, 1.2);
  y -= 22;

  const totals = payslipTotals(data.items);

  // Summary box
  ensure(78);
  page.drawRectangle({ x: MARGIN, y: y - 72, width: CONTENT_W, height: 72, color: BOX_BG, borderColor: LINE, borderWidth: 0.5 });
  const cols: [string, string, number][] = [
    ['支給合計', yen(totals.earnings), 12],
    ['控除合計', `−${yen(totals.deductions)}`, 12],
    ['差引支給額（手取り）', yen(totals.net), 16],
  ];
  const colW = CONTENT_W / 3;
  cols.forEach(([label, value, size], i) => {
    const x = MARGIN + 14 + i * colW;
    textAt(label, x, y - 14, 9, MUTED);
    textAt(value, x, y - 34, size, i === 2 ? ACCENT : TEXT);
  });
  y -= 92;

  // Status / payment date line
  ensure(24);
  const statusLabel = data.status === 'paid' ? '支払済' : '支払予定';
  textAt(`状態: ${statusLabel}`, MARGIN, y, 10, TEXT);
  textAt(`支払日: ${data.pay_date ? dateLabel(data.pay_date) : '未定'}`, MARGIN + CONTENT_W, y, 10, TEXT, 'right');
  y -= 24;

  // Earnings
  heading('支給');
  const earnings = data.items.filter(i => i.kind === 'earning');
  if (earnings.length === 0) {
    ensure(20);
    textAt('（支給の項目はありません）', MARGIN + 6, y, 10, MUTED);
    y -= 20;
  } else {
    for (const it of earnings) row(it.label, it.amount);
  }
  ensure(24);
  line(MARGIN, MARGIN + CONTENT_W, y);
  y -= 6;
  row('支給合計', totals.earnings, { size: 11 });
  y -= 8;

  // Deductions
  heading('控除');
  const deductions = data.items.filter(i => i.kind === 'deduction');
  if (deductions.length === 0) {
    ensure(20);
    textAt('（控除の項目はありません）', MARGIN + 6, y, 10, MUTED);
    y -= 20;
  } else {
    for (const it of deductions) row(it.label, it.amount, { negative: true });
  }
  ensure(24);
  line(MARGIN, MARGIN + CONTENT_W, y);
  y -= 6;
  row('控除合計', totals.deductions, { size: 11, negative: true });
  y -= 8;

  // Expense claims merged into this statement
  if (data.claims.length > 0) {
    heading('立替金精算の内訳');
    for (const c of data.claims) {
      row(`${c.expense_date}  ${c.title}`, c.amount);
    }
    y -= 6;
  }

  // Payment date again and note
  ensure(28);
  textAt(`支払日: ${data.pay_date ? dateLabel(data.pay_date) : '未定'}`, MARGIN, y, 10, TEXT);
  y -= 22;
  if (data.note && data.note.trim()) {
    heading('備考');
    const noteLines = wrapText(safe(data.note.trim()), font, 10, CONTENT_W - 12);
    for (const l of noteLines) {
      ensure(18);
      textAt(l || ' ', MARGIN + 6, y, 10, TEXT);
      y -= 15;
    }
  }

  // Footer: page numbers
  pages.forEach((p, i) => {
    const label = `${i + 1} / ${pages.length}`;
    const w = font.widthOfTextAtSize(label, 9);
    p.drawText(label, { x: (PAGE_W - w) / 2, y: 26, size: 9, font, color: MUTED });
  });

  return pdf.save();
}
