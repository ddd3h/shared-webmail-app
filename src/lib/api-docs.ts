import { API_TOKEN_KINDS, API_TOKEN_KIND_LIST, type ApiTokenKind } from '@/lib/api-token-kinds';

// What the API document page (/profile/api-docs) shows. Kept as data so a test can check it against the routes that exist
// (tests/unit/api-docs.test.ts). To document a new kind of token, add it to API_TOKEN_KINDS and add its endpoints here.
export type DocEndpoint = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Path relative to /api/token/<kind>, e.g. '/:id/review' */
  path: string;
  summary: string;
  /** Query string, JSON body or form fields */
  input?: string;
  /** What comes back on success */
  output: string;
  example?: string;
};

export const API_DOC_ENDPOINTS: Record<ApiTokenKind, DocEndpoint[]> = {
  expenses: [
    {
      method: 'GET', path: '', summary: '自分の経費の一覧',
      input: '?month=YYYY-MM（任意。省くと新しい順に500件まで）',
      output: '{ "items": [ 経費, … ] }',
      example: 'curl -H "Authorization: Bearer $TOKEN" "$HOST/api/token/expenses?month=2026-12"',
    },
    {
      method: 'GET', path: '/:id', summary: '自分の経費1件（他人のものは 404）',
      output: '{ "item": 経費 }',
    },
    {
      method: 'POST', path: '', summary: '経費を新しく申請する',
      input: 'multipart/form-data。expense_date（YYYY-MM-DD）、category、title、amount、payment_method（personal / company）が必須。description、trip_id、unit_id、destination、origin、manual_one_way_km、transit_from、transit_to、transit_summary は任意。領収書は file（5枚まで）。category が「自家用車」のときは amount を送らず、destination から金額を計算する',
      output: '{ "id": "…" }',
      example: 'curl -H "Authorization: Bearer $TOKEN" \\\n  -F expense_date=2026-12-01 -F category=会議費 -F title=打ち合わせ -F amount=1200 -F payment_method=personal \\\n  -F file=@receipt.jpg "$HOST/api/token/expenses"',
    },
    {
      method: 'PATCH', path: '/:id', summary: '自分の待ち中・却下された申請を直す（却下されたものは出し直しになる）',
      input: 'JSON。POST と同じ項目（expense_date、category、title、payment_method は必須。amount は自家用車以外で必須）。description、trip_id、transit_* は null で消せる',
      output: '{ "ok": true }',
    },
    {
      method: 'DELETE', path: '/:id', summary: '自分の待ち中・却下された申請を取り下げる',
      output: '{ "ok": true }',
    },
    {
      method: 'GET', path: '/reviews', summary: '自分が承認できる、待ち中の申請（承認者でなければ空）',
      output: '{ "items": [ { id, user, unit, title, category, amount, payment_method, expense_date, receipts }, … ] }',
    },
    {
      method: 'POST', path: '/:id/review', summary: '申請を承認または却下する',
      input: 'JSON。{ "action": "approve" | "reject", "comment": "…" }。却下にはコメントが要る（1000文字まで）',
      output: '{ "ok": true }',
      example: 'curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n  -d \'{"action":"reject","comment":"領収書の日付が違います"}\' "$HOST/api/token/expenses/ID/review"',
    },
    {
      method: 'GET', path: '/categories', summary: '申請できる区分と、自分が申請できる部署（unit_id）',
      output: '{ "categories": [ … ], "units": [ { id, name }, … ] }',
    },
  ],
};

export type DocError = { status: number; error: string; meaning: string };

export const API_DOC_ERRORS: DocError[] = [
  { status: 401, error: 'unauthorized', meaning: 'Authorization: Bearer がない、または形が違う' },
  { status: 401, error: 'invalid_token', meaning: '知らない・取り消し済み・持ち主がロックされている。期限切れなら reason: "expired" が付く' },
  { status: 403, error: 'wrong_kind', meaning: 'トークンの種類と、パスの種類が違う' },
  { status: 403, error: 'ip_not_allowed', meaning: 'トークンに決めた接続元と違う' },
  { status: 403, error: 'access_denied', meaning: '接続元のアドレスがブロックされている' },
  { status: 403, error: 'ip_unknown', meaning: '接続元のアドレスが分からない' },
  { status: 503, error: 'lockdown', meaning: '全停止中' },
  { status: 429, error: 'too_many_requests', meaning: '1分に60回を超えた（トークンごと）、または間違いが1分に20回を超えた（アドレスごと）' },
  { status: 400, error: 'invalid_body', meaning: '送った項目の形が違う。個別には comment_required、too_many_files、file_too_large、invalid_file_type、invalid_trip などもある' },
  { status: 404, error: 'not_found', meaning: '指定した id がない、または他人のもの' },
  { status: 409, error: 'not_editable / not_pending', meaning: 'いまの状態では直せない・承認できない' },
];

export const docKindLabel = (k: ApiTokenKind) => API_TOKEN_KINDS[k].label;

/**
 * The same document as Markdown, for handing to an AI (copied or saved from the page). `origin` is this site's address.
 * The token itself is never in it: the examples use $TOKEN.
 */
export function buildApiDocsMarkdown(origin: string): string {
  const host = origin.replace(/\/+$/, '');
  const out: string[] = [];
  out.push('# APIドキュメント（APIトークン）', '');
  out.push(`ベースURL: ${host}`, '');
  out.push('自分の代わりに、決まった種類の操作だけを行うためのAPIです。');
  out.push('', '## 認証', '');
  out.push('- トークン（`swa_…`）は、人がプロフィールの「APIトークン」で発行します。トークンは環境変数 `TOKEN` などで渡し、会話や文書に書き写さないでください。');
  out.push('- `Authorization: Bearer $TOKEN` を付けて、`/api/token/<種類>/…` を呼びます。');
  out.push('- トークンで呼べるのは、その種類の `/api/token/<種類>/` だけです。Cookie は使いません。');
  out.push('- 最後に使ってから7日たつと失効します。失効したら、人に作り直してもらってください。');
  out.push('- 1分に呼べるのは、トークンごとに60回までです。', '');
  out.push('```bash', `curl -H "Authorization: Bearer $TOKEN" ${host}/api/token/expenses`, '```');
  for (const k of API_TOKEN_KIND_LIST) {
    out.push('', `## ${k.label}（/api/token/${k.kind}）`, '', `${k.description}。ルールは画面と同じです。返金・振込・経理の操作はできません。`);
    for (const e of API_DOC_ENDPOINTS[k.kind]) {
      out.push('', `### ${e.method} /api/token/${k.kind}${e.path}`, '', e.summary);
      if (e.input) out.push('', `- 送るもの: ${e.input}`);
      out.push(`- 返ってくるもの: \`${e.output}\``);
      if (e.example) out.push('', '```bash', e.example.replace(/\$HOST/g, host), '```');
    }
  }
  out.push('', '## エラー', '', '失敗したときは、状態コードと `{ "error": "…" }` が返ります。', '');
  out.push('| 状態 | error | 意味 |', '|---|---|---|');
  for (const r of API_DOC_ERRORS) out.push(`| ${r.status} | ${r.error} | ${r.meaning.replace(/\|/g, '\\|')} |`);
  return out.join('\n') + '\n';
}
