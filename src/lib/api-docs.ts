import { API_TOKEN_SCOPES, API_TOKEN_SCOPE_LIST, type ApiTokenScope } from '@/lib/api-token-scopes';

// What the API document page (/profile/api-docs) shows. Kept as data so a test can check it against the routes that exist
// (tests/unit/api-docs.test.ts). To document a new scope of token, add it to API_TOKEN_SCOPES and add its endpoints here.
export type DocEndpoint = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Path relative to /api/token/<scope>, e.g. '/:id/review' */
  path: string;
  summary: string;
  /** Query string, JSON body or form fields */
  input?: string;
  /** What comes back on success */
  output: string;
  example?: string;
};

export const API_DOC_ENDPOINTS: Record<ApiTokenScope, DocEndpoint[]> = {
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
      input: 'multipart/form-data。expense_date（YYYY-MM-DD）、category、title、amount、payment_method（personal / company）が必須。description、trip_id、unit_id（複数部署に所属する人は必須）、destination、origin、manual_one_way_km、transit_from、transit_to、transit_summary は任意。領収書は file（5枚まで）。category が「自家用車」のときは amount を送らず、destination から金額を計算する。trip_id は GET /categories の trips（自分の承認済み出張）から選ぶ',
      output: '{ "id": "…" }',
      example: 'curl -H "Authorization: Bearer $TOKEN" \\\n  -F expense_date=2026-12-01 -F category=交通費 -F title=新幹線 -F amount=12000 -F payment_method=personal \\\n  -F trip_id=TRIP_ID -F file=@receipt.jpg "$HOST/api/token/expenses"',
    },
    {
      method: 'PATCH', path: '/:id', summary: '自分の待ち中・却下された申請を直す（却下されたものは出し直しになる）。承認済みでも、利用日の期間の締め日を過ぎていなければ変更して再承認待ちにできる',
      input: 'JSON。POST と同じ項目（expense_date、category、title、payment_method は必須。amount は自家用車以外で必須）。description、trip_id、transit_* は null で消せる（trip_id を送らない場合は今の紐付けのまま）。承認済みの変更は承認待ちに戻る（給与明細合算済み・全銀データ入り・締め日後は 409 not_editable）',
      output: '{ "ok": true }',
    },
    {
      method: 'DELETE', path: '/:id', summary: '自分の待ち中・却下された申請を取り下げる（承認済み・返金済みは不可）',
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
      method: 'GET', path: '/categories', summary: '申請できる区分・部署と、紐付けられる承認済みの出張',
      output: '{ "categories": [ … ], "units": [ { id, name }, … ], "trips": [ { id, destination, start_date, end_date }, … ] }',
    },
  ],
  trips: [
    {
      method: 'GET', path: '', summary: '自分の出張申請の一覧',
      input: '?status=pending|approved|rejected|cancelled（任意）',
      output: '{ "items": [ 出張, … ], "pending_count": 0 }',
      example: 'curl -H "Authorization: Bearer $TOKEN" "$HOST/api/token/trips?status=approved"',
    },
    {
      method: 'GET', path: '/:id', summary: '自分の出張申請1件（紐付いた経費と合計を含む。他人のものは 404）',
      output: '{ "item": 出張 }',
    },
    {
      method: 'POST', path: '', summary: '出張を新しく申請する',
      input: 'JSON。destination、purpose、start_date（YYYY-MM-DD）、end_date（YYYY-MM-DD）が必須。daily_type_id（日当を1つ・なしは null）、addon_type_ids（加算金の配列）、unit_id（部門。GET /options の units から選ぶ。複数部署に所属する人は必須、1つなら自動）は任意。期間は90日以内で、自分の他の承認待ち・承認済みの出張と重ならないこと',
      output: '{ "id": "…" }',
      example: 'curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n  -d \'{"destination":"名古屋（A社 本社）","purpose":"導入立ち会い","start_date":"2026-12-10","end_date":"2026-12-12","daily_type_id":"RATE_ID","addon_type_ids":[]}\' \\\n  "$HOST/api/token/trips"',
    },
    {
      method: 'PATCH', path: '/:id', summary: '自分の待ち中・却下された出張を直す（却下されたものは再申請になる）。承認済みでも、出張開始日の期間の締め日を過ぎていなければ変更して再承認待ちにできる',
      input: 'JSON。POST と同じ項目（destination、purpose、start_date、end_date が必須。daily_type_id、addon_type_ids、unit_id は任意）。承認済みの変更は承認待ちに戻る（締め日後は 409 not_editable）',
      output: '{ "ok": true }',
    },
    {
      method: 'DELETE', path: '/:id', summary: '自分の待ち中・却下された出張を取り下げる（承認済みは変更して再承認、または取り消しを使う）',
      output: '{ "ok": true }',
    },
    {
      method: 'POST', path: '/:id/cancel', summary: '自分の承認済みの出張を取り消す（紐付いた経費はそのまま残る）',
      output: '{ "ok": true }',
    },
    {
      method: 'GET', path: '/reviews', summary: '自分が承認できる、待ち中の出張（承認者でなければ空）',
      output: '{ "items": [ { id, user, unit, destination, purpose, start_date, end_date }, … ] }',
    },
    {
      method: 'POST', path: '/:id/review', summary: '出張申請を承認または却下する（承認済みを却下すると承認の取り消し）',
      input: 'JSON。{ "action": "approve" | "reject", "comment": "…" }。却下にはコメントが要る（1000文字まで）',
      output: '{ "ok": true }',
      example: 'curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n  -d \'{"action":"approve"}\' "$HOST/api/token/trips/ID/review"',
    },
    {
      method: 'GET', path: '/options', summary: '申請で選べる日当・加算金と、自分が申請できる部署',
      output: '{ "allowance_types": [ { id, name, kind, unit, amount, description }, … ], "units": [ { id, name, position }, … ] }',
    },
  ],
};

export type DocError = { status: number; error: string; meaning: string };

export const API_DOC_ERRORS: DocError[] = [
  { status: 400, error: 'invalid_body', meaning: '送った項目の形が違う。個別には invalid_dates、comment_required、too_many_files、file_too_large、invalid_file_type などもある' },
  { status: 400, error: 'invalid_query', meaning: 'month / status などの絞り込みの形式が違う' },
  { status: 400, error: 'invalid_trip', meaning: '経費の trip_id が自分の承認済みの出張ではない' },
  { status: 400, error: 'invalid_allowance / multiple_daily', meaning: '出張の手当が選べない・日当を2つ選んでいる' },
  { status: 400, error: 'unit_required / invalid_unit', meaning: '部署の選択が必要、または自分が所属していない部署' },
  { status: 400, error: 'invalid_scopes / invalid_allowed_ips', meaning: '発行: 許可するアクセスの指定が不正、または接続元の書き方が違う（10件まで）' },
  { status: 400, error: 'home_not_set / route_not_found / route_failed / distance_required / manual_not_allowed', meaning: '経費（自家用車）: 出発地の自宅が未登録、行き先が見つからない、距離の入力が必要 など' },
  { status: 401, error: 'unauthorized', meaning: 'Authorization: Bearer がない、または形が違う' },
  { status: 401, error: 'invalid_token', meaning: '知らない・取り消し済み・持ち主がロックされている。期限切れなら reason: "expired" が付く' },
  { status: 403, error: 'scope_not_allowed', meaning: 'そのトークンに許可されていないアクセス（スコープ）のAPIを呼んだ' },
  { status: 403, error: 'feature_disabled', meaning: 'アカウントの機能セットで、そのスコープの機能（経費・出張）がオフになっている。feature に機能IDが付く（docs/38）' },
  { status: 403, error: 'ip_not_allowed', meaning: 'トークンに決めた接続元と違う' },
  { status: 403, error: 'access_denied', meaning: '接続元のアドレスがブロックされている' },
  { status: 403, error: 'ip_unknown', meaning: '接続元のアドレスが分からない' },
  { status: 403, error: 'forbidden', meaning: 'その操作をする権限がない（承認者ではない、他人の申請など）' },
  { status: 403, error: 'self_approval', meaning: '管理者が複数いるとき、自分の申請は自分で承認できない' },
  { status: 403, error: 'recent_login_required', meaning: '発行: パスワードの入れ直し（確認）が必要。画面がダイアログを開く' },
  { status: 403, error: 'reauth_required', meaning: '発行: アプリの自動ログインでは発行できない（パスワードまたはパスキーでログインし直す）' },
  { status: 404, error: 'not_found', meaning: '指定した id がない、または他人のもの' },
  { status: 409, error: 'not_editable / not_pending / not_deletable / not_approved', meaning: 'いまの状態では直せない・承認できない・取り下げ/取消できない' },
  { status: 409, error: 'overlap', meaning: '出張の期間が、自分の他の承認待ち・承認済みの出張と重なっている' },
  { status: 409, error: 'too_many_tokens', meaning: '発行: 1人が持てるのは5本まで' },
  { status: 429, error: 'too_many_requests', meaning: '1分に60回を超えた（トークンごと）、または間違いが1分に20回を超えた（アドレスごと）' },
  { status: 503, error: 'lockdown', meaning: '全停止中' },
];

export const docScopeLabel = (s: ApiTokenScope) => API_TOKEN_SCOPES[s].label;

/**
 * The same document as Markdown, for handing to an AI (copied or saved from the page). `origin` is this site's address.
 * The token itself is never in it: the examples use $TOKEN.
 */
export function buildApiDocsMarkdown(origin: string): string {
  const host = origin.replace(/\/+$/, '');
  const out: string[] = [];
  out.push('# APIドキュメント（APIトークン）', '');
  out.push(`ベースURL: ${host}`, '');
  out.push('自分の代わりに、許可したアクセス（スコープ）の操作だけを行うためのAPIです。');
  out.push('', '## 認証', '');
  out.push('- トークン（`swa_…`）は、人がプロフィールの「APIトークン」で発行します。発行時に許可するアクセス（経費申請 / 出張申請）を1つ以上選びます。1本のトークンに複数のアクセスを許可できます。');
  out.push('- トークン本体は発行直後に1回だけ表示されます。環境変数 `TOKEN` などで渡し、会話や文書に書き写さないでください。');
  out.push('- 許可するアクセスは、発行後にプロフィール画面の「アクセスを変更」から変更できます（有効なトークンのみ。有効期限は延びません）。');
  out.push('- `Authorization: Bearer $TOKEN` を付けて、`/api/token/<アクセス>/…` を呼びます。');
  out.push('- トークンで呼べるのは、許可したアクセスの `/api/token/<アクセス>/` だけです。許可していないアクセスを呼ぶと 403 `scope_not_allowed` になります。画面用のAPI（`/api/expenses` など）や Cookie は使えません。');
  out.push('- 接続元（IP / CIDR）は人ごと・トークンごとに決められます。未設定ならどこからでも使えます。');
  out.push('- 最後に使ってから7日たつと失効します。失効したら、人に作り直してもらってください。パスワードの変更・リセット、管理者によるロック・全リセット・2段階認証のリセット、他の端末のログアウトでも取り消されます。');
  out.push('- 1人が持てるトークンは5本まで、1分に呼べるのはトークンごとに60回までです。', '');
  out.push('```bash', `curl -H "Authorization: Bearer $TOKEN" ${host}/api/token/expenses`, '```');
  for (const k of API_TOKEN_SCOPE_LIST) {
    out.push('', `## ${k.label}（${k.scope} / スコープ名: \`${k.scope}\`）`, '', `${k.description}。ルールは画面と同じです。返金・振込・経理の操作はできません。`);
    for (const e of API_DOC_ENDPOINTS[k.scope]) {
      out.push('', `### ${e.method} /api/token/${k.scope}${e.path}`, '', e.summary);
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
