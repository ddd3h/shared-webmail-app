'use client';
import { dateLabel, yen } from '@/components/work/ui';
import { shortDate, type Plan } from '@/lib/pay-schedule';

export type Receipt = { id: string; filename: string; content_type: string; size: number };
export type Claim = {
  id: string; user: { id: string; name: string }; expense_date: string; category: string; title: string; amount: number;
  payment_method: 'personal' | 'company'; description: string | null; status: 'pending' | 'approved' | 'rejected' | 'paid';
  can_edit?: boolean; edit_until?: string | null;
  reviewer: string | null; review_comment: string | null; reimbursed_at: string | null; reimburse_note: string | null; receipts: Receipt[];
  payslip: { id: string; pay_month: string; title: string; status: string } | null;
  trip: { id: string; destination: string; start_date: string; end_date: string } | null;
  unit?: { id: string; name: string } | null;   // the 部署 the claim is for
  transit: { from: string | null; to: string | null; summary: string | null; yahoo_url: string | null; google_url: string | null } | null;
  in_batch?: boolean;
  pay_plan: Plan | null;
  mileage: { origin: string; from_home?: boolean; destination: string; round_trip_km: number; rate_per_km: number; source: 'google' | 'osm' | 'manual'; map_url: string } | null;
};
type Sum = { count: number; amount: number };
export type Summary = { pending: Sum; to_reimburse: Sum; in_payslip: Sum; paid: Sum };

export const CATEGORIES = ['交通費', '自家用車', '出張・宿泊費', '交際費', '会議費', '消耗品費', '通信費', '書籍・研修費', 'その他'];
export const STATUS_LABEL = { pending: '承認待ち', approved: '承認済', rejected: '却下', paid: '返金済' } as const;
const STATUS_STYLE = {
  pending: 'bg-amber-100 text-amber-700', approved: 'bg-blue-100 text-blue-700',
  rejected: 'bg-red-100 text-red-700', paid: 'bg-emerald-100 text-emerald-700',
} as const;

export function StatusBadge({ c }: { c: Claim }) {
  // An approved company-paid claim has nothing left to do, so say so instead of "承認済".
  const owed = c.status === 'approved' && c.payment_method === 'personal';
  const label = owed ? (c.payslip ? '給与に合算済' : '返金待ち') : STATUS_LABEL[c.status];
  const style = owed && c.payslip ? 'bg-violet-100 text-violet-700' : STATUS_STYLE[c.status];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${style}`}>{label}</span>;
}

export function PaymentBadge({ m }: { m: Claim['payment_method'] }) {
  return <span className={`shrink-0 rounded-sm px-1.5 py-0.5 text-[11px] ${m === 'personal' ? 'bg-violet-50 text-violet-700' : 'bg-gray-100 text-gray-600'}`}>{m === 'personal' ? '立替' : '会社負担'}</span>;
}

export function ReceiptLinks({ receipts }: { receipts: Receipt[] }) {
  if (receipts.length === 0) return <span className="text-xs text-gray-500">領収書なし</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {receipts.map(r => (
        <a key={r.id} href={`/api/expenses/receipts/${r.id}`} className="inline-flex min-h-10 max-w-full items-center rounded-lg border border-gray-200 px-2.5 text-xs text-blue-600 hover:bg-blue-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500" target="_blank" rel="noopener noreferrer" title={`${r.filename}（新しいタブで開きます）`}>
          <span className="truncate">📎 {r.filename.length > 24 ? `${r.filename.slice(0, 21)}…` : r.filename}</span>
        </a>
      ))}
    </div>
  );
}

export function ClaimDetail({ c }: { c: Claim }) {
  return (
    <div className="space-y-2 text-sm">
      {c.unit && <p className="text-xs text-violet-700">部門: {c.unit.name}（この部門の承認者が承認します）</p>}
      {c.trip && <p className="text-xs text-sky-700">出張: {c.trip.destination}（{c.trip.start_date.slice(5).replace('-', '/')}〜{c.trip.end_date.slice(5).replace('-', '/')}）</p>}
      {c.transit && (
        <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900 space-y-0.5">
          <p>🚆 公共交通機関: {c.transit.from ?? '—'} → {c.transit.to ?? '—'}</p>
          {c.transit.summary && <p className="text-emerald-800 wrap-break-word">{c.transit.summary}</p>}
          {c.transit.yahoo_url && <p className="text-emerald-700">経路を確かめる: <a href={c.transit.yahoo_url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center underline">Yahoo!乗換案内</a> ・ <a href={c.transit.google_url!} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center underline">Googleマップ</a></p>}
        </div>
      )}
      {c.mileage && (
        <div className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900 space-y-0.5">
          <p>🚗 自家用車: {c.mileage.from_home ? '自宅' : c.mileage.origin} → {c.mileage.destination}（往復 {c.mileage.round_trip_km} km × {c.mileage.rate_per_km}円）</p>
          <p className="text-sky-700">{c.mileage.source === 'google' ? 'Googleマップの最適ルートで計算' : c.mileage.source === 'osm' ? 'OpenStreetMapの道路データで計算' : '本人が入力した距離（経路は未確認）'} ・ <a href={c.mileage.map_url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center underline">地図でルートを見る</a></p>
        </div>
      )}
      {c.description && <p className="whitespace-pre-wrap wrap-break-word text-gray-700">{c.description}</p>}
      <ReceiptLinks receipts={c.receipts} />
      {c.review_comment && (
        <p className={`rounded-lg px-3 py-2 text-xs ${c.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-gray-50 text-gray-600'}`}>
          {c.reviewer ?? '管理者'} のコメント: {c.review_comment}
        </p>
      )}
      {c.in_batch && c.status === 'approved' && <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800">全銀データに入っています。銀行で振り込まれて「振込済」にすると、返金済になります。</p>}
      {c.pay_plan && !c.in_batch && (c.status === 'pending' || c.status === 'approved') && (
        <p className={`rounded-lg px-3 py-2 text-xs ${c.pay_plan.late ? 'bg-amber-50 text-amber-800' : 'bg-gray-50 text-gray-600'}`}>
          {c.pay_plan.late
            ? `申請の期限を過ぎたため、${Number(c.pay_plan.period.slice(5))}月分（締め ${shortDate(c.pay_plan.closing_date)}）として扱われ、${shortDate(c.pay_plan.pay_date)}の返金予定です。`
            : `返金の予定: ${shortDate(c.pay_plan.pay_date)}（${Number(c.pay_plan.period.slice(5))}月分・締め ${shortDate(c.pay_plan.closing_date)}。この分の申請期限は ${shortDate(c.pay_plan.deadline)}）`}
        </p>
      )}
      {c.status === 'approved' && c.can_edit && c.edit_until && (
        <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
          締め日（{dateLabel(c.edit_until)}）までは、内容を変更して再度承認を依頼できます。変更すると承認待ちに戻ります。
        </p>
      )}
      {c.status === 'approved' && c.payslip && (
        <p className="text-xs text-violet-700">{Number(c.payslip.pay_month.slice(5))}月分の{c.payslip.title}に合算されています。明細が支払済になると、返金済になります。</p>
      )}
      {c.status === 'paid' && <p className="text-xs text-emerald-700">{c.reimbursed_at} に返金済み{c.reimburse_note ? `（${c.reimburse_note}）` : ''}</p>}
    </div>
  );
}

export function ClaimHeader({ c, showUser }: { c: Claim; showUser?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          <span>{dateLabel(c.expense_date)}</span><span>{c.category}</span>{showUser && <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-gray-700">{c.user.name}</span>}
          <PaymentBadge m={c.payment_method} />
          {c.unit && <span className="rounded-sm bg-violet-50 px-1.5 py-0.5 text-[11px] text-violet-700" title="申請した部門">{c.unit.name}</span>}
          {c.trip && <span className="rounded-sm bg-sky-50 px-1.5 py-0.5 text-[11px] text-sky-700">✈ {c.trip.destination}</span>}
        </div>
        <div className="mt-0.5 text-sm font-medium text-gray-900 wrap-break-word">{c.title}</div>
      </div>
      <StatusBadge c={c} />
      <div className="shrink-0 text-right text-base font-bold tabular-nums">{yen(c.amount)}</div>
    </div>
  );
}
