# 40. 社内アプリのSSO（このアプリのアカウントでログインする）

> 最終更新: 2026-12-30

社内アプリに、このアプリのアカウントでログインできます。パスワード、2段階認証、パスキー、アカウントのロックは、このアプリの仕組みをそのまま使います。社内アプリがパスワードを扱うことはありません。

方式は標準規格の OpenID Connect（OIDC）です。使えるのは Authorization Code Flow と PKCE（S256）の組み合わせだけです。

## 使える社内アプリの条件

- サーバー側の処理があること。秘密鍵を持つため、ブラウザだけで動くアプリやスマホアプリでは使えません。
- `https` で動いていること。`http` は、開発用の `localhost`・`127.0.0.1` だけ登録できます。
- 社内アプリのサーバーから、このアプリに接続できること。
- ログアウトの通知を使うなら、このアプリのサーバーから社内アプリに接続できること。

## 登録する（管理者）

1. 「管理 › 社内アプリ」（`/admin/sso`）で「アプリを登録」を押す。
2. アプリ名と、戻り先URL（redirect_uri）を入れる。戻り先URLは、社内アプリが送る値と1文字でも違うと使えません。
3. ログアウト通知の送り先URLを入れる。空にもできますが、アカウントをロックしても社内アプリのログインが残るようになります。
4. 利用できる人を選ぶ。「全員」か「部署・人を指定」です。
5. 表示された `client_id` と `client_secret` を、社内アプリのサーバーに設定する。`client_secret` は、このとき1回だけ表示されます。

部署を指定すると、配下の部署の人も利用できます。ロック中の人は、どの設定でも利用できません。

登録・変更・秘密鍵の再発行・署名鍵の入れ替えには、パスワードの入れ直し（[35](35_zero_trust.md)）が必要です。操作は監査ログに残ります。

## 社内アプリをつなぐ（開発者）

OIDCのライブラリに、次の3つを設定します。ほかのURLは、ライブラリが `/.well-known/openid-configuration` から読み取ります。

| 設定 | 値 |
|---|---|
| issuer | このアプリのURL（管理画面の「接続の設定」に表示。末尾に `/` を付けない） |
| client_id | 登録したときに表示された値 |
| client_secret | 登録したときに表示された値 |

Node.js の `openid-client`（v6）を使う例です。同じ内容で実際に動くものが `e2e/helpers/sso-app.ts` にあります。

```js
import * as oidc from 'openid-client';

const config = await oidc.discovery(new URL(process.env.SSO_ISSUER), process.env.SSO_CLIENT_ID, process.env.SSO_CLIENT_SECRET);
const redirect_uri = 'https://app.example.co.jp/auth/callback';

// ログインを始める
app.get('/auth/login', async (req, res) => {
  const verifier = oidc.randomPKCECodeVerifier(), state = oidc.randomState(), nonce = oidc.randomNonce();
  req.session.sso = { verifier, state, nonce };
  res.redirect(oidc.buildAuthorizationUrl(config, {
    redirect_uri, state, nonce, scope: 'openid profile email departments',
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
  }).href);
});

// 戻ってきたところ
app.get('/auth/callback', async (req, res) => {
  const { verifier, state, nonce } = req.session.sso;
  const url = new URL(req.originalUrl, 'https://app.example.co.jp');
  const tokens = await oidc.authorizationCodeGrant(config, url, { pkceCodeVerifier: verifier, expectedState: state, expectedNonce: nonce });
  const me = tokens.claims(); // { sub, name, email, departments, sid, ... }
  // ここで、社内アプリ自身のセッションを作る。sub と sid も一緒に保存する
});
```

### 受け取る情報

| 項目 | scope | 内容 |
|---|---|---|
| `sub` | `openid` | 利用者のID。変わらない |
| `name` | `profile` | 名前 |
| `email` | `email` | メールアドレス |
| `departments` | `departments` | 所属部署の一覧。`[{ "id": "...", "name": "営業部" }]` |
| `sid` | `openid` | このログインのID。ログアウトの通知で使う |
| `auth_time` | `openid` | 本人がパスワードやパスキーで確認した時刻 |

- **人を見分けるときは `sub` を使ってください。** メールアドレスは変わることがあります。
- 管理者・経理・人事の区分、役職、住所、給与などは渡しません。
- 値はログインした時点のものです。名前や部署の変更は、次のログインで反映されます。

### ログアウトの通知を受ける

強制的にログインを終わらせたとき、登録した送り先URLに `POST` で `logout_token` を送ります（OpenID Connect Back-Channel Logout 1.0）。

```js
import { createRemoteJWKSet, jwtVerify } from 'jose';
const keys = createRemoteJWKSet(new URL(`${process.env.SSO_ISSUER}/api/sso/jwks`));

app.post('/auth/backchannel-logout', express.urlencoded({ extended: false }), async (req, res) => {
  try {
    const { payload } = await jwtVerify(req.body.logout_token, keys, {
      issuer: process.env.SSO_ISSUER, audience: process.env.SSO_CLIENT_ID, typ: 'logout+jwt',
    });
    if (!payload.events?.['http://schemas.openid.net/event/backchannel-logout']) throw new Error('not a logout token');
    if (payload.sid) await endSessionsBySid(payload.sid);  // そのログインだけ
    else await endSessionsBySub(payload.sub);              // その人のすべてのログイン
    res.sendStatus(200);
  } catch { res.sendStatus(400); }
});
```

- 署名の確認は必ず行ってください。省くと、誰でも他人をログアウトさせられます。
- 5秒以内に 200 番台を返してください。それ以外は、1・2・5・10・30分後、その後は1時間ごとに、24時間まで送り直します。
- 社内アプリのセッションは、長くても30日で切ってください。このアプリがログインを覚えているのは30日間で、それより古いログインには通知できません。1日以内をおすすめします。

### もう一度本人確認をする

金額の確定など、影響の大きい操作の前には `prompt=login` を付けて送ってください。ログイン済みでも、もう一度ログインを求めます。戻ってきたら、`auth_time` が新しいことを確かめてください。`max_age`（秒）も使えます。60秒より短い値は60秒として扱います。

`prompt=none` を付けると、画面を出さずに答えます。ログインしていなければ `error=login_required` が返ります。

## 終わるとき・終わらないとき

| できごと | 社内アプリへの通知 |
|---|---|
| アカウントのロック、パスワードの変更・再設定、2段階認証の解除・リセット、全リセット、ほかの端末をすべてログアウト | すぐ送る。その人の、すべての社内アプリのログインが終わる |
| 端末1台の遮断、Cookieの使い回しなどの疑いで終わったセッション | すぐ送る。その端末から開いた分だけ終わる |
| 利用者の削除、インシデント画面の「全セッションをログアウト」 | すぐ送る |
| 異動、利用できる人の変更、アプリの停止 | 管理画面での変更と停止はすぐ送る。異動などは1分以内に見つけて送る |
| 本人の通常のログアウト、無操作での自動ログアウト、期限切れ | **送らない**。社内アプリのログインは続く |

パスワードを変えると、本人が使っている社内アプリも一度ログアウトになります。このアプリにログインしていれば、入力なしで入り直せます。

## 止まったときの影響

- このアプリが止まっている間は、どの社内アプリにも新しくログインできません。ログイン済みの人は、社内アプリのセッションが続く限り使えます。
- 緊急停止（シャットアウト）中も同じです。停止中は公開鍵も配らないため、インシデント画面で両方を選んだときは、通知を先に送ってから停止します。

## 運用上の注意

- issuer は `NEXT_PUBLIC_APP_URL` から決まります。このURLを変えると、すべての社内アプリで設定の変更が必要です。
- 手前に Cloudflare を置いている場合は、`/api/sso/*` と `/.well-known/openid-configuration` にボット対策を適用しないルールを入れてください。社内アプリのサーバーからの通信が止められるためです。
- 管理画面の「使えるネットワーク」は、社内アプリのサーバーからの通信には掛かりません。利用者のブラウザには、これまでどおり掛かります。
- 認証を始めるURL（`/sso/authorize?...`）は、全体で2000文字までです。`state` に長いデータを入れないでください。

## しくみ

| パス | 呼ぶもの | 内容 |
|---|---|---|
| `GET /.well-known/openid-configuration` | 社内アプリ | 各URLと、使える機能の一覧 |
| `GET /sso/authorize` | 利用者のブラウザ | ログインと利用許可を確かめ、コードを付けて戻す |
| `POST /api/sso/token` | 社内アプリ | コードをIDトークンとアクセストークンに換える |
| `GET /api/sso/userinfo` | 社内アプリ | アクセストークンで、利用者の情報を返す |
| `GET /api/sso/jwks` | 社内アプリ | 署名を確かめるための公開鍵 |

- **コード**: 60秒・1回だけ有効です。2回目に使われたら拒否し、1回目に渡したアクセストークンも無効にします。
- **IDトークン**: RS256 で署名し、5分有効です。**アクセストークン**は10分有効で、`userinfo` にだけ使えます。リフレッシュトークンはありません。
- **保存**: 秘密鍵、コード、アクセストークンはハッシュだけを保存します。署名用の秘密鍵は `ENCRYPTION_KEY_HEX` で暗号化します。
- **入口**: 社内アプリのサーバーが呼ぶ4つのパスは、`proxy.ts` の `ssoGate` を通ります。ロボットの判定、Origin の確認、セッションの確認はしません。ブロック中のアドレスと緊急停止は効きます。回数は、アドレスごとに1分300回までです。秘密鍵の間違いは1分20回までです。
- **許可の見回り**: 毎分、覚えているログインと今の許可を見比べます（`endForbiddenLogins`）。異動や組織の変更など、許可が変わる場所ごとに処理を足す必要はありません。
- **署名鍵**: 最初に使うときに自動で作ります。入れ替えると、前の鍵は1日だけ公開を続けます。

| ファイル | 役割 |
|---|---|
| `src/lib/sso.ts` | 決まりごと（要求の検査、PKCE、利用許可、渡す情報） |
| `src/lib/sso-server.ts` | コードとトークン、終了の通知と再送 |
| `src/lib/sso-keys.ts` | 署名鍵 |
| `src/lib/sso-admin.ts`・`src/components/admin/SsoPanel.tsx` | 管理画面 |
| 表 `sso_clients`・`sso_client_units`・`sso_client_users`・`sso_grants`・`sso_logouts`・`sso_keys` | 登録、利用できる人、ログイン、通知、署名鍵 |

強制的にセッションを終わらせる処理を新しく足すときは、`revokeUserSessions` を使えば社内アプリにも伝わります。`sessions` の行を直接消すなら、`endSsoOfSession` か `endSsoOfUser` も呼んでください。

## うまくいかないとき

| 症状 | 原因 |
|---|---|
| 「アプリの設定が正しくありません」 | 戻り先URLが登録と違う（末尾の `/`、`http` と `https`、ポート番号） |
| 「登録されていないアプリです」 | `client_id` の間違い、またはアプリが停止中 |
| 「このアプリは利用できません」 | 利用できる人に入っていない |
| `invalid_client`（401） | `client_secret` の間違い、または再発行したあとの古い鍵 |
| `invalid_grant`（400） | コードの期限切れ・2回目の使用、`redirect_uri` か `code_verifier` の不一致 |
| `invalid_request` で戻る | PKCE（`code_challenge_method=S256`）がない |
| ログアウトが伝わらない | 管理画面の「届いていないログアウト通知」で理由を確認する |

## 対象外

SAML、リフレッシュトークン、ブラウザだけで動くアプリ、社内アプリからのAPI呼び出しの許可（APIは [36. APIトークン](36_api_tokens.md)）、Googleなど外部アカウントでのログイン。

## テスト

- `tests/unit/sso.test.ts`: 要求の検査、PKCE、利用許可、渡す情報、再送の間隔。
- `e2e/sso.spec.ts`: 標準のOIDCライブラリで作った小さな社内アプリをつなぎ、ログイン、部署での制限、ロックと端末の遮断の通知、再送、鍵の入れ替え、管理画面を確かめます。
