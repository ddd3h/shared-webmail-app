import Link from 'next/link';
import type { Metadata } from 'next';
import { API_TOKEN_SCOPE_LIST } from '@/lib/api-token-scopes';
import { API_DOC_ENDPOINTS, API_DOC_ERRORS } from '@/lib/api-docs';
import ApiDocsActions from '@/components/profile/ApiDocsActions';

export const metadata: Metadata = { title: 'APIドキュメント' };

const METHOD_COLOR: Record<string, string> = {
  GET: 'bg-blue-50 text-blue-700', POST: 'bg-green-50 text-green-700', PATCH: 'bg-amber-50 text-amber-700', DELETE: 'bg-red-50 text-red-700',
};

const Code = ({ children }: { children: string }) => (
  <pre className="overflow-x-auto rounded-lg bg-gray-900 p-3 text-xs leading-relaxed text-gray-100 whitespace-pre-wrap break-all">{children}</pre>
);

// Only reachable when signed in: it lives under (app), and src/proxy.ts sends everyone else to /login.
export default function ApiDocsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/profile?tab=tokens" className="inline-flex min-h-10 items-center text-sm text-blue-600 hover:underline md:min-h-0">← プロフィールに戻る</Link>
        <h1 className="mt-2 text-xl font-bold text-gray-900">APIドキュメント</h1>
        <p className="mt-1 text-sm text-gray-600">
          AIエージェントやスクリプトから、自分の代わりに許可したアクセス（スコープ）の操作だけを行うためのAPIです。プロフィールの「APIトークン」で発行した鍵を使います。
        </p>
      </div>

      <ApiDocsActions />

      <section className="card rounded-2xl space-y-3 p-5">
        <h2 className="font-semibold text-gray-900">はじめかた</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
          <li>プロフィールの「APIトークン」タブで、<strong>許可するアクセス</strong>（経費申請・出張申請）を1つ以上選び、名前を付けて発行します（直近の確認から時間が経っていればパスワードの入れ直しを求めます）。</li>
          <li>表示されたトークン（<code className="text-xs">swa_…</code>）は、その場で1回しか見られません。安全な場所に保存してください。許可するアクセスは、発行後にプロフィールの一覧の「アクセスを変更」から変更できます（有効なトークンのみ・有効期限は延びません）。</li>
          <li><code className="text-xs">Authorization: Bearer</code> に付けて、<code className="text-xs">/api/token/&lt;アクセス&gt;/…</code> を呼びます。</li>
        </ol>
        <Code>{'curl -H "Authorization: Bearer $TOKEN" https://<このサイトのアドレス>/api/token/expenses'}</Code>
        <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
          <li>トークンで呼べるのは、許可したアクセスの <code className="text-xs">/api/token/&lt;アクセス&gt;/</code> だけです。許可していないアクセスは 403 になります。画面用のAPIは呼べません。</li>
          <li>1本のトークンに複数のアクセス（例: 経費申請と出張申請）を許可できます。用途を分けたいときは、トークンを分けて発行してください。</li>
          <li>Cookie は使いません。付けても無視されます。</li>
          <li>最後に使ってから7日たつと、失効します（一度も使わなければ、発行から7日）。失効したトークンは生き返りません。作り直してください。</li>
          <li>パスワードの変更・リセット、管理者によるロック・全リセット・2段階認証のリセット、「他の端末をログアウト」をすると、自分のトークンはすべて取り消されます。</li>
          <li>1人が持てるのは5本までです。接続元（IPアドレス・CIDR）を決めておくと、そこからしか使えなくなります（空ならどこからでも）。</li>
          <li>1分に呼べるのは、トークンごとに60回までです。</li>
        </ul>
      </section>

      <section className="card space-y-3 rounded-2xl p-5" aria-label="許可できるアクセス">
        <h2 className="font-semibold text-gray-900">許可できるアクセス（スコープ）</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-gray-200 text-gray-500"><th scope="col" className="py-1.5 pr-3">画面での表示</th><th scope="col" className="py-1.5 pr-3">スコープ名</th><th scope="col" className="py-1.5">呼べるAPI</th></tr></thead>
            <tbody>
              {API_TOKEN_SCOPE_LIST.map(s => (
                <tr key={s.scope} className="border-b border-gray-100">
                  <td className="py-1.5 pr-3 font-medium text-gray-900">{s.label}</td>
                  <td className="py-1.5 pr-3 font-mono text-gray-700">{s.scope}</td>
                  <td className="py-1.5 font-mono text-gray-700">/api/token/{s.scope}/…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-600">1本のトークンに複数を許可できます。許可していないスコープのAPIは 403 <code>scope_not_allowed</code> になります。</p>
      </section>

      {API_TOKEN_SCOPE_LIST.map(k => (
        <section key={k.scope} className="card rounded-2xl space-y-4 p-5" aria-label={k.label}>
          <div>
            <h2 className="font-semibold text-gray-900">{k.label}（<code className="text-sm">/api/token/{k.scope}</code>）</h2>
            <p className="mt-1 text-sm text-gray-600">{k.description}。ルールは画面と同じです。返金・振込・経理の操作はできません。</p>
          </div>
          <ul className="space-y-4">
            {API_DOC_ENDPOINTS[k.scope].map(e => (
              <li key={`${e.method} ${e.path}`} className="space-y-1.5 border-t border-gray-100 pt-4 first:border-0 first:pt-0">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={`rounded px-1.5 py-0.5 text-xs font-bold ${METHOD_COLOR[e.method]}`}>{e.method}</span>
                  <code className="break-all text-xs text-gray-900">/api/token/{k.scope}{e.path}</code>
                </p>
                <p className="text-sm text-gray-800">{e.summary}</p>
                {e.input && <p className="text-xs text-gray-600"><span className="font-medium">送るもの:</span> {e.input}</p>}
                <p className="text-xs text-gray-600"><span className="font-medium">返ってくるもの:</span> <code>{e.output}</code></p>
                {e.example && <Code>{e.example}</Code>}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <section className="card rounded-2xl space-y-3 p-5">
        <h2 className="font-semibold text-gray-900">エラー</h2>
        <p className="text-sm text-gray-600">失敗したときは、状態コードと <code className="text-xs">{'{ "error": "…" }'}</code> が返ります。</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-gray-200 text-gray-500"><th scope="col" className="py-1.5 pr-3">状態</th><th scope="col" className="py-1.5 pr-3">error</th><th scope="col" className="py-1.5">意味</th></tr></thead>
            <tbody>
              {API_DOC_ERRORS.map(r => (
                <tr key={`${r.status} ${r.error}`} className="border-b border-gray-100 align-top">
                  <td className="py-1.5 pr-3 font-mono">{r.status}</td>
                  <td className="py-1.5 pr-3 font-mono">{r.error}</td>
                  <td className="py-1.5 text-gray-700">{r.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
