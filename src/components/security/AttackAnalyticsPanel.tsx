'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import FoldCard from '@/components/mobile/FoldCard';
import Segmented from '@/components/ui/Segmented';
import { SEVERITY_LABEL, SEVERITY_STYLE } from './types';
import {
  ATTACK_CATEGORY_LABEL,
  type AnalyticsDays,
  type AttackAnalytics,
  type AttackCategory,
} from '@/lib/attack-analytics';

const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayLabel = (key: string) => key.slice(5).replace('-', '/');

const CATEGORIES: AttackCategory[] = ['bot', 'scan', 'login', 'web', 'session', 'other'];
// One colour per kind of attack, in this order (checked for colour-blind readers); the legend, the table and the text say the same without colour.
const CATEGORY_COLOR: Record<AttackCategory, string> = {
  bot: '#257de0', scan: '#f47230', login: '#00b894', web: '#f2a600', session: '#ee7fac', other: '#008a17',
};

function Delta({ current, previous }: { current: number; previous: number }) {
  if (previous === 0 && current === 0) return <span className="text-[11px] text-ink-3">前期間 0</span>;
  if (previous === 0) return <span className="text-[11px] font-medium text-alert">前期間 0 → +{current}</span>;
  const pct = Math.round(((current - previous) / previous) * 100);
  const tone = pct > 0 ? 'text-alert' : pct < 0 ? 'text-ok' : 'text-ink-3';
  return <span className={`text-[11px] ${tone}`}>{pct > 0 ? '+' : ''}{pct}%（前期間 {previous}）</span>;
}

function Stat({ testId, label, value, tone, sub, delta }: {
  testId: string; label: string; value: number; tone?: 'bad'; sub?: string; delta?: { current: number; previous: number };
}) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-ink-3">{label}</div>
      <div data-testid={testId} className={`text-xl font-bold tabular-nums ${tone === 'bad' && value > 0 ? 'text-alert' : 'text-ink'}`}>{value}</div>
      {delta && <Delta current={delta.current} previous={delta.previous} />}
      {sub && <div className="text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}

function TrendChart({ daily }: { daily: AttackAnalytics['daily'] }) {
  const totals = daily.map(d => CATEGORIES.reduce((sum, c) => sum + d[c], 0));
  const max = Math.max(1, ...totals);
  const maxTotal = Math.max(0, ...totals);
  return (
    <FoldCard title="日別の攻撃検知" label="日別の攻撃検知" defaultOpen bodyClass="space-y-3">
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2">
        {CATEGORIES.map(c => (
          <span key={c} className="inline-flex items-center gap-1"><span aria-hidden className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: CATEGORY_COLOR[c] }} />{ATTACK_CATEGORY_LABEL[c]}</span>
        ))}
      </div>
      {maxTotal === 0 ? <p className="py-10 text-center text-sm text-ink-3">この期間の攻撃検知はありません</p> : (
        <>
          <div className="relative flex h-40 items-end gap-[2px] border-b border-edge" aria-label="日別の攻撃検知の積み上げグラフ" role="img">
            {daily.map((d, i) => {
              const total = totals[i];
              const title = `${dayLabel(d.date)}: ${CATEGORIES.filter(c => d[c] > 0).map(c => `${ATTACK_CATEGORY_LABEL[c]} ${d[c]}`).join('、') || '0件'}`;
              return (
                <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={title}>
                  {total > 0 && (
                    <div className="mx-auto flex w-full max-w-6 flex-col-reverse gap-px overflow-hidden rounded-t">
                      {CATEGORIES.map(c => d[c] > 0 ? (
                        <div key={c} style={{ height: `${Math.max(2, (d[c] / max) * 150)}px`, backgroundColor: CATEGORY_COLOR[c] }} />
                      ) : null)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex gap-[2px] overflow-hidden" aria-hidden="true">
            {daily.map((d, i) => {
              const step = daily.length <= 7 ? 1 : 10;
              const show = i % step === 0 || i === daily.length - 1;
              return <span key={d.date} className={`min-w-0 flex-1 text-center text-[9px] tabular-nums text-ink-3 ${show ? '' : 'invisible'}`}>{show ? dayLabel(d.date) : '·'}</span>;
            })}
          </div>
          <details className="text-xs text-ink-3">
            <summary className="cursor-pointer">日別の数値を表で見る</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[420px] text-xs">
                <thead className="text-ink-3">
                  <tr><th className="py-1 text-left">日付</th>{CATEGORIES.map(c => <th key={c} className="py-1 text-right">{ATTACK_CATEGORY_LABEL[c]}</th>)}<th className="py-1 text-right">合計</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {daily.map((d, i) => (
                    <tr key={d.date}>
                      <td className="py-1 text-ink-2">{d.date}</td>
                      {CATEGORIES.map(c => <td key={c} className="py-1 text-right tabular-nums">{d[c]}</td>)}
                      <td className="py-1 text-right font-medium tabular-nums">{totals[i]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </FoldCard>
  );
}

function RankBars({ title, rows, unit = '件', mono = false }: {
  title: string;
  rows: { key: string; label: string; count: number }[];
  unit?: string;
  mono?: boolean;
}) {
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <section className="min-w-0" aria-label={title}>
      <h2 className="mb-2 text-sm font-semibold text-ink">{title}</h2>
      {rows.length === 0 ? <p className="text-xs text-ink-3">なし</p> : (
        <ul className="space-y-1.5">
          {rows.map(r => (
            <li key={r.key} className="text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className={`min-w-0 truncate text-ink-2 ${mono ? 'font-mono text-xs' : ''}`} title={r.label}>{r.label}</span>
                <span className="shrink-0 tabular-nums text-xs text-ink-3">{r.count}{unit}</span>
              </div>
              <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-soft">
                <div className="h-full rounded-full bg-ink-3" style={{ width: `${(r.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// 攻撃分析: what attacked us in the selected period, from security_events and failed login_logs.
export default function AttackAnalyticsPanel() {
  const [days, setDays] = useState<AnalyticsDays>(7);
  const [data, setData] = useState<AttackAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [blocking, setBlocking] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (d: AnalyticsDays) => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const r = await fetch(`/api/admin/security/analytics?days=${d}`, { cache: 'no-store' });
      const body = await r.json().catch(() => null);
      if (my !== seq.current) return;
      if (!r.ok || !body) throw new Error('load_failed');
      setData(body as AttackAnalytics);
      setError('');
    } catch {
      if (my === seq.current) setError('攻撃情報を読み込めませんでした');
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(days); }, [days, load]);

  const chooseDays = (d: AnalyticsDays) => {
    if (d === days) return;
    setData(null);
    setActionMsg(null);
    setDays(d);
  };

  async function block(ip: string) {
    if (blocking) return;
    setBlocking(ip);
    setActionMsg(null);
    try {
      const r = await fetch('/api/admin/security/blocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip, reason: '攻撃分析から手動ブロック', minutes: null }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        setActionMsg({ ok: false, text: body.message ?? 'ブロックできませんでした' });
        return;
      }
      setActionMsg({ ok: true, text: `${ip} をブロックしました` });
      await load(days);
    } catch {
      setActionMsg({ ok: false, text: 'ブロックできませんでした' });
    } finally {
      setBlocking(null);
    }
  }

  if (!data) {
    return (
      <div className="space-y-3">
        <PeriodBar days={days} onChoose={chooseDays} loading={loading} onReload={() => void load(days)} />
        {error ? <p className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert" role="alert">{error}</p> : <p className="text-sm text-ink-3">読み込み中…</p>}
      </div>
    );
  }

  const s = data.summary;
  return (
    <div className="space-y-5">
      <PeriodBar days={days} onChoose={chooseDays} loading={loading} onReload={() => void load(days)} />
      {error && <p className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert" role="alert">{error}</p>}
      <p className="text-xs text-ink-3">
        攻撃検知はボット拒否・スキャン・ログインへの攻撃などです。IPブロックは検知の結果なので検知数には含めず、別に数えています。セッション異常は回線の切り替えでも起きることがあります。
      </p>

      <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-line pb-5 sm:grid-cols-3 lg:grid-cols-6">
        <Stat testId="stat-detections" label="攻撃検知" value={s.detections} tone="bad" delta={{ current: s.detections, previous: s.prev_detections }} />
        <Stat testId="stat-bots" label="ボット拒否" value={s.bot_blocked} />
        <Stat testId="stat-scans" label="スキャン検知" value={s.scan_detected} />
        <Stat testId="stat-failed-logins" label="ログイン失敗" value={s.failed_logins} tone="bad" delta={{ current: s.failed_logins, previous: s.prev_failed_logins }} />
        <Stat testId="stat-attacker-ips" label="攻撃元IP" value={s.attacker_ips} />
        <Stat testId="stat-blocked-now" label="ブロック中" value={s.blocked_now} tone="bad" sub={`期間内 ${s.block_events}件 / 自動 ${data.blocks.auto}・手動 ${data.blocks.manual}・永久 ${data.blocks.permanent}`} />
      </div>

      <TrendChart daily={data.daily} />

      <FoldCard title="攻撃元のアドレス" label="攻撃元のアドレス" defaultOpen badge={`${data.top_ips.length}件`} bodyClass="space-y-2">
        {actionMsg && <p className={`rounded-lg px-3 py-2 text-sm ${actionMsg.ok ? 'bg-ok-soft text-ok' : 'bg-alert-soft text-alert'}`} role="status">{actionMsg.text}</p>}
        {data.top_ips.length === 0 ? <p className="text-sm text-ink-3">この期間の攻撃元はありません</p> : (
          <ul className="divide-y divide-line">
            {data.top_ips.map(row => (
              <li key={row.ip} data-testid="top-ip-row" className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm">
                <span className="font-mono text-ink">{row.ip}</span>
                <span className="text-xs text-ink-2">
                  検知 {row.detections}{row.failed_logins > 0 ? ` / ログイン失敗 ${row.failed_logins}` : ''}
                </span>
                {row.categories.map(c => <span key={c} className="badge gap-1.5 bg-soft text-ink-2"><span aria-hidden className="h-2 w-2 rounded-xs" style={{ backgroundColor: CATEGORY_COLOR[c] }} />{ATTACK_CATEGORY_LABEL[c]}</span>)}
                <span className="text-xs text-ink-3">{when(row.last_at)}</span>
                <span className="ml-auto">
                  {row.blocked ? <span className="rounded-sm bg-alert-soft px-1.5 py-0.5 text-[11px] text-alert">ブロック中</span> : (
                    <button onClick={() => void block(row.ip)} disabled={blocking !== null} className="btn btn-secondary btn-sm max-md:min-h-10" aria-label={`${row.ip}をブロック`}>
                      {blocking === row.ip ? '処理中…' : 'ブロック'}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </FoldCard>

      <div className="grid gap-x-8 gap-y-6 border-t border-line pt-6 sm:grid-cols-2 lg:grid-cols-3">
        <RankBars title="攻撃の種類" rows={data.by_type.map(r => ({ key: r.type, label: r.label, count: r.count }))} />
        <RankBars title="ボットの種類" rows={data.bot_kinds.map(r => ({ key: r.kind, label: r.label, count: r.count }))} />
        <RankBars title="狙われているパス" rows={data.top_paths.map(r => ({ key: r.path, label: r.path, count: r.count }))} mono />
        <RankBars title="狙われているアカウント（ログイン失敗）" rows={data.login.top_accounts.map(r => ({ key: r.email, label: r.email, count: r.count }))} unit="回" mono />
        <RankBars title="ログイン失敗の理由" rows={data.login.reasons.map(r => ({ key: r.reason, label: r.label, count: r.count }))} unit="回" />
        <RankBars title="ログイン失敗の国" rows={data.login.countries.map(r => ({ key: r.country, label: r.country, count: r.count }))} unit="回" />
      </div>

      <FoldCard title="最近の攻撃" label="最近の攻撃" defaultOpen badge={`${data.recent.length}件`}>
        {data.recent.length === 0 ? <p className="text-sm text-ink-3">この期間の攻撃はありません</p> : (
          <ul className="divide-y divide-line">
            {data.recent.map(e => (
              <li key={e.id} className="flex flex-wrap items-start gap-x-2 gap-y-0.5 py-2 text-sm">
                <span className={`badge ${SEVERITY_STYLE[e.severity]}`}>{SEVERITY_LABEL[e.severity]}</span>
                <span className="text-ink">{e.label}</span>
                {e.ip && <span className="font-mono text-xs text-ink-3">{e.ip}</span>}
                {e.email && <span className="text-xs text-ink-3">{e.email}</span>}
                {e.detail && <span className="min-w-0 basis-full break-all text-xs text-ink-3 sm:basis-auto">{e.detail}</span>}
                <span className="ml-auto shrink-0 text-xs text-ink-3">{when(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </FoldCard>
    </div>
  );
}

function PeriodBar({ days, onChoose, loading, onReload }: {
  days: AnalyticsDays; onChoose: (d: AnalyticsDays) => void; loading: boolean; onReload: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented label="集計期間" value={String(days)} onChange={d => onChoose(d === '7' ? 7 : 30)} options={[{ k: '7', l: '7日' }, { k: '30', l: '30日' }]} />
      <button type="button" onClick={onReload} disabled={loading} className="btn btn-secondary btn-sm max-md:min-h-10">{loading ? '読み込み中…' : '更新'}</button>
    </div>
  );
}
