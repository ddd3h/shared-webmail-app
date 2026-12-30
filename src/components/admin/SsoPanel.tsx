'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from '@/components/Modal';
import { ConfirmDialog } from '@/components/ui/Dialog';
import Notice from '@/components/ui/Notice';
import PageHeader from '@/components/ui/PageHeader';

type Client = {
  id: string; name: string; redirect_uris: string[]; logout_uri: string | null; access: 'everyone' | 'restricted'; active: boolean;
  secret_set_at: string; unit_ids: string[]; user_ids: string[];
};
type Unit = { id: string; name: string; parent_id: string | null };
type Data = {
  issuer: string; clients: Client[]; units: Unit[]; people: { id: string; name: string }[]; key_created_at: string | null;
  logins: { id: string; at: string; ended: boolean; app: string; person: string }[];
  undelivered: { id: string; at: string; app: string; person: string; attempts: number; error: string | null; given_up: boolean }[];
};
type Form = { name: string; redirect_uris: string; logout_uri: string; access: Client['access']; active: boolean; unit_ids: string[]; user_ids: string[] };
type Ask = { title: string; message: string; label: string; run: () => void };

const EMPTY: Form = { name: '', redirect_uris: '', logout_uri: '', access: 'everyone', active: true, unit_ids: [], user_ids: [] };
const ERRORS: Record<string, string> = {
  invalid_redirect_uris: '戻り先URLを確認してください。https で始まるURLを1行に1つ、10件まで登録できます（http は localhost だけ）。',
  invalid_logout_uri: 'ログアウト通知の送り先URLを確認してください。https で始まるURLだけ使えます（http は localhost だけ）。',
  invalid_body: 'アプリ名（50文字まで）と戻り先URLを入れてください。',
  still_active: '削除する前に、編集画面で利用を停止してください。',
  not_found: 'アプリが見つかりません。画面を読み込み直してください。',
  recent_login_required: 'パスワードを確認できなかったため、変更していません。',
};
const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' });

/** 部署 in the order of the tree, with their depth. */
function inTreeOrder(units: Unit[]): (Unit & { depth: number })[] {
  const out: (Unit & { depth: number })[] = [];
  const known = new Set(units.map(u => u.id));
  const add = (parent: string | null, depth: number) => {
    for (const u of units) if ((u.parent_id && known.has(u.parent_id) ? u.parent_id : null) === parent && !out.some(o => o.id === u.id)) { out.push({ ...u, depth }); add(u.id, depth + 1); }
  };
  add(null, 0);
  return out;
}

function Copyable({ label, value, testId }: { label: string; value: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the text can be selected by hand */ }
  }
  return (
    <div>
      <p className="label">{label}</p>
      <div className="flex items-start gap-2">
        <code data-testid={testId} className="min-w-0 flex-1 break-all rounded-lg border border-line bg-panel px-2.5 py-2 text-xs">{value}</code>
        <button type="button" onClick={copy} aria-label={`${label}をコピー`} className="btn btn-secondary btn-sm shrink-0 max-md:min-h-10">{copied ? 'コピーしました' : 'コピー'}</button>
      </div>
    </div>
  );
}

function Checks({ legend, items, chosen, onToggle }: { legend: string; items: { id: string; name: string; depth?: number }[]; chosen: string[]; onToggle: (id: string) => void }) {
  return (
    <fieldset>
      <legend className="label">{legend}</legend>
      <div className="max-h-44 overflow-y-auto rounded-lg border border-line bg-panel p-2">
        {items.length === 0 && <p className="px-1 py-2 text-xs text-ink-3">登録がありません</p>}
        {items.map(i => (
          <label key={i.id} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm md:min-h-8" style={{ paddingLeft: (i.depth ?? 0) * 18 }}>
            <input type="checkbox" checked={chosen.includes(i.id)} onChange={() => onToggle(i.id)} />{i.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// 管理 › 社内アプリ: the in-house apps people log in to with their account here (SSO, docs/40)
export default function SsoPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [issued, setIssued] = useState<{ name: string; id: string; secret: string } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/sso', { cache: 'no-store' }).catch(() => null);
    if (r?.ok) { setData(await r.json()); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const units = useMemo(() => inTreeOrder(data?.units ?? []), [data]);

  async function send(method: string, path: string, body?: unknown): Promise<{ ok: boolean; d: { id?: string; secret?: string; error?: string } }> {
    try {
      const r = await fetch(`/api/admin/sso/${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      return { ok: r.ok, d: await r.json().catch(() => ({})) };
    } catch { return { ok: false, d: {} }; }
  }
  const errorText = (e?: string) => ERRORS[e ?? ''] ?? '保存できませんでした。時間をおいてもう一度お試しください。';

  function open(c: Client | null) {
    setFormError(''); setMsg(null);
    setForm(c ? { ...c, redirect_uris: c.redirect_uris.join('\n'), logout_uri: c.logout_uri ?? '' } : EMPTY);
    setEditing(c ? c.id : 'new');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setFormError('');
    const body = {
      name: form.name, redirect_uris: form.redirect_uris.split('\n').map(s => s.trim()).filter(Boolean), logout_uri: form.logout_uri,
      access: form.access, active: form.active, unit_ids: form.unit_ids, user_ids: form.user_ids,
    };
    const { ok, d } = editing === 'new' ? await send('POST', 'clients', body) : await send('PUT', `clients/${editing}`, body);
    setBusy(false);
    if (!ok) { setFormError(errorText(d.error)); return; }
    if (d.secret && d.id) setIssued({ name: form.name, id: d.id, secret: d.secret });
    setEditing(null);
    setMsg({ ok: true, text: '保存しました' });
    await load();
  }

  async function newSecret(c: Client) {
    const { ok, d } = await send('POST', `clients/${c.id}/secret`);
    if (ok && d.secret) { setIssued({ name: c.name, id: c.id, secret: d.secret }); setMsg(null); await load(); } else setMsg({ ok: false, text: errorText(d.error) });
  }
  async function remove(c: Client) {
    const { ok, d } = await send('DELETE', `clients/${c.id}`);
    setMsg(ok ? { ok: true, text: '削除しました' } : { ok: false, text: errorText(d.error) });
    if (ok) await load();
  }
  async function rotate() {
    const { ok, d } = await send('POST', 'keys');
    setMsg(ok ? { ok: true, text: '署名鍵を入れ替えました' } : { ok: false, text: errorText(d.error) });
    if (ok) await load();
  }

  const toggle = (key: 'unit_ids' | 'user_ids') => (id: string) => setForm(f => ({ ...f, [key]: f[key].includes(id) ? f[key].filter(x => x !== id) : [...f[key], id] }));
  const nobody = form.access === 'restricted' && form.unit_ids.length === 0 && form.user_ids.length === 0;

  return (
    <div className="space-y-5">
      <PageHeader title="社内アプリ" hint="このアプリのアカウントでログインできる社内アプリを登録します" actions={<button type="button" className="btn btn-primary max-md:min-h-10" onClick={() => open(null)}>アプリを登録</button>} />
      {msg && <Notice type={msg.ok ? 'success' : 'error'}>{msg.text}</Notice>}
      {failed && <Notice type="error" action={<button type="button" className="btn btn-secondary btn-sm" onClick={load}>再読み込み</button>}>読み込めませんでした</Notice>}

      {issued && (
        <section aria-label="発行した秘密鍵" className="space-y-3 rounded-lg bg-wait-soft p-4">
          <p className="text-sm font-medium text-wait">「{issued.name}」の秘密鍵です。閉じると二度と表示できません。社内アプリのサーバーの設定に入れてください。</p>
          <Copyable label="client_id" value={issued.id} testId="sso-client-id" />
          <Copyable label="client_secret" value={issued.secret} testId="sso-client-secret" />
          <button type="button" className="btn btn-secondary btn-sm max-md:min-h-10" onClick={() => setIssued(null)}>閉じる</button>
        </section>
      )}

      {!data ? !failed && <p className="py-6 text-center text-xs text-ink-3">読み込み中…</p> : (
        <>
          <ul className="divide-y divide-line border-y border-line" aria-label="登録した社内アプリ">
            {data.clients.length === 0 && <li className="py-6 text-center text-sm text-ink-3">登録した社内アプリはありません</li>}
            {data.clients.map(c => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-60">
                  <p className="text-sm font-medium text-ink">{c.name}{!c.active && <span className="badge ml-2 bg-soft text-ink-2">停止中</span>}</p>
                  <p className="mt-0.5 break-all text-xs text-ink-3">client_id: <span className="font-mono">{c.id}</span></p>
                  <p className="mt-0.5 text-xs text-ink-3">
                    利用できる人: {c.access === 'everyone' ? '全員' : `部署 ${c.unit_ids.length}件・個人 ${c.user_ids.length}人`} ・ ログアウト通知: {c.logout_uri ? 'あり' : 'なし'} ・ 秘密鍵の発行: {day(c.secret_set_at)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-secondary btn-sm max-md:min-h-10" aria-label={`${c.name}を編集`} onClick={() => open(c)}>編集</button>
                  <button type="button" className="btn btn-secondary btn-sm max-md:min-h-10" aria-label={`${c.name}の秘密鍵を再発行`} onClick={() => setAsk({ title: '秘密鍵の再発行', message: `「${c.name}」の今の秘密鍵は、すぐに使えなくなります。社内アプリに新しい秘密鍵を設定するまで、新しいログインはできません。`, label: '再発行する', run: () => void newSecret(c) })}>秘密鍵を再発行</button>
                  {!c.active && <button type="button" className="btn btn-secondary btn-sm text-alert max-md:min-h-10" aria-label={`${c.name}を削除`} onClick={() => setAsk({ title: 'アプリの削除', message: `「${c.name}」の登録を削除します。元に戻せません。`, label: '削除する', run: () => void remove(c) })}>削除</button>}
                </div>
              </li>
            ))}
          </ul>

          {data.undelivered.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-base font-bold text-ink">届いていないログアウト通知</h2>
              <p className="text-xs text-ink-3">この人は、アプリ側でまだログインしたままの可能性があります。24時間まで自動で送り直します。</p>
              <ul className="divide-y divide-line border-y border-line text-sm">
                {data.undelivered.map(n => (
                  <li key={n.id} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2.5">
                    <span className="font-medium text-ink">{n.app}</span><span className="text-ink-2">{n.person}</span>
                    <span className={n.given_up ? 'text-alert' : 'text-wait'}>{n.given_up ? '送信をあきらめました' : `再送中（${n.attempts}回失敗）`}</span>
                    <span className="break-all text-xs text-ink-3">{when(n.at)} {n.error}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-2">
            <h2 className="text-base font-bold text-ink">最近のログイン</h2>
            {data.logins.length === 0 ? <p className="text-sm text-ink-3">まだありません</p> : (
              <ul className="divide-y divide-line border-y border-line text-sm">
                {data.logins.map(l => (
                  <li key={l.id} className="flex flex-wrap gap-x-3 py-2">
                    <span className="w-24 shrink-0 text-xs leading-5 text-ink-3">{when(l.at)}</span><span className="font-medium text-ink">{l.app}</span><span className="text-ink-2">{l.person}</span>
                    {l.ended && <span className="text-xs leading-5 text-ink-3">終了させました</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3 border-t border-line pt-5">
            <h2 className="text-base font-bold text-ink">接続の設定</h2>
            <Copyable label="issuer（社内アプリに設定するURL）" value={data.issuer} />
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-secondary btn-sm max-md:min-h-10" onClick={() => setAsk({ title: '署名鍵の入れ替え', message: '新しい署名鍵に切り替えます。社内アプリは新しい鍵を自動で取得します。前の鍵は、確認用に1日だけ公開を続けます。', label: '入れ替える', run: () => void rotate() })}>署名鍵を入れ替える</button>
              <span className="text-xs text-ink-3">{data.key_created_at ? `今の鍵: ${day(data.key_created_at)} に作成` : '最初のログインのときに作ります'}</span>
            </div>
          </section>
        </>
      )}

      {editing && (
        <Modal title={editing === 'new' ? 'アプリを登録' : 'アプリを編集'} size="lg" onClose={() => { if (!busy) setEditing(null); }}>
          <form onSubmit={save} className="space-y-4">
            <div><label className="label" htmlFor="sso-name">アプリ名</label><input id="sso-name" className="input" maxLength={50} required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
            <div>
              <label className="label" htmlFor="sso-redirect">戻り先URL（redirect_uri）</label>
              <textarea id="sso-redirect" className="input font-mono text-sm" rows={3} required placeholder="https://app.example.co.jp/auth/callback" value={form.redirect_uris} onChange={e => setForm({ ...form, redirect_uris: e.target.value })} />
              <p className="mt-1 text-xs text-ink-3">1行に1つ。社内アプリが送るURLと、1文字も違わないように入れてください。</p>
            </div>
            <div>
              <label className="label" htmlFor="sso-logout">ログアウト通知の送り先URL（任意）</label>
              <input id="sso-logout" className="input font-mono text-sm" placeholder="https://app.example.co.jp/auth/backchannel-logout" value={form.logout_uri} onChange={e => setForm({ ...form, logout_uri: e.target.value })} />
              <p className="mt-1 text-xs text-ink-3">空のままだと、アカウントをロックしても、社内アプリのログインはアプリ側の期限まで残ります。</p>
            </div>
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <legend className="label">利用できる人</legend>
              <label className="flex min-h-10 cursor-pointer items-center gap-2"><input type="radio" name="sso-access" checked={form.access === 'everyone'} onChange={() => setForm({ ...form, access: 'everyone' })} />全員</label>
              <label className="flex min-h-10 cursor-pointer items-center gap-2"><input type="radio" name="sso-access" checked={form.access === 'restricted'} onChange={() => setForm({ ...form, access: 'restricted' })} />部署・人を指定</label>
            </fieldset>
            {form.access === 'restricted' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Checks legend="部署（配下の部署も含む）" items={units} chosen={form.unit_ids} onToggle={toggle('unit_ids')} />
                <Checks legend="人" items={data?.people ?? []} chosen={form.user_ids} onToggle={toggle('user_ids')} />
              </div>
            )}
            {nobody && <p className="text-xs text-wait">部署も人も選んでいないため、このままだと誰も利用できません。</p>}
            {editing !== 'new' && (
              <div>
                <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={!form.active} onChange={e => setForm({ ...form, active: !e.target.checked })} />利用を停止する</label>
                <p className="text-xs text-ink-3">停止や利用できる人の変更で使えなくなった人には、すぐにログアウトを通知します。</p>
              </div>
            )}
            {formError && <p role="alert" className="text-sm text-alert">{formError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-secondary max-md:min-h-10" disabled={busy} onClick={() => setEditing(null)}>キャンセル</button>
              <button type="submit" className="btn btn-primary max-md:min-h-10" disabled={busy}>{busy ? '保存中…' : '保存'}</button>
            </div>
          </form>
        </Modal>
      )}
      {ask && <ConfirmDialog title={ask.title} message={ask.message} confirmLabel={ask.label} tone="danger" onConfirm={ask.run} onClose={() => setAsk(null)} />}
    </div>
  );
}
