'use client';
import FoldCard from '@/components/mobile/FoldCard';
import { AGENT_SIGN_LABEL, type AgentSign } from '@/lib/agent-signals';
import { useCallback, useEffect, useState } from 'react';
import AttackAnalyticsPanel from '@/components/security/AttackAnalyticsPanel';
import BlocksPanel from '@/components/security/BlocksPanel';
import IncidentPanel from '@/components/security/IncidentPanel';
import LoginHistoryPanel from '@/components/security/LoginHistoryPanel';
import PeoplePanel from '@/components/security/PeoplePanel';
import PolicyPanel from '@/components/security/PolicyPanel';
import PageHeader from '@/components/ui/PageHeader';
import SessionsPanel from '@/components/security/SessionsPanel';
import { EVENT_LABEL, SEVERITY_LABEL, SEVERITY_STYLE, type Overview, type People } from '@/components/security/types';

const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'bad' }) {
  return <div><div className="text-xs text-ink-3">{label}</div><div className={`text-xl font-bold tabular-nums ${tone === 'bad' && value > 0 ? 'text-alert' : 'text-ink'}`}>{value}</div></div>;
}

function TopList({ title, rows }: { title: string; rows: Overview['top_ips'] }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-sm font-semibold text-ink">{title}</h3>
      {rows.length === 0 ? <p className="text-[0.8125rem] text-ink-3">なし</p> : <ul className="divide-y divide-line border-y border-line">{rows.map(r => <li key={r.key} className="flex justify-between gap-2 py-1.5 text-[0.8125rem]"><span className="truncate font-mono text-ink-2">{r.key}</span><span className="tabular-nums text-ink-3">{r.count}回</span></li>)}</ul>}
    </div>
  );
}

// 概要: the last 24 hours at a glance
function OverviewTab() {
  const [data, setData] = useState<Overview | null>(null);
  const load = useCallback(async (blocksPage = 1) => {
    const r = await fetch(`/api/admin/security/overview?lite=1&page=${blocksPage}`, { cache: 'no-store' });
    if (r.ok) setData(await r.json()); // the answer says which page it is, after the last row of a page was removed
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data) return <p role="status" className="text-sm text-ink-3">読み込み中…</p>;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-line pb-5 sm:flex sm:flex-wrap sm:gap-x-10">
        <Stat label="ログイン失敗（24時間）" value={data.summary.failed_24h} tone="bad" /><Stat label="ログイン成功（24時間）" value={data.summary.succeeded_24h} />
        <Stat label="ログイン中のセッション" value={data.summary.active_sessions} /><Stat label="ブロック中のアドレス" value={data.summary.blocked} tone="bad" /><Stat label="ロック中のアカウント" value={data.summary.locked} tone="bad" />
      </div>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2"><TopList title="失敗が多いアドレス（24時間）" rows={data.top_ips} /><TopList title="狙われているアカウント（24時間）" rows={data.top_accounts} /></div>
      <BlocksPanel blocks={data.blocks} page={data.blocks_page} pages={data.blocks_pages} total={data.blocks_total} onPage={p => void load(p)} onChanged={p => void load(p)} />
      <FoldCard title="検知したできごと" label="セキュリティイベント" badge={`${data.events.length}件`}>
        {data.events.length === 0 ? <p className="text-sm text-ink-3">まだありません</p> : (
          <ul className="divide-y divide-line">
            {data.events.map(e => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-sm">
                <span className={`badge ${SEVERITY_STYLE[e.severity]}`}>{SEVERITY_LABEL[e.severity]}</span>
                <span className="text-ink">{EVENT_LABEL[e.type] ?? e.type}{e.type === 'agent_blocked' && `（${AGENT_SIGN_LABEL[e.detail?.sign as AgentSign] ?? '不明'}）`}</span>
                {e.ip && <span className="font-mono text-xs text-ink-3">{e.ip}</span>}
                {e.email && <span className="text-xs text-ink-3">{e.email}</span>}
                <span className="ml-auto tabular-nums text-xs text-ink-3">{when(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </FoldCard>
    </div>
  );
}

// アカウントと端末: locked accounts, how everybody logs in, who is logged in right now
function AccountsTab() {
  const [data, setData] = useState<People | null>(null);
  const load = useCallback(async () => { const r = await fetch('/api/admin/security/people', { cache: 'no-store' }); if (r.ok) setData(await r.json()); }, []);
  useEffect(() => { void load(); }, [load]);

  async function unlock(id: string) { await fetch(`/api/admin/security/users/${id}/lock`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: false }) }); void load(); }

  return (
    <div className="space-y-5">
      {!data ? <p role="status" className="text-sm text-ink-3">読み込み中…</p> : (
        <>
          {data.locked.length > 0 && (
            <FoldCard title="ロック中のアカウント" label="ロック中のアカウント" defaultOpen badge={`${data.locked.length}件`}>
              <ul className="divide-y divide-line">{data.locked.map(u => <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"><span className="min-w-0 flex-1 break-words">{u.name}<span className="ml-2 text-xs text-ink-3">{u.email}</span></span><button onClick={() => unlock(u.id)} className="btn btn-secondary btn-sm max-md:min-h-10" aria-label={`${u.name}のロックを解除`}>解除</button></li>)}</ul>
            </FoldCard>
          )}
          <PeoplePanel people={data.people} onChanged={load} />
        </>
      )}
      <SessionsPanel />
    </div>
  );
}

const TABS = [
  { k: 'overview', l: '概要' },
  { k: 'attacks', l: '攻撃分析' },
  { k: 'accounts', l: 'アカウントと端末' },
  { k: 'history', l: 'ログイン履歴' },
  { k: 'access', l: 'アクセスの条件' },
  { k: 'incident', l: 'インシデント' },
] as const;
type Tab = typeof TABS[number]['k'];

export default function SecurityAdminPage() {
  const [tab, setTab] = useState<Tab>('overview');
  // a link such as /admin/security#access opens that tab (also when only the hash changes on this page)
  useEffect(() => {
    const sync = () => { const h = window.location.hash.slice(1) as Tab; if (TABS.some(t => t.k === h)) setTab(h); };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const choose = (k: Tab) => { setTab(k); window.history.replaceState(null, '', `#${k}`); };

  return (
    <div className="space-y-5">
      <PageHeader title="セキュリティ" hint="ログインの状況、攻撃の分析、アクセスの条件、インシデントの報告（システム管理者だけが見られます）" />
      <div role="tablist" aria-label="セキュリティの項目" className="flex flex-wrap gap-x-5 border-b border-line">
        {TABS.map(t => (
          <button key={t.k} id={`tab-${t.k}`} role="tab" aria-selected={tab === t.k} aria-controls={`panel-${t.k}`} onClick={() => choose(t.k)}
            className={`-mb-px min-h-10 shrink-0 whitespace-nowrap border-b-2 px-0.5 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark ${tab === t.k ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}>{t.l}</button>
        ))}
      </div>
      {/* only the selected tab is on the page, so only its data is asked for */}
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' && <OverviewTab />}
        {tab === 'attacks' && <AttackAnalyticsPanel />}
        {tab === 'accounts' && <AccountsTab />}
        {tab === 'history' && <LoginHistoryPanel />}
        {tab === 'access' && <PolicyPanel />}
        {tab === 'incident' && <IncidentPanel />}
      </div>
    </div>
  );
}
