// What a pay statement (給与・報酬の明細書) says, in the order Japanese statements use: 勤怠, 支給, 控除, 合計.
// Pure: no database, no drawing (that is payslip-pdf.ts), so the contents can be tested as plain data.
import { AUTO_NOTE_MARK } from '@/lib/fixed-pay';
import { isContractorLike, payslipTotals, type WorkerType } from '@/lib/work';

export type PayslipPdfData = {
  id: string;
  pay_month: string;
  title: string;
  pay_date: string | null;
  note: string | null;
  user: { name: string; worker_type: WorkerType };
  company: string | null;                 // who pays
  units: string[];                        // 所属
  attendance: { from: string; to: string; days: number; workedMinutes: number; overtimeMinutes: number } | null;
  items: { kind: string; label: string; amount: number }[];
  claims: { id: string; title: string; amount: number; expense_date: string }[];
};

export type SheetCell = { label: string; value: string };
export type PayslipSheet = {
  heading: string;
  period: string;
  person: string;
  units: string;
  company: string;
  payDate: SheetCell;
  blocks: { name: string; cells: SheetCell[] }[];
  totals: SheetCell[]; // the last one is what the person receives
  claims: { date: string; title: string; amount: string }[];
  note: string;
  basis: string;       // how the automatic deductions were worked out
};

const yen = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ja-JP')}`;
const hours = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
const shortDay = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const longDay = (ymd: string) => `${ymd.slice(0, 4)}年${Number(ymd.slice(5, 7))}月${Number(ymd.slice(8, 10))}日`;

/** '2026-11' -> '2026年（令和8年）11月分'. Before 令和 the era is left out. */
export function payMonthLabel(month: string): string {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5));
  const era = month >= '2019-05' ? `（令和${y === 2019 ? '元' : y - 2018}年）` : '';
  return `${y}年${era}${m}月分`;
}

export function payslipPdfTitle(title: string): string {
  const t = title.trim();
  return t.includes('明細') ? t : `${t}明細`;
}

// 社会保険料控除の対象になる控除。手で入れた「社会保険」「健保」なども数える
const SOCIAL = /社会保険|健康保険|健保|介護保険|子育て支援金|厚生年金|雇用保険/;

/** The note is in two parts: what a person wrote, and the grounds the app added (its warnings are for 経理, not for this paper). */
function splitNote(note: string | null): { note: string; basis: string } {
  const [head, ...rest] = (note ?? '').split(AUTO_NOTE_MARK);
  const basis = rest.join('').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('⚠'));
  return { note: head.trim(), basis: basis.join('\n') };
}

export function payslipSheet(d: PayslipPdfData): PayslipSheet {
  // 業務委託・派遣に払うのは給与ではないので、「支給」とは書かない
  const fee = isContractorLike(d.user.worker_type) || d.user.worker_type === 'dispatch';
  const totals = payslipTotals(d.items);
  const cells = (kind: string) => d.items.filter(i => i.kind === kind).map(i => ({ label: i.label, value: yen(i.amount) }));
  const social = d.items.filter(i => i.kind === 'deduction' && SOCIAL.test(i.label));
  const a = d.attendance;
  const title = payslipPdfTitle(d.title);
  return {
    heading: title.endsWith('明細') ? `${title}書` : title,
    period: payMonthLabel(d.pay_month),
    person: d.user.name ? `${d.user.name} 様` : '',
    units: d.units.join('・'),
    company: d.company ?? '',
    payDate: { label: fee ? '支払日' : '支給日', value: d.pay_date ? longDay(d.pay_date) : '未定' },
    blocks: [
      ...(a ? [{ name: '勤怠', cells: [
        { label: '対象期間', value: `${shortDay(a.from)}〜${shortDay(a.to)}` },
        { label: '出勤日数', value: `${a.days}日` },
        { label: '労働時間', value: hours(a.workedMinutes) },
        { label: '残業時間', value: hours(a.overtimeMinutes) },
      ] }] : []),
      { name: fee ? '報酬' : '支給', cells: cells('earning') },
      { name: '控除', cells: cells('deduction') },
    ],
    totals: [
      { label: fee ? '報酬合計' : '支給合計', value: yen(totals.earnings) },
      { label: '控除合計', value: yen(totals.deductions) },
      // one row is its own total; the sum is only worth a box when there are several
      ...(social.length > 1 ? [{ label: '（うち社会保険料）', value: yen(social.reduce((s, i) => s + i.amount, 0)) }] : []),
      { label: fee ? '差引支払額' : '差引支給額', value: `${yen(totals.net)} 円` },
    ],
    claims: d.claims.map(c => ({ date: c.expense_date.replaceAll('-', '/'), title: c.title, amount: yen(c.amount) })),
    ...splitNote(d.note),
  };
}
