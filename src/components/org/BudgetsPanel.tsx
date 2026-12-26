'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LoadError, Modal, Notice, PanelSkeleton, api, btn, btnPrimary, inp, modalFooter, textAction, yen } from '@/components/work/ui';
import Empty from '@/components/ui/Empty';
import FilterPills from '@/components/ui/FilterPills';
import { MAX_BUDGET, OVER_ACTION_KEYS, OVER_ACTIONS, nextPeriod, periodLabel, presetPeriods, type OverAction } from '@/lib/budget';
import { flattenTree, type OrgData } from './types';

type Item = { id: string; unit_id: string; unit_name: string; start_date: string; end_date: string; amount: number; action: OverAction; note: string | null; spent: number; pending: number };
type Loaded = { items: Item[]; editable: string[]; visible: string[] };
type Draft = { id?: string; unit_id: string; unit_name: string; start_date: string; end_date: string; amount: string; action: OverAction; note: string };
type View = 'current' | 'ended';
const VIEWS: { k: View; l: string }[] = [{ k: 'current', l: '今の期間・これから' }, { k: 'ended', l: '終わった期間' }];
const ERRORS: Record<string, string> = {
  duplicate_period: 'この部署には、同じ期間の予算がもうあります。期間を変えるか、今ある予算を編集してください',
  forbidden: 'この部署の予算を決める権限がありません',
  not_found: 'この予算は見つかりませんでした。画面を開き直してください',
};
const todayJst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

// 部署ごとの経費の予算。決めるのは管理者と、上の部署で「下位の部署の予算を決める」権限のある人。経理と、その部署の人（権限のある役職）は見るだけ。
export default function BudgetsPanel({ data }: { data: OrgData }) {
  const [view, setView] = useState<View>('current');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoadError('');
    try {
      const res = await fetch(`/api/org/budgets${view === 'ended' ? '?ended=1' : ''}`);
      if (mine !== seq.current) return; // the view was switched meanwhile
      if (!res.ok) throw new Error('failed');
      setLoaded(await res.json());
    } catch {
      if (mine === seq.current) setLoadError('予算を読み込めませんでした。');
    }
  }, [view]);
  useEffect(() => { void load(); }, [load]);

  const openDraft = (d: Draft) => { setDraftError(null); setDraft(d); };
  const blank = (unit: { id: string; name: string }): Draft => {
    const month = presetPeriods(todayJst())[0];
    return { unit_id: unit.id, unit_name: unit.name, start_date: month.start_date, end_date: month.end_date, amount: '', action: 'warn', note: '' };
  };
  const fromItem = (b: Item): Draft => ({ id: b.id, unit_id: b.unit_id, unit_name: b.unit_name, start_date: b.start_date, end_date: b.end_date, amount: String(b.amount), action: b.action, note: b.note ?? '' });

  async function save() {
    if (!draft) return;
    setSaving(true); setDraftError(null);
    try {
      const body = { start_date: draft.start_date, end_date: draft.end_date, amount: Number(draft.amount), action: draft.action, note: draft.note.trim() || null };
      const res = draft.id ? await api(`/api/org/budgets/${draft.id}`, 'PUT', body) : await api('/api/org/budgets', 'POST', { unit_id: draft.unit_id, ...body });
      if (!res.ok) { const e = await res.json().catch(() => ({})); setDraftError(ERRORS[e.error] ?? '保存できませんでした。入力を確認してください'); return; }
      setDraft(null);
      // a period that is over is not in the list of the running ones: say where it went
      setMsg({ type: 'success', text: draft.end_date < todayJst() && view === 'current' ? '保存しました。「終わった期間」に入っています' : '保存しました' });
      void load();
    } catch { setDraftError('保存できませんでした。通信を確認してもう一度お試しください'); } finally { setSaving(false); }
  }
  async function remove(b: Item) {
    if (!confirm(`${b.unit_name}の予算（${periodLabel(b.start_date, b.end_date)}）を削除しますか？ この期間の経費は、この予算では止まらなくなります。`)) return;
    const res = await api(`/api/org/budgets/${b.id}`, 'DELETE').catch(() => null);
    setMsg(res?.ok ? { type: 'success', text: '削除しました' } : { type: 'error', text: '削除できませんでした' });
    void load();
  }

  if (!loaded) return loadError ? <LoadError message={loadError} onRetry={load} /> : <PanelSkeleton />;
  const editable = new Set(loaded.editable);
  const visible = new Set(loaded.visible);
  const tree = flattenTree(data.units.filter(u => visible.has(u.id)));
  const valid = !!draft && !!draft.start_date && !!draft.end_date && draft.start_date <= draft.end_date && /^\d+$/.test(draft.amount) && Number(draft.amount) <= MAX_BUDGET;

  return (
    <div className="space-y-3">
      <div className="max-w-3xl space-y-1 text-xs text-ink-3">
        <p>{editable.size > 0 ? '部署ごとに、期間と金額と、超えたときの動きを決めます。' : '部署の予算と、使った額です。決めるのは、上の部署の人とシステム管理者です。'}予算のない部署は、今までどおり申請できます。</p>
        <p className="hidden md:block">利用日が期間に入る経費を、承認待ち・承認済・返金済で数えます（却下は数えません）。下の部署の経費は、上の部署の予算にも数えます。</p>
      </div>
      <FilterPills filters={VIEWS} value={view} onChange={setView} label="期間" />
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}
      {tree.length === 0 && <Empty icon="wallet" title="部署がありません" />}
      <ul className="rows">
        {tree.map(({ unit, depth }) => {
          const items = loaded.items.filter(b => b.unit_id === unit.id);
          const canEdit = editable.has(unit.id);
          if (view === 'ended' && items.length === 0) return null;
          return (
            <li key={unit.id} aria-label={unit.name} className="row"><div style={{ marginLeft: `${Math.min(depth, 3) * 1.25}rem` }} className="space-y-1">
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="min-w-0 flex-1 basis-32 text-sm font-semibold text-ink wrap-break-word">{unit.name}{!canEdit && editable.size > 0 && <span className="ml-2 text-xs font-normal text-ink-3">見るだけ</span>}</span>
                {canEdit && view === 'current' && <button type="button" className={`${textAction} text-ink-2 hover:text-ink`} aria-label={`${unit.name}の予算を追加`} onClick={() => openDraft(blank(unit))}>＋ 予算を追加</button>}
              </div>
              {items.length === 0 && <p className="text-xs text-ink-3">予算なし</p>}
              {items.length > 0 && (
                <ul className="divide-y divide-line">
                  {items.map(b => <BudgetRow key={b.id} b={b} canEdit={canEdit} onEdit={() => openDraft(fromItem(b))} onRemove={() => remove(b)}
                    onNext={() => openDraft({ ...fromItem(b), id: undefined, ...nextPeriod(b.start_date, b.end_date) })} />)}
                </ul>
              )}
            </div></li>
          );
        })}
      </ul>
      {view === 'ended' && loaded.items.length === 0 && tree.length > 0 && <Empty icon="wallet" title="終わった期間の予算はありません" />}

      {draft && (
        <Modal title={`${draft.unit_name}の予算を${draft.id ? '編集' : '追加'}`} onClose={() => setDraft(null)}>
          <div className="space-y-4">
            <fieldset>
              <legend className="label">期間（どちらの日も含みます）</legend>
              <div className="mb-2 flex flex-wrap gap-2">
                {presetPeriods(todayJst()).map(p => (
                  <button key={p.label} type="button" className={`${btn} btn-sm`} aria-pressed={draft.start_date === p.start_date && draft.end_date === p.end_date}
                    onClick={() => setDraft({ ...draft, start_date: p.start_date, end_date: p.end_date })}>{p.label}</button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="min-w-0"><label className="label" htmlFor="budget-start">開始日</label><input id="budget-start" type="date" className={inp} value={draft.start_date} onChange={e => setDraft({ ...draft, start_date: e.target.value })} /></div>
                <div className="min-w-0"><label className="label" htmlFor="budget-end">終了日</label><input id="budget-end" type="date" className={inp} value={draft.end_date} onChange={e => setDraft({ ...draft, end_date: e.target.value })} /></div>
              </div>
              {draft.start_date && draft.end_date && draft.start_date > draft.end_date && <p role="alert" className="mt-1 text-xs text-alert">終了日は、開始日と同じか後の日にしてください。</p>}
            </fieldset>
            <div>
              <label className="label" htmlFor="budget-amount">金額（円）</label>
              <input id="budget-amount" type="number" inputMode="numeric" min={0} max={MAX_BUDGET} step={1} className={`${inp} text-right`} placeholder="1000000" value={draft.amount} onChange={e => setDraft({ ...draft, amount: e.target.value })} />
              {Number(draft.amount) > MAX_BUDGET ? <p role="alert" className="mt-1 text-xs text-alert">{yen(MAX_BUDGET)}までにしてください。</p>
                : draft.amount !== '' && <p className="mt-1 text-right text-xs tabular-nums text-ink-3">{yen(Number(draft.amount))}</p>}
            </div>
            <fieldset className="space-y-2">
              <legend className="label">予算を超える経費が申請されたとき</legend>
              {OVER_ACTION_KEYS.map(a => (
                <label key={a} className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border border-line px-3 py-2 hover:bg-side has-checked:border-ink">
                  <input type="radio" name="budget-action" className="mt-1 h-4 w-4 shrink-0" checked={draft.action === a} onChange={() => setDraft({ ...draft, action: a })} />
                  <span><span className="block text-sm text-ink">{OVER_ACTIONS[a].label}</span><span className="block text-xs text-ink-3">{OVER_ACTIONS[a].hint}</span></span>
                </label>
              ))}
            </fieldset>
            <div><label className="label" htmlFor="budget-note">メモ（任意）</label><input id="budget-note" className={inp} maxLength={200} placeholder="例: 展示会の費用を含む" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} /></div>
            {draft.id && <p className="text-xs text-ink-3">変更は、これからの申請に使います。もう出ている申請の扱いは変わりません。</p>}
          </div>
          <div className={modalFooter}>
            {draftError && <p role="alert" className="w-full rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{draftError}</p>}
            <button type="button" className={btn} onClick={() => setDraft(null)}>閉じる</button>
            <button type="button" className={btnPrimary} disabled={!valid || saving} onClick={save}>{saving ? '保存中…' : '保存'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** One budget: the period and what follows when it is exceeded, how much is used (a bar and the figures), and what can be done with it. */
function BudgetRow({ b, canEdit, onEdit, onRemove, onNext }: { b: Item; canEdit: boolean; onEdit: () => void; onRemove: () => void; onNext: () => void }) {
  const used = b.spent + b.pending;
  const left = b.amount - used;
  const share = (n: number) => `${Math.min(100, (n / Math.max(b.amount, used, 1)) * 100)}%`;
  const today = todayJst();
  const label = periodLabel(b.start_date, b.end_date);
  return (
    <li className="py-2.5" aria-label={`${b.unit_name} ${label}`} data-testid="budget-row">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="text-sm tabular-nums text-ink">{label}</span>
        <span className="text-xs text-ink-3">{b.start_date > today ? 'これから ・ ' : ''}超えたら{OVER_ACTIONS[b.action].label}</span>
        <span className={`ml-auto text-sm font-semibold tabular-nums ${left < 0 ? 'text-alert' : 'text-ink'}`}>{left < 0 ? `${yen(-left)} 超過` : `残り ${yen(left)}`}</span>
      </div>
      <div role="meter" aria-label="使った割合" aria-valuemin={0} aria-valuemax={b.amount} aria-valuenow={Math.min(used, b.amount)} aria-valuetext={`${yen(b.amount)}のうち${yen(used)}`} className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-soft">
        <div className={left < 0 ? 'bg-alert' : 'bg-ink'} style={{ width: share(b.spent) }} />
        <div className={left < 0 ? 'bg-alert/50' : 'bg-ink/35'} style={{ width: share(b.pending) }} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs tabular-nums text-ink-3">
        <span>予算 {yen(b.amount)}</span><span>使った {yen(b.spent)}</span><span>承認待ち {yen(b.pending)}</span>
        {canEdit && (
          <span className="-mr-2.5 ml-auto flex flex-wrap">
            <button type="button" className={`${textAction} text-ink-2 hover:text-ink`} onClick={onNext}>次の期間を作る</button>
            <button type="button" className={`${textAction} text-ink-2 hover:text-ink`} onClick={onEdit}>編集</button>
            <button type="button" className={`${textAction} text-alert`} onClick={onRemove}>削除</button>
          </span>
        )}
      </div>
      {b.note && <p className="text-xs text-ink-2 wrap-break-word">{b.note}</p>}
    </li>
  );
}
