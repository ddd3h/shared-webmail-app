'use client';
import StatusMark, { type Progress } from '@/components/ui/StatusMark';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Notice, PanelSkeleton, TYPE_LABEL, api, btn, btnPrimary, yen, type WorkerType, Stat, Stats } from '@/components/work/ui';
import {
  DISABILITY_LABEL, RELATION_LABEL, SINGLE_STATUS_LABEL, STATUS_LABEL, dependentHint, spouseHint,
  type Person, type YearEndData, type YearEndStatus,
} from '@/lib/year-end';

type Item = { user: { id: string; name: string; worker_type: string }; status: YearEndStatus | 'none'; data: YearEndData | null; submitted_at: string | null; confirmed_at: string | null; version: string | null };
const PROGRESS: Record<string, Progress> = { none: 'none', draft: 'doing', submitted: 'doing', confirmed: 'done' };
const label = (s: string) => (s === 'none' ? '未入力' : STATUS_LABEL[s as YearEndStatus]);
const amount = (n: number | null) => (n === null ? '—' : yen(n));
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('ja-JP') : '');

const Row = ({ k, v }: { k: string; v: string }) => <div><dt className="text-xs text-ink-3">{k}</dt><dd className="text-sm font-medium text-ink wrap-break-word">{v}</dd></div>;

function PersonView({ title, p, hint }: { title: string; p: Person; hint: string }) {
  return (
    <div className="rounded-lg bg-side p-3">
      <p className="text-sm font-semibold text-ink">{title}: {p.name || '（氏名なし）'}</p>
      <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Row k="生年月日" v={p.birth_date || '—'} /><Row k="所得の見込み" v={amount(p.income_estimate)} />
        <Row k="同居" v={p.cohabiting ? '同居' : '別居'} /><Row k="障害・国外" v={[p.disability !== 'none' ? DISABILITY_LABEL[p.disability] : '', p.non_resident ? '国外居住' : ''].filter(Boolean).join('、') || 'なし'} />
      </dl>
      <p className="mt-2 text-xs text-ink-3">目安: {hint}</p>
    </div>
  );
}

function Detail({ d, year }: { d: YearEndData; year: number }) {
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Row k="寡婦・ひとり親" v={SINGLE_STATUS_LABEL[d.self.single_status]} /><Row k="本人の障害" v={DISABILITY_LABEL[d.self.disability]} /><Row k="勤労学生" v={d.self.working_student ? 'はい' : 'いいえ'} />
      </dl>
      {d.spouse ? <PersonView title="配偶者" p={d.spouse} hint={spouseHint(d.spouse)} /> : <p className="text-sm text-ink-3">配偶者: なし</p>}
      {d.dependents.length === 0 ? <p className="text-sm text-ink-3">扶養親族: なし</p> : d.dependents.map((p, i) => <PersonView key={i} title={`扶養親族（${RELATION_LABEL[p.relation]}）`} p={p} hint={dependentHint({ ...p }, year)} />)}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Row k="生命保険料" v={amount(d.deductions.life_insurance)} /><Row k="地震保険料" v={amount(d.deductions.earthquake_insurance)} />
        <Row k="社会保険料（天引き以外）" v={amount(d.deductions.social_insurance)} /><Row k="小規模企業共済・iDeCo" v={amount(d.deductions.small_business_mutual_aid)} />
        <Row k="住宅ローン控除" v={d.deductions.housing_loan ? '受ける' : 'なし'} />
      </dl>
      {d.previous_job.has && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Row k="前の会社" v={d.previous_job.company || '—'} /><Row k="支払金額" v={amount(d.previous_job.income)} /><Row k="源泉徴収税額" v={amount(d.previous_job.tax_withheld)} /><Row k="社会保険料等" v={amount(d.previous_job.social_insurance)} />
        </dl>
      )}
      {d.note && <Row k="備考" v={d.note} />}
    </div>
  );
}

// 経理・人事: everybody's 年末調整 declarations for a year, who has not handed one in, the CSV, and "確認済みにする".
export default function YearEndPanel() {
  const [year, setYear] = useState<number | null>(null);
  const [years, setYears] = useState<number[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const seq = useRef(0);
  const load = useCallback(async (y: number | null) => {
    const mine = ++seq.current;
    setLoadError(false);
    try {
      const res = await fetch(`/api/year-end${y ? `?year=${y}` : ''}`);
      if (mine !== seq.current) return;
      if (!res.ok) throw new Error('failed');
      const b = await res.json();
      if (mine !== seq.current) return;
      setYear(b.year); setYears(b.years); setItems(b.items);
    } catch {
      if (mine !== seq.current) return;
      setLoadError(true);
    } finally {
      if (mine === seq.current) setLoaded(true);
    }
  }, []);
  useEffect(() => { load(null); }, [load]);

  async function confirm(it: Item) {
    setMsg(null);
    const res = await api(`/api/year-end/${it.user.id}/confirm`, 'POST', { year, version: it.version });
    if (res.ok) { setMsg({ type: 'success', text: `${it.user.name}さんの分を確認済みにしました` }); load(year); }
    else {
      const e = await res.json().catch(() => ({}));
      setMsg({ type: 'error', text: e.error === 'changed' ? '本人が内容を直しました。もう一度確かめてください' : '確認済みにできませんでした' });
      load(year);
    }
  }

  const count = (s: string) => items.filter(i => i.status === s).length;
  return (
    <div className="space-y-4">
      <Notice msg={msg} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm text-ink-2" htmlFor="ye-admin-year">対象の年</label>
        <select id="ye-admin-year" className="select w-auto min-h-10 md:min-h-9" value={year ?? ''} onChange={e => { setLoaded(false); load(Number(e.target.value)); }}>
          {years.map(y => <option key={y} value={y}>{y}年分</option>)}
        </select>
        <a className={`${btn} ml-auto`} href={year ? `/api/year-end/export?year=${year}` : undefined} download>CSVでダウンロード</a>
      </div>
      <p className="hidden text-xs text-ink-3 md:block">年末調整の申告は、家族の名前・生年月日・所得などを含みます。見るたび・ダウンロードするたびに、記録が残ります。マイナンバーは扱いません。</p>
      <p className="text-xs text-ink-3 md:hidden">見るたび・ダウンロードするたびに記録が残ります。マイナンバーは扱いません。</p>

      {!loaded && <PanelSkeleton cols={3} />}
      {loaded && loadError && (
        <div className="border-y border-line px-4 py-10 text-center" role="alert">
          <p className="text-sm text-alert">年末調整の申告を読み込めませんでした。時間をおいてもう一度お試しください。</p>
          <button type="button" onClick={() => { setLoaded(false); void load(year); }} className="btn btn-secondary btn-sm mt-3 max-md:h-10">再読み込み</button>
        </div>
      )}
      {loaded && !loadError && (
        <div className="tab-fade space-y-3">
          <div data-testid="year-end-counts"><Stats>
            {(['none', 'draft', 'submitted', 'confirmed'] as const).map(s => (
              <Stat key={s} label={label(s)} value={`${count(s)}人`} />
            ))}
          </Stats></div>
          {items.length === 0 && <p className="text-sm text-ink-3">年末調整の対象（正社員・パート・従業員・役員）の人がいません</p>}
          <div className="rows">
          {items.map(it => (
            <div key={it.user.id}>
              <button className="flex w-full items-center gap-3 px-4 py-3 text-left sm:px-2 transition-colors hover:bg-side disabled:hover:bg-transparent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark" aria-expanded={open === it.user.id} disabled={!it.data} onClick={() => setOpen(open === it.user.id ? null : it.user.id)}>
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold text-ink">{it.user.name}</div><div className="text-xs text-ink-3">{TYPE_LABEL[it.user.worker_type as WorkerType] ?? it.user.worker_type}{it.submitted_at ? `　提出 ${day(it.submitted_at)}` : ''}{it.confirmed_at ? `　確認 ${day(it.confirmed_at)}` : ''}</div></div>
                <StatusMark chip progress={PROGRESS[it.status]} label={label(it.status)} />
                {it.data && (
                  <svg aria-hidden className={`h-4 w-4 shrink-0 text-ink-3 transition-transform ${open === it.user.id ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                )}
              </button>
              {open === it.user.id && it.data && year && (
                <div className="space-y-3 px-4 pb-4 sm:px-2">
                  <Detail d={it.data} year={year} />
                  {it.status === 'submitted' && <div className="flex justify-end"><button className={btnPrimary} onClick={() => confirm(it)}>確認済みにする</button></div>}
                </div>
              )}
            </div>
          ))}
          </div>
        </div>
      )}
    </div>
  );
}
