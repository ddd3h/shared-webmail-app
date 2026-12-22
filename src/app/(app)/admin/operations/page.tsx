'use client';
import { useEffect, useState } from 'react';

type SyncState = {
  mailbox_id: string;
  mailbox_name: string;
  mailbox_email: string;
  status: string;
  last_sync_started_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_test_status: string | null;
  last_tested_at: string | null;
};

type NotifFail = {
  id: string;
  channel: string;
  status: string;
  error_message: string | null;
  created_at: string;
  event: { title: string; priority: string } | null;
};

type AuditLog = {
  id: string;
  actor_user_id: string | null;
  action_type: string;
  target_type: string;
  target_id: string | null;
  metadata_json: string;
  created_at: string;
  actor?: { name: string; email: string } | null;
};

function formatDate(d: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleString('ja-JP', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function syncStatusLabel(status: string) {
  if (status === 'idle' || status === 'success') return '正常';
  if (status === 'running') return '同期中';
  if (status === 'error' || status === 'failed') return 'エラー';
  if (status === 'never') return '未同期';
  return status;
}

function testStatusLabel(status: string) {
  if (status === 'success') return '成功';
  if (status === 'failed' || status === 'error') return '失敗';
  return status;
}

function StatusDot({ status }: { status: string }) {
  const cls =
    status === 'idle' || status === 'success' ? 'bg-emerald-500' :
    status === 'running' ? 'bg-blue-500 animate-pulse' :
    status === 'error' || status === 'failed' ? 'bg-red-500' :
    'bg-gray-400';
  return <span className={`inline-block h-2 w-2 rounded-full ${cls}`} />;
}

export default function OperationsPage() {
  const [syncs, setSyncs] = useState<SyncState[]>([]);
  const [notifFails, setNotifFails] = useState<NotifFail[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [logSearch, setLogSearch] = useState('');
  const [tab, setTab] = useState<'sync' | 'notif' | 'audit'>('sync');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retrying, setRetrying] = useState<Set<string>>(new Set());

  async function load() {
    setLoading(true);
    setLoadError(false);
    try {
      const [cRes, nRes, aRes] = await Promise.all([
        fetch('/api/admin/connection-errors'),
        fetch('/api/admin/notification-errors'),
        fetch('/api/admin/audit-logs')
      ]);
      if (!cRes.ok || !nRes.ok || !aRes.ok) throw new Error('failed');
      const [cData, nData, aData] = await Promise.all([cRes.json(), nRes.json(), aRes.json()]);
      setSyncs(cData.items || []);
      setNotifFails(nData.items || []);
      setLogs(aData.items || []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function searchLogs() {
    try {
      const res = await fetch(`/api/admin/audit-logs?q=${encodeURIComponent(logSearch)}`);
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      setLogs(data.items || []);
    } catch {
      setLoadError(true);
    }
  }

  async function retryNotif(id: string) {
    setRetrying((prev) => new Set(prev).add(id));
    try {
      await fetch(`/api/admin/notification-errors/${id}/retry`, { method: 'POST' });
      await load();
    } finally {
      setRetrying((prev) => { const n = new Set(prev); n.delete(id); return n; });
    }
  }

  const tabs = [
    { id: 'sync', label: '同期・接続状態', count: syncs.filter((s) => s.status === 'error').length },
    { id: 'notif', label: '通知失敗', count: notifFails.length },
    { id: 'audit', label: '監査ログ', count: null }
  ] as const;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-gray-900">運用状況</h1>
          <p className="hidden md:block text-xs text-gray-500 mt-0.5">同期エラー・通知失敗・監査ログを確認します</p>
        </div>
        <button onClick={load} className="btn btn-secondary btn-sm shrink-0 max-md:min-h-10">更新</button>
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200">
        <nav className="flex gap-5 sm:gap-6" aria-label="運用状況の項目">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              aria-pressed={tab === t.id}
              className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-t-md border-b-2 px-0.5 pb-2 pt-0.5 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 ${
                tab === t.id
                  ? 'border-blue-600 text-blue-700'
                  : 'border-transparent text-gray-600 hover:text-gray-900'
              }`}
            >
              {t.label}
              {t.count !== null && t.count > 0 && (
                <span className="badge bg-red-100 text-red-700 text-xs tabular-nums">{t.count}</span>
              )}
            </button>
          ))}
        </nav>
      </div>

      {loading ? (
        <div role="status" className="flex items-center justify-center h-48 text-sm text-gray-500">読み込み中…</div>
      ) : loadError ? (
        <div className="card px-4 py-10 text-center" role="alert">
          <p className="text-sm text-red-700">運用状況を読み込めませんでした。時間をおいてもう一度お試しください。</p>
          <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10">再読み込み</button>
        </div>
      ) : (
        <>
          {/* Sync tab */}
          {tab === 'sync' && (
            <div className="card overflow-hidden">
              {syncs.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-gray-500">データなし</p>
              ) : (
                <>
                  <p className="px-4 py-2 text-xs text-gray-500 sm:hidden">表は横にスワイプできます</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm min-w-[720px]">
                      <thead>
                        <tr className="border-b border-gray-100 bg-gray-50">
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">メールアカウント</th>
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">同期状態</th>
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">最終成功</th>
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">接続テスト</th>
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">エラー</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {syncs.map((s) => (
                          <tr key={s.mailbox_id} className={s.status === 'error' ? 'bg-red-50' : 'hover:bg-gray-50'}>
                            <td className="px-4 py-3">
                              <p className="font-medium text-gray-900">{s.mailbox_name}</p>
                              <p className="text-xs text-gray-500">{s.mailbox_email}</p>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <StatusDot status={s.status} />
                                <span className="text-gray-700">{syncStatusLabel(s.status)}</span>
                              </div>
                              <p className="text-xs text-gray-500 mt-0.5">{formatDate(s.last_sync_started_at)}</p>
                            </td>
                            <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{formatDate(s.last_success_at)}</td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              {s.last_test_status ? (
                                <span className={`badge ${s.last_test_status === 'success' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                                  {testStatusLabel(s.last_test_status)}
                                </span>
                              ) : <span className="text-gray-500">未テスト</span>}
                              <p className="text-xs text-gray-500 mt-0.5">{formatDate(s.last_tested_at)}</p>
                            </td>
                            <td className={`px-4 py-3 text-xs max-w-xs truncate ${s.last_error ? 'text-red-600' : 'text-gray-500'}`} title={s.last_error || ''}>
                              {s.last_error || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Notification fails tab */}
          {tab === 'notif' && (
            <div className="card overflow-hidden">
              {notifFails.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-gray-500">通知失敗なし</p>
              ) : (
                <>
                  <p className="px-4 py-2 text-xs text-gray-500 sm:hidden">表は横にスワイプできます</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm min-w-[640px]">
                      <thead>
                        <tr className="border-b border-gray-100 bg-gray-50">
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">通知タイトル</th>
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">チャンネル</th>
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">エラー</th>
                          <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">日時</th>
                          <th className="px-4 py-3"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {notifFails.map((f) => (
                          <tr key={f.id} className="hover:bg-gray-50">
                            <td className="px-4 py-3 font-medium text-gray-900">{f.event?.title || '—'}</td>
                            <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{f.channel}</td>
                            <td className="px-4 py-3 text-xs text-red-600 max-w-xs truncate" title={f.error_message || ''}>{f.error_message || '—'}</td>
                            <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{formatDate(f.created_at)}</td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <button
                                onClick={() => retryNotif(f.id)}
                                disabled={retrying.has(f.id)}
                                className="btn btn-secondary btn-sm max-md:min-h-10"
                              >
                                {retrying.has(f.id) ? '再試行中…' : '再試行'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Audit log tab */}
          {tab === 'audit' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="search"
                  aria-label="監査ログを検索"
                  placeholder="操作タイプや対象IDで検索…"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && searchLogs()}
                  className="input min-w-0 flex-1 max-md:min-h-10"
                />
                <button onClick={searchLogs} className="btn btn-primary shrink-0">検索</button>
              </div>
              <div className="card overflow-hidden">
                {logs.length === 0 ? (
                  <p className="px-4 py-10 text-center text-sm text-gray-500">ログなし</p>
                ) : (
                  <>
                    <p className="px-4 py-2 text-xs text-gray-500 sm:hidden">表は横にスワイプできます</p>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm min-w-[600px]">
                        <thead>
                          <tr className="border-b border-gray-100 bg-gray-50">
                            <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">操作者</th>
                            <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">操作</th>
                            <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">対象</th>
                            <th className="text-left px-4 py-3 font-medium text-gray-500 whitespace-nowrap">日時</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {logs.map((l) => (
                            <tr key={l.id} className="hover:bg-gray-50">
                              <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{l.actor?.name || l.actor_user_id || '—'}</td>
                              <td className="px-4 py-3">
                                <span className="badge bg-gray-100 text-gray-600 font-mono text-xs">{l.action_type}</span>
                              </td>
                              <td className="px-4 py-3 text-xs text-gray-500">
                                {l.target_type}{l.target_id ? ` / ${l.target_id.slice(0, 8)}…` : ''}
                              </td>
                              <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{formatDate(l.created_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
