'use client';
import { dateLabel, yen } from '@/components/work/ui';
import { ApplicationLine } from '@/components/ui/ApplicationRow';
import Icon from '@/components/ui/Icon';
import StatusMark, { type Progress } from '@/components/ui/StatusMark';
import { shortDate, type Plan } from '@/lib/pay-schedule';
import { overLabel, type OverAction, type PublicOver } from '@/lib/budget';

export type Receipt = { id: string; filename: string; content_type: string; size: number };
export type Claim = {
  id: string; user: { id: string; name: string }; expense_date: string; category: string; title: string; amount: number;
  payment_method: 'personal' | 'company'; description: string | null; status: 'pending' | 'approved' | 'rejected' | 'paid';
  can_edit?: boolean; edit_until?: string | null;
  reviewer: string | null; review_comment: string | null; reimbursed_at: string | null; reimburse_note: string | null; receipts: Receipt[];
  payslip: { id: string; pay_month: string; title: string; status: string } | null;
  trip: { id: string; destination: string; start_date: string; end_date: string } | null;
  unit?: { id: string; name: string } | null;   // the 部署 the claim is for
  budget?: BudgetNote | null;   // the budgets it goes over; 'escalate' = the 上位の部署 decides
  transit: { from: string | null; to: string | null; summary: string | null; yahoo_url: string | null; google_url: string | null } | null;
  in_batch?: boolean;
  pay_plan: Plan | null;
  mileage: { origin: string; from_home?: boolean; destination: string; round_trip_km: number; rate_per_km: number; source: 'google' | 'osm' | 'manual'; map_url: string } | null;
};
export type BudgetNote = { action: OverAction; over: PublicOver[] };
type Sum = { count: number; amount: number };
export type Summary = { pending: Sum; to_reimburse: Sum; in_payslip: Sum; paid: Sum };

export const CATEGORIES = ['交通費', '自家用車', '出張・宿泊費', '交際費', '会議費', '消耗品費', '通信費', '書籍・研修費', 'その他'];
export const STATUS_LABEL = { pending: '承認待ち', approved: '承認済', rejected: '却下', paid: '返金済' } as const;
const PROGRESS: Record<Claim['status'], Progress> = { pending: 'doing', approved: 'done', rejected: 'no', paid: 'done' };

export function StatusBadge({ c }: { c: Claim }) {
  // An approved company-paid claim has nothing left to do; one paid out of someone's own pocket is still owed.
  const owed = c.status === 'approved' && c.payment_method === 'personal';
  return <StatusMark chip progress={owed ? 'doing' : PROGRESS[c.status]} label={owed ? (c.payslip ? '給与に合算済' : '返金待ち') : STATUS_LABEL[c.status]} />;
}

export function ReceiptLinks({ receipts }: { receipts: Receipt[] }) {
  if (receipts.length === 0) return <span className="text-xs text-ink-3">領収書なし</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {receipts.map(r => (
        <a key={r.id} href={`/api/expenses/receipts/${r.id}`} className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-[0.8125rem] text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark" target="_blank" rel="noopener noreferrer" title={`${r.filename}（新しいタブで開きます）`}>
          <Icon name="clip" className="h-3.5 w-3.5" /><span className="truncate">{r.filename.length > 24 ? `${r.filename.slice(0, 21)}…` : r.filename}</span>
        </a>
      ))}
    </div>
  );
}

const OVER_RESULT: Record<OverAction, { sent: string; form: string }> = {
  reject: { form: '予算を超えるため、申請できません。', sent: '' },
  escalate: { form: '申請はできますが、上位の部署の人の承認が必要になります。', sent: '上位の部署の人が承認します。' },
  warn: { form: '申請はできます。承認する人にも、超えることが伝わります。', sent: '' },
};
/** Which budgets a claim goes over, by how much, and what follows. `form`: while it is being filled in; otherwise about a claim that was sent. */
export function BudgetOverNote({ note, form }: { note: BudgetNote; form?: boolean }) {
  const after = OVER_RESULT[note.action][form ? 'form' : 'sent'];
  return (
    <div data-testid="budget-over" role={form ? 'status' : undefined} className={`space-y-0.5 rounded-lg px-3 py-2 text-xs ${form && note.action === 'reject' ? 'bg-alert-soft text-alert' : 'bg-wait-soft text-wait'}`}>
      {note.over.map((o, i) => <p key={i} className="wrap-break-word">{overLabel(o)} {form ? '超えます。' : '超える申請です。'}</p>)}
      {after && <p>{after}</p>}
    </div>
  );
}

export function ClaimDetail({ c }: { c: Claim }) {
  return (
    <div className="space-y-2 text-sm">
      {c.unit && <p className="text-xs text-ink-2">部門: {c.unit.name}（{c.budget?.action === 'escalate' ? '予算を超えているため、上位の部署の人が承認します' : 'この部門の承認者が承認します'}）</p>}
      {c.budget && <BudgetOverNote note={c.budget} />}
      {c.trip && <p className="text-xs text-ink-2">出張: {c.trip.destination}（{c.trip.start_date.slice(5).replace('-', '/')}〜{c.trip.end_date.slice(5).replace('-', '/')}）</p>}
      {c.transit && (
        <div className="rounded-lg bg-soft px-3 py-2 text-xs text-ink-2 space-y-0.5">
          <p>公共交通機関: {c.transit.from ?? '—'} → {c.transit.to ?? '—'}</p>
          {c.transit.summary && <p className="wrap-break-word">{c.transit.summary}</p>}
          {c.transit.yahoo_url && <p>経路を確かめる: <a href={c.transit.yahoo_url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center underline">Yahoo!乗換案内</a> ・ <a href={c.transit.google_url!} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center underline">Googleマップ</a></p>}
        </div>
      )}
      {c.mileage && (
        <div className="rounded-lg bg-soft px-3 py-2 text-xs text-ink-2 space-y-0.5">
          <p>自家用車: {c.mileage.from_home ? '自宅' : c.mileage.origin} → {c.mileage.destination}（往復 {c.mileage.round_trip_km} km × {c.mileage.rate_per_km}円）</p>
          <p className="text-mark">{c.mileage.source === 'google' ? 'Googleマップの最適ルートで計算' : c.mileage.source === 'osm' ? 'OpenStreetMapの道路データで計算' : '本人が入力した距離（経路は未確認）'} ・ <a href={c.mileage.map_url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center underline">地図でルートを見る</a></p>
        </div>
      )}
      {c.description && <p className="whitespace-pre-wrap wrap-break-word text-ink-2">{c.description}</p>}
      <ReceiptLinks receipts={c.receipts} />
      {c.review_comment && (
        <p className={`rounded-lg px-3 py-2 text-xs ${c.status === 'rejected' ? 'bg-alert-soft text-alert' : 'bg-side text-ink-2'}`}>
          {c.reviewer ?? '管理者'} のコメント: {c.review_comment}
        </p>
      )}
      {c.in_batch && c.status === 'approved' && <p className="rounded-lg bg-soft px-3 py-2 text-xs text-ink-2">全銀データに入っています。銀行で振り込まれて「振込済」にすると、返金済になります。</p>}
      {c.pay_plan && !c.in_batch && (c.status === 'pending' || c.status === 'approved') && (
        <p className={`rounded-lg px-3 py-2 text-xs ${c.pay_plan.late ? 'bg-wait-soft text-wait' : 'bg-side text-ink-2'}`}>
          {c.pay_plan.late
            ? `申請の期限を過ぎたため、${Number(c.pay_plan.period.slice(5))}月分（締め ${shortDate(c.pay_plan.closing_date)}）として扱われ、${shortDate(c.pay_plan.pay_date)}の返金予定です。`
            : `返金の予定: ${shortDate(c.pay_plan.pay_date)}（${Number(c.pay_plan.period.slice(5))}月分・締め ${shortDate(c.pay_plan.closing_date)}。この分の申請期限は ${shortDate(c.pay_plan.deadline)}）`}
        </p>
      )}
      {c.status === 'approved' && c.can_edit && c.edit_until && (
        <p className="rounded-lg bg-soft px-3 py-2 text-xs text-ink-2">
          締め日（{dateLabel(c.edit_until)}）までは、内容を変更して再度承認を依頼できます。変更すると承認待ちに戻ります。
        </p>
      )}
      {c.status === 'approved' && c.payslip && (
        <p className="text-xs text-ink-2">{Number(c.payslip.pay_month.slice(5))}月分の{c.payslip.title}に合算されています。明細が支払済になると、返金済になります。</p>
      )}
      {c.status === 'paid' && <p className="text-xs text-ok">{c.reimbursed_at} に返金済み{c.reimburse_note ? `（${c.reimburse_note}）` : ''}</p>}
    </div>
  );
}

export function ClaimHeader({ c, showUser }: { c: Claim; showUser?: boolean }) {
  return (
    <ApplicationLine
      date={dateLabel(c.expense_date)}
      title={c.title}
      meta={<>
        {showUser && <span className="font-medium text-ink-2">{c.user.name}</span>}
        <span>{c.category}</span>
        <span className="text-ink-3">{c.payment_method === 'personal' ? '立替' : '会社負担'}</span>
        {c.unit && <span className="text-ink-3" title="申請した部門">{c.unit.name}</span>}
        {c.budget && <span className="text-wait">予算超過</span>}
        {c.trip && <span className="text-ink-3" title="紐付いた出張">{c.trip.destination} 出張</span>}
      </>}
      status={<StatusBadge c={c} />}
      amount={yen(c.amount)}
    />
  );
}
