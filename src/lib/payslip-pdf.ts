// Draws a pay statement as a PDF (server-side, Japanese text embedded from assets/fonts/ipaexg.ttf).
// A4 portrait, ruled boxes like the paper statements companies hand out: each item has its name above and its amount below,
// six across, and the name of the block (勤怠・支給・控除・合計) runs down the left side. Black and grey only, so it prints and copies well.
// A long statement (up to 50 items, many claims, a long note) goes on to further pages. What it says is decided in payslip-sheet.ts.
import { readFile } from 'fs/promises';
import path from 'path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { payslipSheet, type PayslipPdfData, type SheetCell } from '@/lib/payslip-sheet';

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
const [PAGE_W, PAGE_H] = A4;
const MARGIN = 42;
const CONTENT_W = PAGE_W - MARGIN * 2;
const RIGHT = MARGIN + CONTENT_W;
const BOTTOM_LIMIT = MARGIN + 14; // the page number goes below this
const COLS = 6;
const SIDE_W = 20;                // the block's name, written downwards
const COL_W = (CONTENT_W - SIDE_W) / COLS;

const INK = rgb(0.1, 0.1, 0.12);
const SUB = rgb(0.36, 0.37, 0.4);
const RULE = rgb(0.62, 0.63, 0.66);
const SHADE = rgb(0.93, 0.935, 0.945);
const SHADE_DARK = rgb(0.85, 0.86, 0.875);

// These may not start a line in Japanese typesetting: one of them may stay at the end of the line before, a little into the margin.
const NO_LINE_START = '。、，．）」』】〕！？・ー';

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const ch of raw) {
      const limit = maxWidth + (NO_LINE_START.includes(ch) ? size : 0);
      if (line && font.widthOfTextAtSize(line + ch, size) > limit) { lines.push(line); line = ch; } else line += ch;
    }
    lines.push(line);
  }
  return lines;
}

export async function generatePayslipPdf(data: PayslipPdfData): Promise<Uint8Array> {
  const sheet = payslipSheet(data);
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
  pdf.setTitle(safe(`${sheet.heading} ${sheet.period}`), { showInWindowTitleBar: true });
  pdf.setLanguage('ja-JP');

  const pages: PDFPage[] = [];
  let page!: PDFPage; // assigned by newPage() before anything is drawn
  let y = 0;          // the top of what comes next
  const newPage = () => { page = pdf.addPage(A4); pages.push(page); y = PAGE_H - MARGIN; };
  const ensure = (needed: number) => { if (y - needed < BOTTOM_LIMIT) newPage(); };

  const width = (s: string, size: number) => font.widthOfTextAtSize(s, size);
  /** `top` is the top of the line of text. */
  const text = (s: string, x: number, top: number, size: number, o: { color?: typeof INK; align?: 'left' | 'center' | 'right' } = {}) => {
    const t = safe(s);
    const dx = o.align === 'right' ? width(t, size) : o.align === 'center' ? width(t, size) / 2 : 0;
    page.drawText(t, { x: x - dx, y: top - size * 0.88, size, font, color: o.color ?? INK });
  };
  const box = (x: number, top: number, w: number, h: number, o: { fill?: typeof INK; line?: number; color?: typeof INK } = {}) =>
    page.drawRectangle({ x, y: top - h, width: w, height: h, color: o.fill, borderColor: o.color ?? RULE, borderWidth: o.line ?? 0.5 });
  /** The largest size, down to `min`, at which the text fits the width. */
  const fit = (s: string, size: number, min: number, w: number) => {
    let z = size;
    while (z > min && width(safe(s), z) > w) z -= 0.5;
    return z;
  };

  /** One item: its name on a shaded strip, its amount below. An empty cell keeps its frame, as on a printed form. */
  const LABEL_SIZE = 7.5, LABEL_LINE = 9.5, VALUE_H = 19;
  const labelLines = (c: SheetCell | undefined, w: number) => (c ? wrapText(safe(c.label), font, LABEL_SIZE, w - 6) : []);
  const labelHeight = (cells: (SheetCell | undefined)[], w: number) => Math.max(1, ...cells.map(c => labelLines(c, w).length)) * LABEL_LINE + 4.5;
  const cell = (c: SheetCell | undefined, x: number, top: number, w: number, labelH: number, o: { strong?: boolean; valueH?: number } = {}) => {
    const valueH = o.valueH ?? VALUE_H;
    box(x, top, w, labelH, { fill: o.strong ? SHADE_DARK : SHADE });
    box(x, top - labelH, w, valueH);
    if (!c) return;
    const lines = labelLines(c, w);
    const from = top - (labelH - lines.length * LABEL_LINE) / 2 - 1;
    lines.forEach((l, i) => text(l, x + w / 2, from - i * LABEL_LINE, LABEL_SIZE, { align: 'center' }));
    const size = fit(c.value, o.strong ? 15 : 10, 6, w - 10);
    text(c.value, x + w - 6, top - labelH - (valueH - size) / 2, size, { align: 'right' });
  };
  const side = (name: string, top: number, h: number) => {
    box(MARGIN, top, SIDE_W, h, { fill: SHADE_DARK });
    const chars = [...name], step = 13;
    chars.forEach((ch, i) => text(ch, MARGIN + SIDE_W / 2, top - h / 2 + (chars.length * step) / 2 - i * step - 2, 9.5, { align: 'center' }));
    box(MARGIN, top, CONTENT_W, h, { line: 1, color: INK }); // the block's outline
  };

  const block = (name: string, cells: SheetCell[]) => {
    const rows: (SheetCell | undefined)[][] = [];
    for (let i = 0; i < Math.max(1, cells.length); i += COLS) rows.push(Array.from({ length: COLS }, (_, k) => cells[i + k]));
    let start = 0; // where this block began on the current page
    const close = () => { if (start) side(name, start, start - y); };
    for (const row of rows) {
      const labelH = labelHeight(row, COL_W);
      if (y - labelH - VALUE_H < BOTTOM_LIMIT) { close(); newPage(); start = 0; }
      start ||= y;
      row.forEach((c, k) => cell(c, MARGIN + SIDE_W + k * COL_W, y, COL_W, labelH));
      y -= labelH + VALUE_H;
    }
    close();
    y -= 8;
  };

  newPage();

  // ---- 見出し ----
  const headingSize = fit(sheet.heading, 18, 11, CONTENT_W);
  const spaced = [...sheet.heading].join(' ');
  text(sheet.heading.length <= 8 ? spaced : sheet.heading, PAGE_W / 2, y, headingSize, { align: 'center' });
  y -= 27;
  text(sheet.period, PAGE_W / 2, y, 11, { align: 'center' });
  y -= 30;

  // ---- 受け取る人（左）と、支払う会社（右）----
  const half = CONTENT_W / 2 - 12;
  let left = y, right = y;
  if (sheet.units) for (const l of wrapText(safe(sheet.units), font, 9, half)) { text(l, MARGIN, left, 9, { color: SUB }); left -= 13; }
  if (sheet.person) { const z = fit(sheet.person, 14, 8, half); text(sheet.person, MARGIN, left, z); left -= 19; }
  page.drawLine({ start: { x: MARGIN, y: left }, end: { x: MARGIN + half, y: left }, color: INK, thickness: 0.8 });
  if (sheet.company) for (const l of wrapText(safe(sheet.company), font, 11, half)) { text(l, RIGHT, right, 11, { align: 'right' }); right -= 16; }
  text(`${sheet.payDate.label}　${sheet.payDate.value}`, RIGHT, right, 10, { align: 'right' });
  y = Math.min(left, right - 14) - 14;

  // ---- 勤怠・支給・控除・合計 ----
  for (const b of sheet.blocks) block(b.name, b.cells);

  const TOTAL_VALUE_H = 27;
  const totalLabelH = LABEL_LINE + 4.5;
  ensure(totalLabelH + TOTAL_VALUE_H + 8);
  const last = sheet.totals.length - 1;
  const lastW = COL_W * 2;
  const otherW = (CONTENT_W - SIDE_W - lastW) / last;
  sheet.totals.forEach((c, i) => cell(c, MARGIN + SIDE_W + i * otherW, y, i === last ? lastW : otherW, totalLabelH, { strong: i === last, valueH: TOTAL_VALUE_H }));
  y -= totalLabelH + TOTAL_VALUE_H;
  side('合計', y + totalLabelH + TOTAL_VALUE_H, totalLabelH + TOTAL_VALUE_H);
  y -= 20;

  // ---- 立替金精算の内訳 ----
  if (sheet.claims.length > 0) {
    const cols = [74, CONTENT_W - 74 - 90, 90];
    const H = 17;
    const headRow = () => {
      let x = MARGIN;
      ['日付', '内容', '金額'].forEach((h, i) => { box(x, y, cols[i], H, { fill: SHADE }); text(h, x + cols[i] / 2, y - 4.5, 8, { align: 'center' }); x += cols[i]; });
      y -= H;
    };
    ensure(16 + H * 2);
    text('立替金精算の内訳', MARGIN, y, 9.5);
    y -= 15;
    headRow();
    for (const c of sheet.claims) {
      const lines = wrapText(safe(c.title), font, 9, cols[1] - 12);
      const h = Math.max(H, lines.length * 12 + 5);
      if (y - h < BOTTOM_LIMIT) { newPage(); headRow(); }
      box(MARGIN, y, cols[0], h); box(MARGIN + cols[0], y, cols[1], h); box(MARGIN + cols[0] + cols[1], y, cols[2], h);
      text(c.date, MARGIN + cols[0] / 2, y - 4.5, 9, { align: 'center' });
      lines.forEach((l, i) => text(l, MARGIN + cols[0] + 6, y - 4.5 - i * 12, 9));
      text(c.amount, RIGHT - 6, y - 4.5, 9, { align: 'right' });
      y -= h;
    }
    y -= 16;
  }

  // ---- 備考・計算の根拠 ----
  const paragraph = (name: string, body: string, size: number, color = INK) => {
    if (!body) return;
    const step = size + 4.5;
    ensure(18 + step);
    text(name, MARGIN, y, 9.5);
    y -= 14;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: RIGHT, y }, color: RULE, thickness: 0.5 });
    y -= 6;
    for (const l of wrapText(safe(body), font, size, CONTENT_W - 8)) {
      ensure(step);
      if (l) text(l, MARGIN + 4, y, size, { color });
      y -= step;
    }
    y -= 10;
  };
  paragraph('備考', sheet.note, 9);
  paragraph('控除の計算の根拠', sheet.basis, 8, SUB);

  // ---- 2ページ以上のとき: だれの何月分かと、ページ番号 ----
  if (pages.length > 1) pages.forEach((p, i) => {
    page = p;
    text(`${sheet.heading}　${sheet.period}　${sheet.person}　${i + 1} / ${pages.length}`, PAGE_W / 2, MARGIN - 6, 8, { color: SUB, align: 'center' });
  });

  return pdf.save();
}
