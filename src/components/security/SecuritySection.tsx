'use client';
import { useCallback, useEffect, useState } from 'react';
import { reasonLabel } from './types';
import FoldCard from '@/components/mobile/FoldCard';

type Sess = { id: string; ip: string; device: string; place: string | null; network_type: string; last_activity_at: string; created_at: string; current: boolean };
type Login = { id: string; success: boolean; reason: string | null; ip: string; device: string; place: string | null; at: string };

const NETWORK: Record<string, string> = { residential: '', public: '公共のネットワーク', semi_public: '学校・病院などのネットワーク', hosting: 'クラウド・VPN経由' };
const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// プロフィール: いまログインしている端末と、最近のログイン履歴。心当たりのない端末は、ここから終了できる。
export default function SecuritySection() {
  const [sessions, setSessions] = useState<Sess[] | null>(null);
  const [history, setHistory] = useState<Login[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, h] = await Promise.all([fetch('/api/security/sessions'), fetch('/api/security/login-history')]);
    if (s.ok) setSessions((await s.json()).items);
    if (h.ok) setHistory((await h.json()).items);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function end(id: string) {
    const res = await fetch(`/api/security/sessions/${id}`, { method: 'DELETE' });
    setMsg(res.ok ? '端末のログインを終了しました' : '終了できませんでした');
    load();
  }
  async function endOthers() {
    if (!confirm('今使っている端末以外のログインをすべて終了します。よろしいですか？')) return;
    const res = await fetch('/api/security/sessions', { method: 'DELETE' });
    setMsg(res.ok ? `${(await res.json()).ended}件の端末のログインを終了しました` : '終了できませんでした');
    load();
  }

  const others = (sessions ?? []).filter(s => !s.current).length;
  return (
    <FoldCard title="ログイン中の端末" label="セキュリティ" className="card rounded-2xl p-5" bodyClass="space-y-5">
      <div>
        <p className="text-xs text-ink-3 mt-0.5">いま、あなたのアカウントにログインしている端末です。心当たりのない端末があれば終了し、パスワードを変更してください。</p>
      </div>
      {msg && <p className="rounded-lg bg-ok-soft border border-ok-line px-3 py-2 text-sm text-ok" role="status">{msg}</p>}
      {sessions === null ? <p className="text-sm text-ink-3">読み込み中…</p> : (
        <ul className="space-y-2">
          {sessions.map(s => (
            <li key={s.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2.5 ${s.current ? 'border-mark-line bg-mark-soft' : 'border-line'}`}>
              <div className="min-w-48 flex-1">
                <div className="text-sm font-medium text-ink">{s.device}{s.current && <span className="ml-2 rounded-sm bg-mark-soft px-1.5 py-0.5 text-[10px] font-semibold text-mark">この端末</span>}</div>
                <div className="text-xs text-ink-3">{s.place ?? '場所不明'} ・ {s.ip}{NETWORK[s.network_type] ? ` ・ ${NETWORK[s.network_type]}` : ''}</div>
                <div className="text-xs text-ink-3">最後の操作 {when(s.last_activity_at)} ・ ログイン {when(s.created_at)}</div>
              </div>
              {!s.current && <button onClick={() => end(s.id)} className="btn btn-secondary btn-sm max-md:min-h-10">終了</button>}
            </li>
          ))}
        </ul>
      )}
      {others > 0 && <button onClick={endOthers} className="btn btn-secondary btn-sm max-md:min-h-10">他の{others}台をすべてログアウト</button>}

      <div className="border-t border-line pt-4">
        <h2 className="font-semibold text-ink">最近のログイン履歴</h2>
        <p className="text-xs text-ink-3 mt-0.5 mb-2">あなたのアカウントへのログイン（失敗した試行を含む）です。</p>
        {history === null ? <p className="text-sm text-ink-3">読み込み中…</p> : history.length === 0 ? <p className="text-sm text-ink-3">履歴はありません</p> : (
          <ul className="divide-y divide-line text-sm">
            {history.map(l => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                <span className={`rounded-sm px-1.5 py-0.5 text-[11px] font-medium ${l.success ? 'bg-ok-soft text-ok' : 'bg-alert-soft text-alert'}`}>{l.success ? '成功' : '失敗'}</span>
                <span className="text-ink-2">{when(l.at)}</span>
                <span className="text-ink-3">{l.device}</span>
                <span className="text-ink-3">{l.place ?? '場所不明'} ・ {l.ip}</span>
                {!l.success && l.reason && <span className="text-xs text-alert">{reasonLabel(l.reason)}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </FoldCard>
  );
}
