'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Notice, Stat, Stats, api, btn, btnPrimary, inp, yen, PanelSkeleton, modalFooter, textAction, LoadError } from '@/components/work/ui';
import { BudgetOverNote, CATEGORIES, ClaimDetail, ClaimHeader, type BudgetNote, type Claim, type Summary } from './shared';
import Empty from '@/components/ui/Empty';
import Icon from '@/components/ui/Icon';
import { ApplicationHead, ApplicationItem } from '@/components/ui/ApplicationRow';
import FilterBar from '@/components/mobile/FilterBar';
import { MILEAGE_CATEGORY } from '@/lib/expense';
import { googleTransitLink, yahooTransitLink, type TransitRoute } from '@/lib/transit';

type Trip = { id: string; destination: string; start_date: string; end_date: string };
type Form = { id?: string; trip_id: string; unit_id: string; expense_date: string; category: string; title: string; amount: string; payment_method: 'personal' | 'company'; description: string; destination: string; origin: string; manual_km: string; transit_from: string; transit_to: string; transit_time: string; transit_summary: string };
type MileageInfo = { rate_per_km: number; route_service: boolean; home_address: string | null };
type Estimate = { destination: string; round_trip_km: number; rate_per_km: number; amount: number; source: 'google' | 'osm' | 'manual'; map_url: string };
const MILEAGE_ERRORS: Record<string, string> = {
  home_not_set: '出発地を入力してください（プロフィールで自宅を登録すると、初期値になります）',
  route_not_found: '行き先が見つかりません。住所や施設名をもう少し詳しく入力してください',
  route_failed: 'ルートを調べられませんでした。しばらくしてからもう一度お試しください',
  distance_required: '片道の距離（km）を入力してください',
  manual_not_allowed: 'ルートは自動で調べます。行き先だけ入力してください',
  too_many_requests: '計算の回数が多すぎます。少し待ってからもう一度お試しください',
  unit_required: '部門を選んでください',
  invalid_unit: '選んだ部門に所属していません。部門を選び直してください',
};
const FILTERS = [{ k: '', l: 'すべて' }, { k: 'pending', l: '承認待ち' }, { k: 'owed', l: '返金待ち' }, { k: 'paid', l: '返金済' }, { k: 'rejected', l: '却下' }];
const MAX_FILES = 5;

export default function MyExpenses({ initialTripId }: { initialTripId?: string }) {
  const [items, setItems] = useState<Claim[]>([]);
  const [loaded, setLoaded] = useState(false);   // the first answer has arrived (until then: a placeholder, not "nothing here")
  const [summary, setSummary] = useState<Summary | null>(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [units, setUnits] = useState<{ id: string; name: string; position: string | null }[] | null>(null);   // my 部署: the claim is made for one of them
  const [mi, setMi] = useState<MileageInfo | null>(null);   // own-car claims: the rate, whether routes are searched, whether a home address is on file
  const [est, setEst] = useState<Estimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estError, setEstError] = useState<string | null>(null);
  const [transitInApp, setTransitInApp] = useState(false);   // 交通費 by train/bus: the route can be shown here (Google Maps way of searching), otherwise links to free sites
  const [transitRoutes, setTransitRoutes] = useState<(TransitRoute & { summary: string })[]>([]);   // the candidates to choose from (the shortest first)
  const [transitPick, setTransitPick] = useState(0);
  const transit = transitRoutes[transitPick] ?? null;
  const [transitBusy, setTransitBusy] = useState(false);
  const [transitError, setTransitError] = useState<string | null>(null);
  const [budget, setBudget] = useState<BudgetNote | null>(null);   // the budgets this claim would go over (asked while the form is filled in)
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loadError, setLoadError] = useState('');

  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoadError('');
    try {
      const res = await fetch(`/api/expenses${filter ? `?status=${filter}` : ''}`);
      if (mine !== seq.current) return; // ignore a stale response
      if (res.ok) { const d = await res.json(); setItems(d.items); setSummary(d.summary); }
      else setLoadError('経費の申請を読み込めませんでした。');
    } catch {
      if (mine !== seq.current) return;
      setLoadError('経費の申請を読み込めませんでした。');
    } finally {
      if (mine === seq.current) setLoaded(true);
    }
  }, [filter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { fetch('/api/expenses/mileage').then(r => r.json()).then(setMi).catch(() => {}); fetch('/api/expenses/transit').then(r => r.json()).then(d => setTransitInApp(!!d.in_app)).catch(() => {}); }, []);
  // the form was opened before the home address arrived: it starts from home as soon as it is known (a start typed meanwhile is kept)
  useEffect(() => { if (mi?.home_address) setForm(f => (f && !f.id && f.origin === '' ? { ...f, origin: mi.home_address! } : f)); }, [mi]);
  useEffect(() => { fetch('/api/profile/units').then(r => (r.ok ? r.json() : { units: [] })).then(d => setUnits(d.units ?? [])).catch(() => setUnits([])); }, []);
  // the form was opened before my 部署 arrived: it starts with the first one
  useEffect(() => { if (units?.length) setForm(f => (f && !f.id && !f.unit_id ? { ...f, unit_id: units[0].id } : f)); }, [units]);
  useEffect(() => {
    fetch('/api/trips?status=approved').then(r => r.json()).then(d => setTrips((d.items || []).map((t: any) => ({ id: t.id, destination: t.destination, start_date: t.start_date, end_date: t.end_date })))).catch(() => setTrips([]));
  }, []);
  // arriving from a trip's "この出張の経費を申請" link: open the form with that trip selected
  const prefilled = useRef(false);
  useEffect(() => {
    if (!initialTripId || prefilled.current || trips === null) return;
    prefilled.current = true;
    if (trips.some(t => t.id === initialTripId)) openForm({ ...blank(), trip_id: initialTripId });
  }, [initialTripId, trips]); // eslint-disable-line react-hooks/exhaustive-deps
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 5000); }

  const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const blank = (): Form => ({ trip_id: '', unit_id: units?.[0]?.id ?? '', expense_date: today(), category: CATEGORIES[0], title: '', amount: '', payment_method: 'personal', description: '', destination: '', origin: mi?.home_address ?? '', manual_km: '', transit_from: '', transit_to: '', transit_time: '', transit_summary: '' });
  const editing = form?.id ? items.find(i => i.id === form.id) : undefined;

  const isMileage = form?.category === MILEAGE_CATEGORY;
  // 部署の予算: once the 部門, the date and the amount are there, ask whether the claim would go over (the server decides again when it is sent)
  const amount = !form ? 0 : isMileage ? est?.amount ?? 0 : Number(form.amount);
  const budgetKey = form && form.unit_id && form.expense_date && Number.isInteger(amount) && amount > 0 ? JSON.stringify({ unit_id: form.unit_id, expense_date: form.expense_date, amount, claim_id: form.id }) : null;
  useEffect(() => {
    setBudget(null);
    if (!budgetKey) return;
    let current = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch('/api/expenses/budget-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: budgetKey });
        const d = res.ok ? await res.json() : null;
        if (current && d?.action) setBudget(d);
      } catch { /* not told now: sending the claim answers it */ }
    }, 400);
    return () => { current = false; clearTimeout(t); };
  }, [budgetKey]);
  // the destination or the typed distance changed: the figure on screen is no longer the one for it
  function editForm(next: Form) {
    if (next.destination !== form?.destination || next.origin !== form?.origin || next.manual_km !== form?.manual_km) { setEst(null); setEstError(null); }
    if (next.transit_from !== form?.transit_from || next.transit_to !== form?.transit_to || next.transit_time !== form?.transit_time || next.expense_date !== form?.expense_date) { setTransitRoutes([]); setTransitError(null); next = { ...next, transit_summary: '' }; }
    setForm(next);
  }
  function openForm(f: Form, claim?: Claim) {
    setFiles([]); setEstError(null); setTransitRoutes([]); setTransitError(null); setFormError(null);
    setEst(claim?.mileage ? { destination: claim.mileage.destination, round_trip_km: claim.mileage.round_trip_km, rate_per_km: claim.mileage.rate_per_km, amount: claim.amount, source: claim.mileage.source, map_url: claim.mileage.map_url } : null);
    setForm(f);
  }
  async function showTransit() {
    if (!form || !form.transit_from.trim() || !form.transit_to.trim()) return;
    setTransitBusy(true); setTransitError(null); setTransitRoutes([]); setTransitPick(0);
    try {
      const res = await api('/api/expenses/transit', 'POST', { from: form.transit_from.trim(), to: form.transit_to.trim(), date: form.expense_date, ...(form.transit_time ? { time: form.transit_time } : {}) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setTransitError(d.error === 'route_not_found' ? 'ルートが見つかりません。駅名や住所をもう少し詳しく入力してください' : d.error === 'too_many_requests' ? '調べる回数が多すぎます。少し待ってからもう一度お試しください' : 'ルートを調べられませんでした。下の乗換案内のリンクで調べてください'); return; }
      const found: (TransitRoute & { summary: string })[] = d.routes ?? (d.route ? [d.route] : []);
      if (found.length) { setTransitRoutes(found); setForm({ ...form, transit_summary: found[0].summary }); }
    } finally { setTransitBusy(false); }
  }

  async function estimate() {
    if (!form || !form.destination.trim()) return;
    setEstimating(true); setEstError(null); setEst(null);
    try {
      const body: Record<string, unknown> = { destination: form.destination.trim(), origin: form.origin.trim() };
      if (mi && !mi.route_service) body.manual_one_way_km = Number(form.manual_km);
      const res = await api('/api/expenses/mileage/estimate', 'POST', body);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setEstError(MILEAGE_ERRORS[d.error] ?? '計算できませんでした'); return; }
      setEst(d);
      if (!form.title.trim()) setForm({ ...form, title: `自家用車: ${form.origin.trim() === (mi?.home_address ?? '') ? '自宅' : form.origin.trim()}→${form.destination.trim()}` });
    } finally { setEstimating(false); }
  }

  async function save() {
    if (!form) return;
    const wasApproved = editing?.status === 'approved';
    setSaving(true);
    setFormError(null);
    try {
      let id = form.id;
      let sent: BudgetNote | undefined;   // what the server said about the budget when it took the claim
      if (id) {
        const res = await api(`/api/expenses/${id}`, 'PATCH', {
          expense_date: form.expense_date, category: form.category, title: form.title,
          payment_method: form.payment_method, description: form.description || null, trip_id: form.trip_id || null, ...(form.unit_id ? { unit_id: form.unit_id } : {}),
          ...(form.category === '交通費' ? { transit_from: form.transit_from.trim() || null, transit_to: form.transit_to.trim() || null, transit_summary: form.transit_summary.trim() || null } : {}),
          ...(isMileage ? { destination: form.destination.trim(), origin: form.origin.trim(), ...(est?.source === 'manual' && form.manual_km ? { manual_one_way_km: Number(form.manual_km) } : {}) } : { amount: Number(form.amount) }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { if (d.error === 'budget_exceeded') { setBudget(d.budget); return; } throw new Error(MILEAGE_ERRORS[d.error] ?? ''); }
        sent = d.budget;
        if (files.length) {
          const fd = new FormData(); files.forEach(f => fd.append('file', f));
          const r = await fetch(`/api/expenses/${id}/receipts`, { method: 'POST', body: fd });
          if (!r.ok) { flash('error', '申請は更新しましたが、領収書のアップロードに失敗しました（画像かPDF・10MBまで・合計5枚まで）'); setForm(null); setFiles([]); load(); return; }
        }
      } else {
        const fd = new FormData();
        (['expense_date', 'category', 'title', 'payment_method', 'description'] as const).forEach(k => fd.append(k, form[k]));
        if (form.category === '交通費') { for (const k of ['transit_from', 'transit_to', 'transit_summary'] as const) if (form[k].trim()) fd.append(k, form[k].trim()); }
        if (isMileage) { fd.append('destination', form.destination.trim()); fd.append('origin', form.origin.trim()); if (est?.source === 'manual' && form.manual_km) fd.append('manual_one_way_km', form.manual_km); } else fd.append('amount', form.amount);
        if (form.trip_id) fd.append('trip_id', form.trip_id);
        if (form.unit_id) fd.append('unit_id', form.unit_id);
        files.forEach(f => fd.append('file', f));
        const res = await fetch('/api/expenses', { method: 'POST', body: fd });
        if (!res.ok) {
          const e = await res.json().catch(() => ({}));
          if (e.error === 'budget_exceeded') { setBudget(e.budget); return; }
          throw new Error(MILEAGE_ERRORS[e.error] ?? (e.error === 'invalid_file_type' ? '領収書は画像かPDFのみ添付できます' : e.error === 'file_too_large' ? '領収書は1枚10MBまでです' : ''));
        }
        sent = (await res.json().catch(() => ({}))).budget;
      }
      setForm(null); setFiles([]); flash('success', form.id ? (wasApproved ? '申請を更新しました。再度承認が必要です' : '申請を更新しました') : sent?.action === 'escalate' ? '申請しました。予算を超えているため、上位の部署の人が承認します' : '申請しました'); load();
    } catch (e: any) {
      setFormError(e?.message || '保存に失敗しました。入力内容（金額は1円以上の整数）を確認してください');
    } finally { setSaving(false); }
  }

  async function withdraw(id: string) {
    if (!confirm('この申請を取り下げますか？')) return;
    const res = await api(`/api/expenses/${id}`, 'DELETE');
    if (res.ok) { setOpen(null); load(); } else flash('error', '取り下げできませんでした');
  }
  async function removeReceipt(rid: string) {
    const res = await api(`/api/expenses/receipts/${rid}`, 'DELETE');
    if (res.ok) load(); else flash('error', '削除できませんでした');
  }

  return (
    <div className="space-y-4">
      {!loaded && <PanelSkeleton />}
      {summary && (
        <Stats>
          <Stat label="承認待ち" value={yen(summary.pending.amount)} sub={`${summary.pending.count}件`} />
          <Stat label="返金待ちの立替金" value={yen(summary.to_reimburse.amount + summary.in_payslip.amount)} sub={summary.in_payslip.count > 0 ? `うち給与明細に合算済 ${yen(summary.in_payslip.amount)}` : `${summary.to_reimburse.count}件・承認済で、まだ返金されていない分`} />
          <Stat label="返金済みの合計" value={yen(summary.paid.amount)} sub={`${summary.paid.count}件`} />
        </Stats>
      )}
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}
      <FilterBar filters={FILTERS} value={filter} onChange={setFilter} action={{ label: '＋ 経費を申請', className: btnPrimary, onClick: () => openForm(blank()) }} />

      <div className={loaded ? 'tab-fade' : ''}>
        {items.length > 0 && <ApplicationHead />}
        <ul className="rows">
        {loaded && items.length === 0 && !loadError && <li><Empty icon="wallet" title="申請はありません" hint="「＋」から新しく申請できます" /></li>}
        {items.map(c => (
          <ApplicationItem key={c.id} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} line={<ClaimHeader c={c} />}>
            {open === c.id && (
              <>
                <ClaimDetail c={c} />
                {(c.can_edit ?? (c.status === 'pending' || c.status === 'rejected')) && (
                  <div className="flex flex-wrap gap-1 text-xs">
                    <button type="button" className={`${textAction} text-ink-2 hover:text-ink`} onClick={() => openForm({ id: c.id, trip_id: c.trip?.id ?? '', unit_id: c.unit?.id ?? units?.[0]?.id ?? '', expense_date: c.expense_date, category: c.category, title: c.title, amount: String(c.amount), payment_method: c.payment_method, description: c.description || '', destination: c.mileage?.destination ?? '', origin: c.mileage?.origin ?? '', manual_km: '', transit_from: c.transit?.from ?? '', transit_to: c.transit?.to ?? '', transit_time: '', transit_summary: c.transit?.summary ?? '' }, c)}>
                      {c.status === 'rejected' ? '修正して再申請' : c.status === 'approved' ? '変更して再承認' : '編集'}
                    </button>
                    {(c.status === 'pending' || c.status === 'rejected') && <button type="button" className={`${textAction} text-alert`} onClick={() => withdraw(c.id)}>取り下げ</button>}
                  </div>
                )}
              </>
            )}
          </ApplicationItem>
        ))}
        </ul>
      </div>

      {form && (
        <Modal title={form.id ? (editing?.status === 'rejected' ? '修正して再申請' : editing?.status === 'approved' ? '変更して再承認' : '申請を編集') : '経費を申請'} onClose={() => setForm(null)}>
          <div className="space-y-3">
            {editing?.status === 'approved' && (
              <p className="rounded-lg bg-soft px-3 py-2 text-xs text-ink-2">
                承認済みの申請です。保存すると承認待ちに戻り、再度承認が必要になります。
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div><label className="label" htmlFor="expense-date">利用日</label><input id="expense-date" type="date" className={inp} value={form.expense_date} onChange={e => setForm({ ...form, expense_date: e.target.value })} /></div>
              <div><label className="label" htmlFor="expense-category">勘定科目</label>
                <select id="expense-category" className={inp} value={form.category} onChange={e => editForm({ ...form, category: e.target.value })}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></div>
            </div>
            {units && units.length > 0 && (
              <div><label className="label" htmlFor="expense-unit">部門</label>
                <select id="expense-unit" className={inp} value={form.unit_id} onChange={e => setForm({ ...form, unit_id: e.target.value })}>
                  {units.map(u => <option key={u.id} value={u.id}>{u.name}{u.position ? `（${u.position}）` : ''}</option>)}
                </select>
                <p className="mt-0.5 text-xs text-ink-3">{units.length > 1 ? 'どの部門の経費かを選びます。選んだ部門の承認者が承認します。' : '所属している部門です。この部門の承認者が承認します。'}</p>
              </div>
            )}
            {(() => {
              // a cancelled trip the claim is already linked to must stay visible as an option
              const options = [...(trips ?? [])];
              if (editing?.trip && !options.some(t => t.id === editing.trip!.id)) options.push(editing.trip);
              if (options.length === 0) return null;
              const sel = options.find(t => t.id === form.trip_id);
              const outside = sel && (form.expense_date < sel.start_date || form.expense_date > sel.end_date);
              return (
                <div><label className="label" htmlFor="expense-trip">出張に紐付ける（任意）</label>
                  <select id="expense-trip" className={inp} value={form.trip_id} onChange={e => setForm({ ...form, trip_id: e.target.value })}>
                    <option value="">紐付けない</option>
                    {options.map(t => <option key={t.id} value={t.id}>{t.destination}（{t.start_date.slice(5).replace('-', '/')}〜{t.end_date.slice(5).replace('-', '/')}）</option>)}
                  </select>
                  {outside && <p className="mt-1 text-xs text-wait">利用日が出張期間外です（事前に購入した切符などの場合はそのままで構いません）。</p>}
                </div>
              );
            })()}
            <div><label className="label" htmlFor="expense-title">件名・用途</label><input id="expense-title" className={inp} placeholder="例: A社訪問の交通費（川越→新宿）" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></div>
            {isMileage ? (
              <div className="space-y-2 rounded-xl bg-soft p-3">
                {(
                  <>
                    <p className="text-xs text-mark">出発地から行き先までの往復を、{mi ? `1kmあたり${mi.rate_per_km}円` : '1kmあたりの単価'}で計算します。出発地は自宅が初期値で、自宅以外から出発したときは書き換えられます。</p>
                    <div><label className="label" htmlFor="mileage-origin">出発地（住所・施設名）</label>
                      <input id="mileage-origin" className={inp} placeholder="例: 東京都新宿区西新宿2-8-1" maxLength={300} value={form.origin} onChange={e => editForm({ ...form, origin: e.target.value })} />
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        {mi?.home_address
                          ? (form.origin.trim() === mi.home_address
                            ? <span className="text-ink-3">自宅から出発</span>
                            : <button type="button" className="-mx-1 inline-flex min-h-10 items-center rounded-md px-1 text-mark hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark" onClick={() => editForm({ ...form, origin: mi.home_address! })}>自宅に戻す</button>)
                          : <span className="text-wait">自宅が未登録です。<a href="/profile#home" className="underline">プロフィールで自宅を登録</a>すると、ここに入ります。</span>}
                      </div></div>
                    <div><label className="label" htmlFor="mileage-destination">行き先（住所・施設名）</label>
                      <input id="mileage-destination" className={inp} placeholder="例: 東京都港区芝公園4-2-8（東京タワー）" maxLength={300} value={form.destination} onChange={e => editForm({ ...form, destination: e.target.value })} /></div>
                    {mi && !mi.route_service && (
                      <div><label className="label" htmlFor="mileage-km">片道の距離（km）</label>
                        <input id="mileage-km" type="number" min={0.1} step={0.1} className={`${inp} text-right`} value={form.manual_km} onChange={e => editForm({ ...form, manual_km: e.target.value })} />
                        <p className="mt-1 text-xs text-wait">ルートの自動検索を使わない設定のため、距離を自分で入力します。承認者が地図で確認します。</p></div>
                    )}
                    <button type="button" className={`${btn} w-full`} disabled={estimating || !form.destination.trim() || !form.origin.trim() || (mi !== null && !mi.route_service && !(Number(form.manual_km) > 0))} onClick={estimate}>{estimating ? '計算中…' : mi && !mi.route_service ? '金額を計算' : 'ルートを調べて金額を計算'}</button>
                    {estError && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-xs text-alert">{estError}</p>}
                    {est && (
                      <div className="rounded-lg bg-panel px-3 py-2 text-sm" data-testid="mileage-result">
                        <div className="text-xs text-ink-3">往復 {est.round_trip_km} km × {est.rate_per_km}円</div>
                        <div className="text-lg font-bold tabular-nums">{yen(est.amount)}</div>
                        <a href={est.map_url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center text-xs text-mark underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark">地図でルートを確認</a>
                      </div>
                    )}
                    <p className="text-xs text-ink-2">承認後、立替金として返金されます（自家用車は立替になります）。</p>
                  </>
                )}
              </div>
            ) : (
              <>
            {form.category === '交通費' && (
              <div className="space-y-2 rounded-xl bg-side p-3" data-testid="transit-box">
                <p className="text-xs text-ink-2">電車・バスで移動したときは、出発と到着を入れると、ルートの候補を調べられます（任意）。選んだルートは申請に残り、承認者が確認できます。</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div><label className="label" htmlFor="transit-from">出発（駅・住所）</label><input id="transit-from" className={inp} placeholder="例: 川越駅" maxLength={300} value={form.transit_from} onChange={e => editForm({ ...form, transit_from: e.target.value })} /></div>
                  <div><label className="label" htmlFor="transit-to">到着（駅・住所）</label><input id="transit-to" className={inp} placeholder="例: 新宿駅" maxLength={300} value={form.transit_to} onChange={e => editForm({ ...form, transit_to: e.target.value })} /></div>
                </div>
                <div className="max-w-[10rem]"><label className="label" htmlFor="transit-time">出発時刻（任意）</label><input id="transit-time" type="time" className={inp} value={form.transit_time} onChange={e => editForm({ ...form, transit_time: e.target.value })} /></div>
                {form.transit_from.trim() && form.transit_to.trim() && (
                  <div className="flex flex-wrap gap-2">
                    {transitInApp && <button type="button" className={btn} disabled={transitBusy} onClick={showTransit}>{transitBusy ? '調べています…' : 'ルートを調べる'}</button>}
                    <a className={`${btn} inline-flex items-center`} target="_blank" rel="noreferrer" href={yahooTransitLink({ from: form.transit_from.trim(), to: form.transit_to.trim(), date: form.expense_date, time: form.transit_time || undefined })}>Yahoo!乗換案内で見る ↗</a>
                    <a className={`${btn} inline-flex items-center`} target="_blank" rel="noreferrer" href={googleTransitLink({ from: form.transit_from.trim(), to: form.transit_to.trim(), date: form.expense_date })}>Googleマップで見る ↗</a>
                  </div>
                )}
                {!transitInApp && form.transit_from.trim() && form.transit_to.trim() && <p className="text-xs text-ink-3">この画面でルートを表示するには、システム管理者がGoogleマップの設定をする必要があります。上のボタンで、乗換案内サイトの最適ルートを無料で開けます。</p>}
                {transitError && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-xs text-alert">{transitError}</p>}
                {transitRoutes.length > 0 && (
                  <div className="space-y-2" data-testid="transit-result" role="radiogroup" aria-label="ルートの候補">
                    {transitRoutes.length > 1 && <p className="text-xs text-ink-2">ルートの候補です。使ったルートを選んでください（選んだルートが申請に残ります）。</p>}
                    {transitRoutes.map((r, i) => (
                      <div key={i} data-testid="transit-option" className={`rounded-lg border bg-panel px-3 py-2 text-sm space-y-1 ${i === transitPick ? 'border-ink ring-1 ring-ink' : 'border-line'}`}>
                        <label className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1">
                          {transitRoutes.length > 1 && <input type="radio" name="transit-route" className="h-4 w-4" aria-label={`候補${i + 1}${r.tags?.length ? `（${r.tags.join('・')}）` : ''}`} checked={i === transitPick} onChange={() => { setTransitPick(i); setForm({ ...form, transit_summary: r.summary }); }} />}
                          <span className="text-xs text-ink-2">約{r.minutes}分 ・ 乗換{r.transfers}回{r.fare_yen !== null ? ` ・ 運賃 ${yen(r.fare_yen)}` : ' ・ 運賃は分かりません'}</span>
                          {r.tags?.map(t => <span key={t} className="rounded-sm bg-soft px-1.5 py-0.5 text-[11px] font-medium text-ink-2">{t}</span>)}
                        </label>
                        <ol className="space-y-0.5 text-xs text-ink">
                          {r.steps.map((s, j) => <li key={j}>{s.kind === 'walk' ? `徒歩 約${s.minutes}分` : `${s.line ?? '電車・バス'}（${s.from ?? ''} → ${s.to ?? ''}）約${s.minutes}分`}</li>)}
                        </ol>
                      </div>
                    ))}
                    {transit?.fare_yen != null && <button type="button" className="-mx-1 inline-flex min-h-10 items-center self-start rounded-md px-1 text-xs text-mark underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark" onClick={() => setForm({ ...form, amount: String(transit.fare_yen) })}>この運賃を金額に入れる</button>}
                    <p className="text-[11px] text-ink-3">運賃や経路は目安です。実際に払った金額を入力してください。</p>
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div><label className="label" htmlFor="expense-amount">金額（円）</label><input id="expense-amount" type="number" min={1} className={`${inp} text-right`} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
                <div><label className="label" htmlFor="expense-payment">支払方法</label>
                  <select id="expense-payment" className={inp} value={form.payment_method} onChange={e => setForm({ ...form, payment_method: e.target.value as 'personal' | 'company' })}><option value="personal">立替（自分で支払った）</option><option value="company">会社負担（会社カード等）</option></select></div>
              </div>
              {form.payment_method === 'personal' && <p className="text-xs text-ink-2 bg-soft rounded-lg px-3 py-2">承認後、立替金の返金対象になります。</p>}
              </>
            )}
            {budget && budget.action !== 'reject' && <BudgetOverNote note={budget} form />}
            <div><label className="label" htmlFor="expense-description">備考</label><textarea id="expense-description" className={inp} rows={2} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></div>
            <div>
              <span className="block text-xs text-ink-2">領収書（画像・PDF、1枚10MBまで、合計{MAX_FILES}枚まで）</span>
              {editing && editing.receipts.length > 0 && (
                <ul className="my-2 space-y-1">
                  {editing.receipts.map(r => (
                    <li key={r.id} className="flex items-center justify-between gap-2 rounded-lg bg-side px-3 py-1.5 text-xs"><span className="truncate">{r.filename}</span><button type="button" className="inline-flex min-h-10 shrink-0 items-center rounded-lg px-2 text-alert hover:bg-alert-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark" onClick={() => removeReceipt(r.id)}>削除</button></li>
                  ))}
                </ul>
              )}
              <input id="expense-receipts" type="file" multiple accept="image/*,application/pdf" className="peer sr-only" onChange={e => setFiles(Array.from(e.target.files || []))} />
              <label htmlFor="expense-receipts" className="mt-1 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-edge bg-side px-4 text-sm font-medium text-ink-2 hover:bg-soft peer-focus-visible:ring-2 peer-focus-visible:ring-mark peer-focus-visible:ring-offset-2">
                <Icon name="clip" className="h-4 w-4" /> 領収書を選択
              </label>
              {files.length > 0 && <p className="mt-1 text-xs text-ink-3">{files.length}枚を添付します（{files.map(f => f.name).join('、')}）</p>}
            </div>
          </div>
          <div className={modalFooter}>
            {budget?.action === 'reject' && <div className="w-full"><BudgetOverNote note={budget} form /></div>}
            {formError && <p role="alert" className="w-full rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{formError}</p>}
            <button type="button" className={btn} onClick={() => setForm(null)}>閉じる</button><button type="button" className={btnPrimary} disabled={saving || (isMileage && !est) || budget?.action === 'reject'} onClick={save}>{saving ? '送信中…' : form.id ? (editing?.status === 'approved' ? '変更を保存して再承認' : '更新して申請') : '申請する'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
