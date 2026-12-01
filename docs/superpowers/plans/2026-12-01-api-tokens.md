# APIトークン（種類ごとの専用API）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 本人がプロフィール画面で、種類ごとのAPIトークンを発行できるようにする。経費のトークンでは `/api/token/expenses/…` だけを呼べる。1週間使わなかったトークンは失効する。

**Architecture:**
- トークンの照合は、`src/proxy.ts` の専用の通り道で行う。この道では、ロボットの判定・スイープ・セッション・管理画面の許可リストを通らない。各ルートも `tokenActor()` でもう一度照合する。
- 経費のルールは `src/lib/expense-actions.ts` に切り出す。画面用のルートとトークン用のルートは、どちらもこの関数を呼ぶ。
- トークンの純粋なロジックは `src/lib/api-token.ts` に、DB を使う部分は `src/lib/api-token-server.ts` に置く。

**Tech Stack:** Next.js 16（`proxy.ts`、App Router のルートハンドラ）、Prisma 5 と PostgreSQL、zod、vitest、Playwright

**Spec:** `docs/superpowers/specs/2026-12-01-api-tokens-design.md`

## Global Constraints

- トークンの形: `swa_<short>_<base64url の32バイト>`。経費の `short` は `exp`。base64url の部分は43文字。
- DB に保存するのは SHA-256 の16進だけ。`prefix` はトークンの先頭12文字。
- 失効: `(last_used_at ?? created_at) + 7日 < 今`。ちょうど7日なら、まだ有効。
- `last_used_at` は、すべての確認が通ったあとにだけ書く。前の値から60秒以上たったときだけ書く。
- 1人が持てるのは、種類ごとに5本まで。数えるのは、取り消しておらず期限切れでもないものだけ。
- `allowed_ips` は10件まで。各要素は `src/lib/cidr.ts` の `isValidRule` を通るものに限る。空ならどこからでも使える。
- トークンの通り道では、`blockIp` も `addStrike` も呼ばない。
- 失敗の上限は、アドレスごとに1分20回。成功の上限は、トークンごとに1分60回。
- 既存の `/api/expenses/*` と `/api/approvals` の返事は、形も状態コードも変えない。
- エラーのコード: `unauthorized`（401）、`invalid_token`（401。期限切れのときは `reason: 'expired'` を付ける）、`wrong_kind`（403）、`ip_not_allowed`（403）、`too_many_requests`（429）、`too_many_tokens`（409）、`invalid_allowed_ips`（400）。
- 移行は `IF NOT EXISTS` の形で書く。デプロイでは `scripts/deploy.sh` の `prisma migrate deploy` が流す。
- コミットは main に積む。push しない（push するとデプロイになる）。
- テストは関係するものだけを流す。e2e の全部は流さない。

## Review Focus

- **Bearer と Cookie を両方付けた呼び出し:** トークンの道では Cookie を消す。既存の道では Bearer を無視する。どちらの道でも、もう一方の認証で通ってはいけない。Task 8 の e2e で確かめる。
- **`Authorization` の形がおかしい（`Bearer` だけ、空白が2つ、別の方式）:** 401 `unauthorized` になり、500 にならない。Task 1 の `parseBearer` の単体テストで確かめる。
- **取り消し・ロック・期限切れの直後:** 次の呼び出しが 401 になる。キャッシュで通ってはいけない。Task 8 の e2e で確かめる（ロックは `users.locked_at` を立てて確かめる）。
- **他人の経費の id を指定した呼び出し:** 詳細と取り下げは 404 になる。他人の経費が存在することを漏らさない。Task 6 と Task 8 で確かめる。
- **スクリプトの User-Agent（curl、`python-requests`、`Claude-User`）:** トークンの道では弾かない。アドレスもブロックしない。Task 8 の e2e で確かめる。

---

## ファイルの構成

| ファイル | 役割 |
|---|---|
| `prisma/schema.prisma`（変更） | `api_tokens` モデル。`users.api_tokens` の関係 |
| `prisma/migrations/20261201100000_api_tokens/migration.sql`（新規） | テーブル、インデックス、外部キー |
| `src/lib/api-token-kinds.ts`（新規） | 種類の一覧。画面とサーバーの両方で使う |
| `src/lib/api-token.ts`（新規） | 純粋関数: 生成、ハッシュ、Bearer の読み取り、失効、接続元の照合 |
| `src/lib/api-token-server.ts`（新規） | DB を使う処理: 照合、使用日時の記録、発行、一覧、取り消し、ルート用の `tokenActor` |
| `src/lib/rate-limit.ts`（変更） | 数えずに上限を確かめる `isOverLimit` を足す |
| `src/proxy.ts`（変更） | `/api/token/` の通り道 |
| `src/app/api/profile/api-tokens/route.ts`、`[id]/route.ts`（新規） | 発行、一覧、取り消し（セッションで呼ぶ） |
| `src/lib/expense-actions.ts`（新規） | 経費の取り出し、申請、修正、取り下げ、承認できる一覧、承認 |
| `src/app/api/expenses/route.ts`、`[id]/route.ts`、`[id]/review/route.ts`、`src/app/api/approvals/route.ts`（変更） | `expense-actions` を呼ぶだけにする |
| `src/app/api/token/expenses/**`（新規） | 経費の専用API |
| `src/components/profile/ApiTokenSection.tsx`（新規）、`src/app/(app)/profile/page.tsx`（変更） | プロフィール画面の欄 |
| `tests/unit/api-token.test.ts`（新規） | 純粋関数の単体テスト |
| `e2e/api-tokens.spec.ts`（新規） | 通しのテスト |
| `docs/36_api_tokens.md`（新規）ほか文書 | 使い方と仕組み |

---

### Task 1: 種類の一覧と、トークンの純粋関数

**Files:**
- Create: `src/lib/api-token-kinds.ts`
- Create: `src/lib/api-token.ts`
- Test: `tests/unit/api-token.test.ts`

**Interfaces:**
- Consumes: `isValidRule`, `matchesAny` from `src/lib/cidr.ts`
- Produces:
  - `API_TOKEN_KINDS`, `type ApiTokenKind`, `isApiTokenKind(k: string): k is ApiTokenKind`, `API_TOKEN_KIND_LIST: { kind; short; label; description }[]`
  - `TOKEN_IDLE_MS`, `MAX_TOKENS_PER_KIND`, `MAX_ALLOWED_IPS`, `TOUCH_INTERVAL_MS`, `PURGE_AFTER_MS`, `PREFIX_LENGTH`
  - `type TokenVia = { via: 'api_token'; token_id: string }`
  - `type TokenTimes = { created_at: Date; last_used_at: Date | null }`
  - `generateToken(kind): { token; hash; prefix }`, `hashToken(t): string`, `parseBearer(h: string | null): string | null`
  - `tokenExpiresAt(t: TokenTimes): Date`, `isExpired(t, now?): boolean`, `tokenStatus(t & { revoked_at }, now?): 'active' | 'expired' | 'revoked'`
  - `shouldTouch(last: Date | null, now: Date): boolean`
  - `validateAllowedIps(input: string[]): { ok: true; ips: string[] } | { ok: false }`, `ipAllowed(ip, rules): boolean`
  - `kindFromPath(pathname): string | null`

- [ ] **Step 1: 失敗するテストを書く**

`tests/unit/api-token.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { API_TOKEN_KIND_LIST, isApiTokenKind } from '@/lib/api-token-kinds';
import {
  PREFIX_LENGTH, TOKEN_IDLE_MS, generateToken, hashToken, ipAllowed, isExpired, kindFromPath, parseBearer,
  shouldTouch, tokenExpiresAt, tokenStatus, validateAllowedIps,
} from '@/lib/api-token';

const at = (iso: string) => new Date(iso);

describe('種類の一覧', () => {
  it('経費がある。知らない種類は通さない', () => {
    expect(API_TOKEN_KIND_LIST.map(k => k.kind)).toContain('expenses');
    expect(isApiTokenKind('expenses')).toBe(true);
    expect(isApiTokenKind('evaluations')).toBe(false);
    expect(isApiTokenKind('toString')).toBe(false);
  });
});

describe('generateToken', () => {
  it('swa_exp_ と43文字。ハッシュと先頭12文字が付く。毎回ちがう', () => {
    const a = generateToken('expenses');
    const b = generateToken('expenses');
    expect(a.token).toMatch(/^swa_exp_[A-Za-z0-9_-]{43}$/);
    expect(a.hash).toBe(hashToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.prefix).toBe(a.token.slice(0, PREFIX_LENGTH));
    expect(a.token).not.toBe(b.token);
  });
});

describe('parseBearer', () => {
  const t = generateToken('expenses').token;
  it('Bearer のトークンを取り出す（大文字小文字は問わない）', () => {
    expect(parseBearer(`Bearer ${t}`)).toBe(t);
    expect(parseBearer(`bearer ${t}`)).toBe(t);
  });
  it('形がおかしいものは null', () => {
    for (const h of [null, '', 'Bearer', 'Bearer ', `Basic ${t}`, `Bearer ${t} extra`, 'Bearer swa_exp_short', `Bearer ${t}x`]) {
      expect(parseBearer(h), JSON.stringify(h)).toBeNull();
    }
  });
});

describe('失効', () => {
  const created = at('2026-12-01T00:00:00Z');
  it('一度も使わなければ、発行から7日で失効する。ちょうど7日はまだ有効', () => {
    const t = { created_at: created, last_used_at: null };
    expect(tokenExpiresAt(t).getTime()).toBe(created.getTime() + TOKEN_IDLE_MS);
    expect(isExpired(t, new Date(created.getTime() + TOKEN_IDLE_MS))).toBe(false);
    expect(isExpired(t, new Date(created.getTime() + TOKEN_IDLE_MS + 1))).toBe(true);
  });
  it('使った日から7日で数える', () => {
    const used = at('2026-12-05T00:00:00Z');
    const t = { created_at: created, last_used_at: used };
    expect(isExpired(t, at('2026-12-11T23:59:59Z'))).toBe(false);
    expect(isExpired(t, at('2026-12-12T00:00:01Z'))).toBe(true);
  });
  it('状態: 取り消しが先、つぎに期限切れ', () => {
    const now = at('2026-12-20T00:00:00Z');
    expect(tokenStatus({ created_at: created, last_used_at: null, revoked_at: null }, now)).toBe('expired');
    expect(tokenStatus({ created_at: created, last_used_at: null, revoked_at: at('2026-12-02T00:00:00Z') }, now)).toBe('revoked');
    expect(tokenStatus({ created_at: now, last_used_at: null, revoked_at: null }, now)).toBe('active');
  });
  it('使用日時は60秒以上たってから書く', () => {
    const now = at('2026-12-01T00:01:00Z');
    expect(shouldTouch(null, now)).toBe(true);
    expect(shouldTouch(at('2026-12-01T00:00:30Z'), now)).toBe(false);
    expect(shouldTouch(at('2026-12-01T00:00:00Z'), now)).toBe(true);
  });
});

describe('接続元', () => {
  it('空行・重複を除く。読めない値や11件以上は ng', () => {
    expect(validateAllowedIps([' 203.0.113.5 ', '', '203.0.113.0/24', '203.0.113.5'])).toEqual({ ok: true, ips: ['203.0.113.5', '203.0.113.0/24'] });
    expect(validateAllowedIps(['example.com'])).toEqual({ ok: false });
    expect(validateAllowedIps(['10.0.0.0/33'])).toEqual({ ok: false });
    expect(validateAllowedIps(Array.from({ length: 11 }, (_, i) => `10.0.0.${i}`))).toEqual({ ok: false });
  });
  it('空ならどこからでも。条件があれば合うものだけ。unknown は通さない', () => {
    expect(ipAllowed('198.51.100.1', [])).toBe(true);
    expect(ipAllowed('203.0.113.9', ['203.0.113.0/24'])).toBe(true);
    expect(ipAllowed('198.51.100.1', ['203.0.113.0/24'])).toBe(false);
    expect(ipAllowed('unknown', ['203.0.113.0/24'])).toBe(false);
  });
});

describe('kindFromPath', () => {
  it('/api/token/<kind>/... から種類を取り出す', () => {
    expect(kindFromPath('/api/token/expenses')).toBe('expenses');
    expect(kindFromPath('/api/token/expenses/abc/review')).toBe('expenses');
    expect(kindFromPath('/api/token')).toBeNull();
    expect(kindFromPath('/api/expenses')).toBeNull();
  });
});
```

- [ ] **Step 2: 失敗を確かめる**

Run: `npx vitest run tests/unit/api-token.test.ts`
Expected: FAIL。`Failed to resolve import "@/lib/api-token-kinds"` が出る。

- [ ] **Step 3: 実装する**

`src/lib/api-token-kinds.ts`:

```ts
// The kinds of API token a person can issue on the profile screen. A token of one kind can only call /api/token/<kind>/...
// To add a kind: add it here, and add its routes under src/app/api/token/<kind>/.
export const API_TOKEN_KINDS = {
  expenses: { short: 'exp', label: '経費申請', description: '自分の経費の申請と、承認者としての承認・却下' },
} as const;

export type ApiTokenKind = keyof typeof API_TOKEN_KINDS;

export const isApiTokenKind = (k: string): k is ApiTokenKind => Object.prototype.hasOwnProperty.call(API_TOKEN_KINDS, k);

export const API_TOKEN_KIND_LIST = (Object.keys(API_TOKEN_KINDS) as ApiTokenKind[]).map(kind => ({ kind, ...API_TOKEN_KINDS[kind] }));
```

`src/lib/api-token.ts`:

```ts
// API tokens: the pure parts (shape, hash, expiry, address rules). The database parts are in api-token-server.ts.
// A token is shown once when issued; only its SHA-256 is stored. It expires after 7 days without use.
import { createHash, randomBytes } from 'crypto';
import { isValidRule, matchesAny } from '@/lib/cidr';
import { API_TOKEN_KINDS, type ApiTokenKind } from '@/lib/api-token-kinds';

export const TOKEN_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_TOKENS_PER_KIND = 5;
export const MAX_ALLOWED_IPS = 10;
export const TOUCH_INTERVAL_MS = 60_000;
export const PURGE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
export const PREFIX_LENGTH = 12;

/** What an audit row made through a token carries in its metadata. */
export type TokenVia = { via: 'api_token'; token_id: string };
export type TokenTimes = { created_at: Date; last_used_at: Date | null };

const TOKEN_RE = /^swa_[a-z]{2,8}_[A-Za-z0-9_-]{43}$/;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function generateToken(kind: ApiTokenKind): { token: string; hash: string; prefix: string } {
  const token = `swa_${API_TOKEN_KINDS[kind].short}_${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashToken(token), prefix: token.slice(0, PREFIX_LENGTH) };
}

/** The token in `Authorization: Bearer <token>`, or null when the header is missing or not of that shape. */
export function parseBearer(header: string | null): string | null {
  const m = /^Bearer (\S+)$/i.exec(header ?? '');
  return m && TOKEN_RE.test(m[1]) ? m[1] : null;
}

export const tokenExpiresAt = (t: TokenTimes) => new Date((t.last_used_at ?? t.created_at).getTime() + TOKEN_IDLE_MS);
export const isExpired = (t: TokenTimes, now = new Date()) => tokenExpiresAt(t).getTime() < now.getTime();

export function tokenStatus(t: TokenTimes & { revoked_at: Date | null }, now = new Date()): 'active' | 'expired' | 'revoked' {
  if (t.revoked_at) return 'revoked';
  return isExpired(t, now) ? 'expired' : 'active';
}

/** last_used_at is written at most once a minute. */
export const shouldTouch = (last: Date | null, now: Date) => !last || now.getTime() - last.getTime() >= TOUCH_INTERVAL_MS;

/** The addresses a person allows for a token: trimmed, blank lines and repeats dropped, at most 10, each an address or IPv4 range. */
export function validateAllowedIps(input: string[]): { ok: true; ips: string[] } | { ok: false } {
  const ips = [...new Set(input.map(s => s.trim()).filter(Boolean))];
  if (ips.length > MAX_ALLOWED_IPS || !ips.every(isValidRule)) return { ok: false };
  return { ok: true, ips };
}

/** No rules = from anywhere. An address that cannot be told never matches a rule. */
export const ipAllowed = (ip: string, rules: string[]) => rules.length === 0 || (ip !== 'unknown' && matchesAny(ip, rules));

export function kindFromPath(pathname: string): string | null {
  const m = /^\/api\/token\/([^/]+)/.exec(pathname);
  return m ? m[1] : null;
}
```

- [ ] **Step 4: 通ることを確かめる**

Run: `npx vitest run tests/unit/api-token.test.ts`
Expected: PASS（全件）。

- [ ] **Step 5: コミット**

```bash
git add src/lib/api-token-kinds.ts src/lib/api-token.ts tests/unit/api-token.test.ts
git commit -m "APIトークンの形・失効・接続元の判定（純粋関数）

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: テーブルと、DB を使うトークンの処理

**Files:**
- Modify: `prisma/schema.prisma`（`model users` に関係を1行。ファイルの末尾に `model api_tokens`）
- Create: `prisma/migrations/20261201100000_api_tokens/migration.sql`
- Create: `src/lib/api-token-server.ts`

**Interfaces:**
- Consumes: Task 1 のすべて。`prisma` from `@/lib/db`。`getClientIp` from `@/lib/rate-limit`。`getActor`, `type Actor` from `@/lib/work-auth`。
- Produces:
  - `type TokenFailure = { status: 401 | 403; error: 'unauthorized' | 'invalid_token' | 'wrong_kind' | 'ip_not_allowed'; reason?: 'expired' }`
  - `type TokenCaller = { tokenId: string; userId: string; lastUsedAt: Date | null }`
  - `checkApiToken(authorization: string | null, pathKind: string, ip: string, now?): Promise<({ ok: true } & TokenCaller) | ({ ok: false } & TokenFailure)>`
  - `touchApiToken(c: { tokenId: string; lastUsedAt: Date | null }, now?): Promise<void>`
  - `tokenFailureResponse(f: TokenFailure): NextResponse`
  - `tokenActor(req: NextRequest, kind: ApiTokenKind): Promise<{ actor: Actor; via: TokenVia } | NextResponse>`
  - `type TokenView = { id; kind; name; prefix; allowed_ips; created_at; last_used_at; expires_at; status }`（日時は ISO 文字列）
  - `issueApiToken(userId, { kind, name, allowed_ips }, now?): Promise<{ ok: true; token: string; item: TokenView } | { ok: false; error: 'too_many_tokens' }>`
  - `listApiTokens(userId, now?): Promise<TokenView[]>`
  - `revokeApiToken(userId, id, now?): Promise<{ kind: string; name: string } | null>`

- [ ] **Step 1: スキーマを足す**

`prisma/schema.prisma` の `model users { … }` の中の関係の並びに、次の1行を足す:

```prisma
  api_tokens                 api_tokens[]
```

ファイルの末尾に、次を足す:

```prisma
// API tokens a person issues on the profile screen (docs/36). Only the SHA-256 is kept; a token expires after 7 days without use.
model api_tokens {
  id           String    @id @default(cuid())
  user_id      String
  kind         String
  name         String
  token_hash   String    @unique
  prefix       String
  allowed_ips  String[]  @default([])
  created_at   DateTime  @default(now())
  last_used_at DateTime?
  revoked_at   DateTime?
  user         users     @relation(fields: [user_id], references: [id], onDelete: Cascade)

  @@index([user_id, kind])
}
```

- [ ] **Step 2: 移行の SQL を書く**

`prisma/migrations/20261201100000_api_tokens/migration.sql`:

```sql
-- API tokens issued on the profile screen (docs/36_api_tokens.md)
CREATE TABLE IF NOT EXISTS "api_tokens" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "allowed_ips" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_used_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  CONSTRAINT "api_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "api_tokens_token_hash_key" ON "api_tokens"("token_hash");
CREATE INDEX IF NOT EXISTS "api_tokens_user_id_kind_idx" ON "api_tokens"("user_id", "kind");
DO $$ BEGIN
  ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
```

- [ ] **Step 3: スキーマと SQL が合っているか確かめる**

Run: `npx prisma validate && npx prisma generate`
Expected: `The schema at prisma/schema.prisma is valid` が出て、クライアントが生成される。

Run（e2e 用の使い捨ての Postgres を起動する。メモリ e2e-local-setup の手順）:

```bash
docker run -d --rm --name e2e-tmp-pg -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=postgres -e POSTGRES_DB=webmail_e2e -p 127.0.0.1:5440:5432 postgres:16
DATABASE_URL='postgresql://postgres@localhost:5440/webmail_e2e?schema=public' npx prisma migrate deploy
DATABASE_URL='postgresql://postgres@localhost:5440/webmail_e2e?schema=public' npx prisma migrate diff --from-url 'postgresql://postgres@localhost:5440/webmail_e2e?schema=public' --to-schema-datamodel prisma/schema.prisma --script
```

Expected: `migrate deploy` が `20261201100000_api_tokens` を流す。`migrate diff` は `api_tokens` について何も出さない。ほかのテーブルの差分は、もともとあるものなら気にしない。

- [ ] **Step 4: DB を使う処理を書く**

`src/lib/api-token-server.ts`:

```ts
// API tokens: checking a request's token, recording its use, and issuing / listing / revoking them (see api-token.ts for the pure parts).
import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { getClientIp } from '@/lib/rate-limit';
import { getActor, type Actor } from '@/lib/work-auth';
import type { ApiTokenKind } from '@/lib/api-token-kinds';
import {
  MAX_TOKENS_PER_KIND, PURGE_AFTER_MS, type TokenVia, generateToken, hashToken, ipAllowed, isExpired, parseBearer,
  shouldTouch, tokenExpiresAt, tokenStatus,
} from '@/lib/api-token';

export type TokenFailure = { status: 401 | 403; error: 'unauthorized' | 'invalid_token' | 'wrong_kind' | 'ip_not_allowed'; reason?: 'expired' };
export type TokenCaller = { tokenId: string; userId: string; lastUsedAt: Date | null };
export type TokenCheck = ({ ok: true } & TokenCaller) | ({ ok: false } & TokenFailure);

/** Is this the token of a live person, of the kind the path is for, from an address it allows? Nothing is written here. */
export async function checkApiToken(authorization: string | null, pathKind: string, ip: string, now = new Date()): Promise<TokenCheck> {
  const token = parseBearer(authorization);
  if (!token) return { ok: false, status: 401, error: 'unauthorized' };
  const row = await prisma.api_tokens.findUnique({
    where: { token_hash: hashToken(token) },
    select: { id: true, user_id: true, kind: true, allowed_ips: true, created_at: true, last_used_at: true, revoked_at: true, user: { select: { locked_at: true } } },
  });
  if (!row || row.revoked_at || row.user.locked_at) return { ok: false, status: 401, error: 'invalid_token' };
  if (isExpired(row, now)) return { ok: false, status: 401, error: 'invalid_token', reason: 'expired' };
  if (row.kind !== pathKind) return { ok: false, status: 403, error: 'wrong_kind' };
  if (!ipAllowed(ip, row.allowed_ips)) return { ok: false, status: 403, error: 'ip_not_allowed' };
  return { ok: true, tokenId: row.id, userId: row.user_id, lastUsedAt: row.last_used_at };
}

/** Called only after every check passed, so an expired or refused token is never brought back to life. */
export async function touchApiToken(c: { tokenId: string; lastUsedAt: Date | null }, now = new Date()): Promise<void> {
  if (!shouldTouch(c.lastUsedAt, now)) return;
  await prisma.api_tokens.updateMany({ where: { id: c.tokenId, revoked_at: null }, data: { last_used_at: now } });
}

export const tokenFailureResponse = (f: TokenFailure) => NextResponse.json(
  { error: f.error, ...(f.reason ? { reason: f.reason } : {}) },
  { status: f.status, headers: { 'Cache-Control': 'no-store', ...(f.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) } },
);

/** For a /api/token/<kind>/ route: checks the token again (the proxy already did; a route must not depend on that alone) and loads the person. */
export async function tokenActor(req: NextRequest, kind: ApiTokenKind): Promise<{ actor: Actor; via: TokenVia } | NextResponse> {
  const c = await checkApiToken(req.headers.get('authorization'), kind, getClientIp(req));
  if (!c.ok) return tokenFailureResponse(c);
  const actor = await getActor(c.userId);
  if (!actor) return tokenFailureResponse({ status: 401, error: 'invalid_token' });
  return { actor, via: { via: 'api_token', token_id: c.tokenId } };
}

type Row = { id: string; kind: string; name: string; prefix: string; allowed_ips: string[]; created_at: Date; last_used_at: Date | null; revoked_at: Date | null };
export type TokenView = {
  id: string; kind: string; name: string; prefix: string; allowed_ips: string[];
  created_at: string; last_used_at: string | null; expires_at: string; status: 'active' | 'expired' | 'revoked';
};

const view = (t: Row, now: Date): TokenView => ({
  id: t.id, kind: t.kind, name: t.name, prefix: t.prefix, allowed_ips: t.allowed_ips,
  created_at: t.created_at.toISOString(), last_used_at: t.last_used_at?.toISOString() ?? null,
  expires_at: tokenExpiresAt(t).toISOString(), status: tokenStatus(t, now),
});

export async function issueApiToken(
  userId: string, input: { kind: ApiTokenKind; name: string; allowed_ips: string[] }, now = new Date(),
): Promise<{ ok: true; token: string; item: TokenView } | { ok: false; error: 'too_many_tokens' }> {
  const open = await prisma.api_tokens.findMany({ where: { user_id: userId, kind: input.kind, revoked_at: null }, select: { created_at: true, last_used_at: true } });
  if (open.filter(t => !isExpired(t, now)).length >= MAX_TOKENS_PER_KIND) return { ok: false, error: 'too_many_tokens' };
  const g = generateToken(input.kind);
  const row = await prisma.api_tokens.create({
    data: { user_id: userId, kind: input.kind, name: input.name, token_hash: g.hash, prefix: g.prefix, allowed_ips: input.allowed_ips, created_at: now },
  });
  return { ok: true, token: g.token, item: view(row, now) };
}

/** The person's tokens, newest first. Rows expired or revoked more than 30 days ago are deleted on the way (there is no cleanup job). */
export async function listApiTokens(userId: string, now = new Date()): Promise<TokenView[]> {
  const rows = await prisma.api_tokens.findMany({ where: { user_id: userId }, orderBy: { created_at: 'desc' } });
  const cutoff = now.getTime() - PURGE_AFTER_MS;
  const ended = (t: Row) => (t.revoked_at ?? (isExpired(t, now) ? tokenExpiresAt(t) : null))?.getTime();
  const stale = rows.filter(t => { const e = ended(t); return e !== undefined && e < cutoff; });
  if (stale.length > 0) await prisma.api_tokens.deleteMany({ where: { user_id: userId, id: { in: stale.map(t => t.id) } } });
  return rows.filter(t => !stale.includes(t)).map(t => view(t, now));
}

/** Revokes one of the person's own tokens. null = no such token of theirs. Revoking twice keeps the first time. */
export async function revokeApiToken(userId: string, id: string, now = new Date()): Promise<{ kind: string; name: string } | null> {
  const row = await prisma.api_tokens.findFirst({ where: { id, user_id: userId }, select: { kind: true, name: true, revoked_at: true } });
  if (!row) return null;
  if (!row.revoked_at) await prisma.api_tokens.update({ where: { id }, data: { revoked_at: now } });
  return { kind: row.kind, name: row.name };
}
```

- [ ] **Step 5: 型を確かめる**

Run: `npm run typecheck`
Expected: エラーなし。

- [ ] **Step 6: コミット**

```bash
git add prisma/schema.prisma prisma/migrations/20261201100000_api_tokens src/lib/api-token-server.ts
git commit -m "APIトークンのテーブルと、照合・発行・一覧・取り消し

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: トークンを管理するAPI（プロフィールから呼ぶ）

**Files:**
- Create: `src/app/api/profile/api-tokens/route.ts`
- Create: `src/app/api/profile/api-tokens/[id]/route.ts`

**Interfaces:**
- Consumes: `issueApiToken`, `listApiTokens`, `revokeApiToken`（Task 2）。`isApiTokenKind`, `validateAllowedIps`（Task 1）。`recentAuthOrResponse` from `@/lib/reauth`。`logAudit` from `@/lib/audit`。
- Produces:
  - `GET /api/profile/api-tokens` は `{ items: TokenView[] }` を返す。
  - `POST /api/profile/api-tokens` の本文は `{ kind, name, allowed_ips? }`。成功すると 201 で `{ token, item }` を返す。
  - `DELETE /api/profile/api-tokens/:id` は `{ ok: true }`、または 404 `not_found` を返す。

- [ ] **Step 1: 一覧と発行を書く**

`src/app/api/profile/api-tokens/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, requireAuth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { recentAuthOrResponse } from '@/lib/reauth';
import { isApiTokenKind } from '@/lib/api-token-kinds';
import { validateAllowedIps } from '@/lib/api-token';
import { issueApiToken, listApiTokens } from '@/lib/api-token-server';

const schema = z.object({
  kind: z.string().refine(isApiTokenKind),
  name: z.string().trim().min(1).max(50),
  allowed_ips: z.array(z.string().max(64)).max(50).default([]),
});

// GET /api/profile/api-tokens - the caller's own tokens (never the token itself: only its first characters)
export async function GET() {
  const session = await getSession();
  requireAuth(session);
  return NextResponse.json({ items: await listApiTokens(session.userId) }, { headers: { 'Cache-Control': 'no-store' } });
}

// POST /api/profile/api-tokens - issue a token. The token is in this answer only. Needs a recent password (the screen asks for it).
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const ips = validateAllowedIps(parsed.data.allowed_ips);
  if (!ips.ok) return NextResponse.json({ error: 'invalid_allowed_ips' }, { status: 400 });
  const stale = await recentAuthOrResponse();
  if (stale) return stale;

  const kind = parsed.data.kind as Parameters<typeof issueApiToken>[1]['kind'];
  const r = await issueApiToken(session.userId, { kind, name: parsed.data.name, allowed_ips: ips.ips });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
  await logAudit({
    actorUserId: session.userId, actionType: 'api_token_create', targetType: 'api_tokens', targetId: r.item.id,
    metadata: { kind: r.item.kind, name: r.item.name, prefix: r.item.prefix, allowed_ips: r.item.allowed_ips },
  });
  return NextResponse.json({ token: r.token, item: r.item }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
```

- [ ] **Step 2: 取り消しを書く**

`src/app/api/profile/api-tokens/[id]/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { revokeApiToken } from '@/lib/api-token-server';

// DELETE /api/profile/api-tokens/:id - revoke one of the caller's own tokens (no password needed: revoking only takes power away)
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const r = await revokeApiToken(session.userId, id);
  if (!r) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  await logAudit({ actorUserId: session.userId, actionType: 'api_token_revoke', targetType: 'api_tokens', targetId: id, metadata: r });
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 3: 型を確かめる**

Run: `npm run typecheck`
Expected: エラーなし。

これらのルートの動きは、Task 8 の e2e で確かめる。

- [ ] **Step 4: コミット**

```bash
git add src/app/api/profile/api-tokens
git commit -m "プロフィールからAPIトークンを発行・一覧・取り消しするAPI

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: 入口（proxy）のトークンの通り道

**Files:**
- Modify: `src/lib/rate-limit.ts`（`resetRateLimit` の後に関数を1つ足す）
- Modify: `src/proxy.ts`（import を足す。`proxy()` の前に `tokenGate` を足す。`proxy()` の `const ip = …` の直後に分岐を1行足す）

**Interfaces:**
- Consumes: `checkApiToken`, `touchApiToken`, `tokenFailureResponse`（Task 2）。`kindFromPath`（Task 1）。`checkRateLimit`。`isIpBlocked`。`recordSecurityEvent`。
- Produces:
  - `isOverLimit(key: string, limit: number): boolean`
  - `/api/token/*` に来たリクエストは、トークンが正しければ Cookie を外して先へ進む。正しくなければ、JSON のエラーを返す。

- [ ] **Step 1: 数えずに上限を確かめる関数を足す**

`src/lib/rate-limit.ts` の `resetRateLimit` の後に、次を足す:

```ts
/** True when `key` has already used up `limit` in its current window. Unlike checkRateLimit, this does not count a request. */
export function isOverLimit(key: string, limit: number): boolean {
  const e = store.get(key);
  return !!e && Date.now() <= e.resetAt && e.count >= limit;
}
```

- [ ] **Step 2: proxy に通り道を足す**

`src/proxy.ts` の import に、次を足す:

```ts
import { checkRateLimit, isOverLimit } from '@/lib/rate-limit';
import { kindFromPath } from '@/lib/api-token';
import { checkApiToken, tokenFailureResponse, touchApiToken } from '@/lib/api-token-server';
```

`export async function proxy` の直前に、次を足す:

```ts
/** /api/token/<kind>/...: called by a person's AI agent or script with `Authorization: Bearer <token>` (docs/36), never by a browser session.
 *  It skips what is made for browsers and people (the allowed-networks rule, the origin check, the robot check, sweep detection, sessions).
 *  Blocked addresses and lockdown still apply. No address is ever blocked or given a strike from here: cloud agents share their addresses. */
const isTokenPath = (p: string) => p === '/api/token' || p.startsWith('/api/token/');
const TOKEN_FAIL_LIMIT = 20;   // wrong / expired / refused tokens per address and minute
const TOKEN_CALL_LIMIT = 60;   // calls per token and minute
const tooManyTokenCalls = (sec: number) =>
  NextResponse.json({ error: 'too_many_requests' }, { status: 429, headers: { 'Retry-After': String(Math.max(1, sec)), 'Cache-Control': 'no-store' } });

async function tokenGate(req: NextRequest, ip: string): Promise<NextResponse> {
  if (ip === 'unknown') return unknownAddress(req);
  if (await isIpBlocked(ip)) return denied(req, 403, 'access_denied');
  const failKey = `api-token-fail:${ip}`;
  if (isOverLimit(failKey, TOKEN_FAIL_LIMIT)) return tooManyTokenCalls(60);

  const c = await checkApiToken(req.headers.get('authorization'), kindFromPath(req.nextUrl.pathname) ?? '', ip);
  if (!c.ok) {
    const r = checkRateLimit(failKey, TOKEN_FAIL_LIMIT, 60_000);
    if (r.remaining === 0) await recordSecurityEvent({ type: 'api_token_failures', severity: 'warn', ip, detail: { path: req.nextUrl.pathname, error: c.error } });
    return tokenFailureResponse(c);
  }
  const r = checkRateLimit(`api-token:${c.tokenId}`, TOKEN_CALL_LIMIT, 60_000);
  if (!r.allowed) return tooManyTokenCalls(r.retryAfterSec);
  await touchApiToken(c);

  // the route sees no cookie: a token call must never act as a browser session, even when the caller sent one
  const headers = new Headers(req.headers);
  headers.delete('cookie');
  return NextResponse.next({ request: { headers } });
}
```

`proxy()` の中で、`const ip = clientIpFrom(name => req.headers.get(name));` の直後に、次を足す:

```ts
  if (isTokenPath(pathname)) return tokenGate(req, ip);
```

- [ ] **Step 3: 型と既存の単体テストを確かめる**

Run: `npm run typecheck && npx vitest run tests/unit/api-token.test.ts tests/unit/bot-guard.test.ts tests/unit/cron-auth.test.ts`
Expected: エラーなし。PASS。

通り道の動きは、Task 8 の e2e で確かめる。

- [ ] **Step 4: コミット**

```bash
git add src/lib/rate-limit.ts src/proxy.ts
git commit -m "入口に /api/token/ の通り道を足す（Bearer だけで通す。Cookie は渡さない。アドレスはブロックしない）

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 経費のルールを `expense-actions.ts` に切り出す（挙動は変えない）

**Files:**
- Create: `src/lib/expense-actions.ts`
- Modify: `src/app/api/expenses/route.ts`（`include`、`serialize`、`fieldsSchema`、`POST` の中身を移す）
- Modify: `src/app/api/expenses/[id]/route.ts`（`PATCH` と `DELETE` の中身を移す）
- Modify: `src/app/api/expenses/[id]/review/route.ts`（`POST` の中身を移す）
- Modify: `src/app/api/approvals/route.ts`（経費の部分を `reviewableExpenses` に替える）

**Interfaces:**
- Consumes: 既存の lib（`work-auth`、`org-server`、`expense`、`mileage-server`、`trip-server`、`attachment-storage`、`work-notify`、`pay-schedule-server`、`transit`、`mileage`、`audit`）。`type TokenVia`（Task 1）。
- Produces:
  - `type ActionResult<T = unknown> = { ok: true; status: number; body: T } | { ok: false; status: number; error: string }`
  - `toResponse(r: ActionResult): NextResponse`
  - `claimInclude`, `serializeClaim(c, schedules)`
  - `createClaim(actor: Actor, fd: FormData, via?: TokenVia): Promise<ActionResult<{ id: string }>>`
  - `updateOwnClaim(userId: string, id: string, input: unknown, via?: TokenVia): Promise<ActionResult<{ ok: true }>>`
  - `deleteClaim(actor: Actor, id: string, opts?: { ownOnly?: boolean; via?: TokenVia }): Promise<ActionResult<{ ok: true }>>`
  - `reviewClaim(actor: Actor, id: string, input: unknown, via?: TokenVia): Promise<ActionResult<{ ok: true }>>`
  - `reviewableExpenses(actor: Actor): Promise<ReviewableExpense[] | null>`（null は、承認できない人）
  - `listOwnClaims(actor: Actor, month: string | null): Promise<ActionResult<{ items: unknown[] }>>`
  - `getOwnClaim(actor: Actor, id: string): Promise<ActionResult<{ item: unknown }>>`

- [ ] **Step 1: 切り出す前の基準を取る**

このタスクは、新しい機能のない作り替え（リファクタリング）。既存の e2e を、作り替える前と後で流して比べる。

Run（メモリ e2e-local-setup の一時設定 `playwright.tmp.config.ts` を使う。ないときは、メモリの手順で作る）:

```bash
rm -rf .next/dev
E2E_DATABASE_URL='postgresql://postgres@localhost:5440/webmail_e2e?schema=public' npx playwright test -c playwright.tmp.config.ts e2e/expenses.spec.ts e2e/executive-approval.spec.ts e2e/unit-designations.spec.ts e2e/mileage.spec.ts e2e/transit.spec.ts --project=desktop 2>&1 | tail -15
```

Expected: 結果（通った数と落ちた数、落ちたテストの名前）を書き留める。プロジェクト名が `desktop` でなければ、`playwright.config.ts` の `projects` の名前に合わせる。

- [ ] **Step 2: `src/lib/expense-actions.ts` を書く**

```ts
// The rules of expense claims, shared by the screen's routes (/api/expenses/...) and the API-token routes (/api/token/expenses/...).
// Each function takes the person acting and returns what to answer; the routes only turn that into a response.
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { type Actor, isAdmin, isFinance } from '@/lib/work-auth';
import { saveUploadedFiles, deleteStoredFiles } from '@/lib/attachment-storage';
import { MAX_ATTACHMENT_BYTES } from '@/lib/attachment-limits';
import { isValidDateString, isValidMonth, monthRange, toDbDate } from '@/lib/work';
import { notifyExpenseReviewed, notifyExpenseSubmitted } from '@/lib/work-notify';
import { checkTripLink } from '@/lib/trip-server';
import { EXPENSE_CATEGORIES, MAX_AMOUNT, MAX_RECEIPTS, MILEAGE_CATEGORY, isEditable, isReceiptType } from '@/lib/expense';
import { homeAddressOf, isMileageError, resolveMileage } from '@/lib/mileage-server';
import { loadSchedules, planOf } from '@/lib/pay-schedule-server';
import { googleTransitLink, yahooTransitLink } from '@/lib/transit';
import { MAX_ADDRESS_LENGTH, mapsLink, metersToKm } from '@/lib/mileage';
import { approverIdsFor, canReviewRequest, loadReviewCtx, menuAccessOf, resolveUnit } from '@/lib/org-server';
import type { TokenVia } from '@/lib/api-token';

export type ActionResult<T = unknown> = { ok: true; status: number; body: T } | { ok: false; status: number; error: string };
const done = <T>(body: T, status = 200): ActionResult<T> => ({ ok: true, status, body });
const fail = (status: number, error: string): ActionResult<never> => ({ ok: false, status, error });
export const toResponse = (r: ActionResult) => r.ok ? NextResponse.json(r.body, { status: r.status }) : NextResponse.json({ error: r.error }, { status: r.status });
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export const claimInclude = {
  user: { select: { id: true, name: true, worker_type: true, home_address: true } },
  reviewer: { select: { name: true } },
  payslip: { select: { id: true, pay_month: true, title: true, status: true } },
  trip: { select: { id: true, destination: true, start_date: true, end_date: true } },
  unit: { select: { id: true, name: true } },
  receipts: { select: { id: true, filename: true, content_type: true, size: true }, orderBy: { created_at: 'asc' as const } },
};
```

このあと、同じファイルに次の順で書く。

**(a) `serializeClaim`。** `src/app/api/expenses/route.ts` の `function serialize(c: any, schedules: …) { … }` を、中身はそのままに、名前だけ変えて移す。宣言は次の形になる:

```ts
export function serializeClaim(c: any, schedules: Awaited<ReturnType<typeof loadSchedules>>['schedules']) {
  // (src/app/api/expenses/route.ts の serialize の本体を、1文字も変えずにここへ)
}
```

**(b) 申請。** `fieldsSchema` と `POST` の本体を移す。`return NextResponse.json({ error: X }, { status: N })` は、すべて `return fail(N, X)` に替える。

```ts
const createSchema = z.object({
  expense_date: z.string().refine(isValidDateString),
  category: z.enum(EXPENSE_CATEGORIES),
  title: z.string().trim().min(1).max(200),
  amount: z.coerce.number().int().min(1).max(MAX_AMOUNT).optional(),
  payment_method: z.enum(['personal', 'company']),
  description: z.string().trim().max(2000).optional(),
  trip_id: z.string().min(1).optional(),
  unit_id: z.string().min(1).optional(),
  destination: z.string().trim().min(1).max(MAX_ADDRESS_LENGTH).optional(),
  origin: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(),
  transit_from: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(),
  transit_to: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(),
  transit_summary: z.string().trim().max(500).optional(),
  manual_one_way_km: z.coerce.number().positive().max(1000).optional(),
});
const CREATE_FIELDS = ['expense_date', 'category', 'title', 'amount', 'payment_method', 'description', 'trip_id', 'unit_id', 'destination', 'origin', 'manual_one_way_km', 'transit_from', 'transit_to', 'transit_summary'] as const;

/** A new claim from a multipart form (fields + `file` receipts). */
export async function createClaim(actor: Actor, fd: FormData, via?: TokenVia): Promise<ActionResult<{ id: string }>> {
  const parsed = createSchema.safeParse(Object.fromEntries(CREATE_FIELDS.map(k => [k, fd.get(k) || undefined])));
  if (!parsed.success) return fail(400, 'invalid_body');
  const files = fd.getAll('file').filter(f => f instanceof File && (f as File).size > 0) as File[];
  if (files.length > MAX_RECEIPTS) return fail(400, 'too_many_files');
  if (files.some(f => f.size > MAX_ATTACHMENT_BYTES)) return fail(400, 'file_too_large');
  if (files.some(f => !isReceiptType(f.type))) return fail(400, 'invalid_file_type');

  const d = parsed.data;
  let mileage: Awaited<ReturnType<typeof resolveMileage>> | null = null;
  if (d.category === MILEAGE_CATEGORY) {
    if (!d.destination) return fail(400, 'invalid_body');
    mileage = await resolveMileage(actor.id, { destination: d.destination, origin: d.origin, manual_one_way_km: d.manual_one_way_km });
    if (isMileageError(mileage)) return fail(mileage.status, mileage.error);
  } else if (d.amount === undefined) {
    return fail(400, 'invalid_body');
  }
  if (d.trip_id && !(await checkTripLink(actor.id, d.trip_id))) return fail(400, 'invalid_trip');
  const unit = await resolveUnit(actor.id, d.unit_id);
  if (!unit.ok) return fail(400, unit.error);
  const saved = await saveUploadedFiles(files);
  try {
    const row = await prisma.expense_claims.create({
      data: {
        user_id: actor.id, expense_date: toDbDate(d.expense_date), category: d.category, title: d.title,
        amount: mileage ? mileage.amount : d.amount!, payment_method: mileage ? 'personal' : d.payment_method, description: d.description || null, trip_id: d.trip_id ?? null, unit_id: unit.unit_id,
        ...(d.category === '交通費' && (d.transit_from || d.transit_to) ? { transit_from: d.transit_from || null, transit_to: d.transit_to || null, transit_summary: d.transit_summary || null } : {}),
        ...(mileage ? { mileage_origin: mileage.origin, mileage_destination: mileage.destination, mileage_distance_m: mileage.distance_m, mileage_rate: mileage.rate, mileage_source: mileage.source } : {}),
        receipts: { create: saved },
      },
    });
    if (via) await logAudit({ actorUserId: actor.id, actionType: 'expense_create', targetType: 'expense_claims', targetId: row.id, metadata: { amount: row.amount, ...via } });
    void notifyExpenseSubmitted(row.id);
    return done({ id: row.id }, 201);
  } catch (e) {
    await deleteStoredFiles(saved.map(s => s.storage_key));
    throw e;
  }
}
```

注意: `isMileageError(mileage)` が true のとき、`mileage.status` と `mileage.error` は元のルートと同じ値で返す。`mileage.status` の型が `number` でなければ、`Number(mileage.status)` にせず、元の型のまま `fail` の引数の型を広げて合わせる。

**(c) 修正。** `[id]/route.ts` の `schema` と `PATCH` の本体を移す。`session.userId` は `userId` に替える。

```ts
const updateSchema = z.object({
  expense_date: z.string().refine(isValidDateString),
  category: z.enum(EXPENSE_CATEGORIES),
  title: z.string().trim().min(1).max(200),
  amount: z.number().int().min(1).max(MAX_AMOUNT).optional(),
  payment_method: z.enum(['personal', 'company']),
  description: z.string().trim().max(2000).nullable().optional(),
  trip_id: z.string().min(1).nullable().optional(),
  unit_id: z.string().min(1).optional(),
  destination: z.string().trim().min(1).max(MAX_ADDRESS_LENGTH).optional(),
  origin: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(),
  transit_from: z.string().trim().max(MAX_ADDRESS_LENGTH).nullable().optional(),
  transit_to: z.string().trim().max(MAX_ADDRESS_LENGTH).nullable().optional(),
  transit_summary: z.string().trim().max(500).nullable().optional(),
  manual_one_way_km: z.number().positive().max(1000).optional(),
});

/** The claimant edits a pending or rejected claim (editing a rejected one resubmits it). */
export async function updateOwnClaim(userId: string, id: string, input: unknown, via?: TokenVia): Promise<ActionResult<{ ok: true }>> {
  const claim = await prisma.expense_claims.findUnique({ where: { id } });
  if (!claim) return fail(404, 'not_found');
  if (claim.user_id !== userId) return via ? fail(404, 'not_found') : fail(403, 'forbidden');
  if (!isEditable(claim)) return fail(409, 'not_editable');
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return fail(400, 'invalid_body');
  const d = parsed.data;
  if (d.trip_id && d.trip_id !== claim.trip_id && !(await checkTripLink(userId, d.trip_id))) return fail(400, 'invalid_trip');
  const unit = await resolveUnit(userId, d.unit_id ?? claim.unit_id);
  if (!unit.ok) return fail(400, unit.error);
  let mileage: Record<string, unknown> = { mileage_origin: null, mileage_destination: null, mileage_distance_m: null, mileage_rate: null, mileage_source: null };
  let amount = d.amount;
  let paymentMethod: string = d.payment_method;
  if (d.category === MILEAGE_CATEGORY) {
    if (!d.destination) return fail(400, 'invalid_body');
    paymentMethod = 'personal';
    const unchanged = claim.category === MILEAGE_CATEGORY && claim.mileage_destination === d.destination.trim() && d.manual_one_way_km === undefined
      && claim.mileage_origin === (d.origin?.trim() || (await homeAddressOf(userId)));
    if (unchanged) {
      amount = claim.amount;
      mileage = {};
    } else {
      const r = await resolveMileage(userId, { destination: d.destination, origin: d.origin, manual_one_way_km: d.manual_one_way_km });
      if (isMileageError(r)) return fail(r.status, r.error);
      amount = r.amount;
      mileage = { mileage_origin: r.origin, mileage_destination: r.destination, mileage_distance_m: r.distance_m, mileage_rate: r.rate, mileage_source: r.source };
    }
  } else if (amount === undefined) {
    return fail(400, 'invalid_body');
  }
  await prisma.expense_claims.update({
    where: { id },
    data: {
      expense_date: toDbDate(d.expense_date), category: d.category, title: d.title, amount,
      payment_method: paymentMethod, description: d.description || null, ...mileage,
      ...(d.category !== '交通費' ? { transit_from: null, transit_to: null, transit_summary: null }
        : { ...(d.transit_from !== undefined ? { transit_from: d.transit_from || null } : {}), ...(d.transit_to !== undefined ? { transit_to: d.transit_to || null } : {}), ...(d.transit_summary !== undefined ? { transit_summary: d.transit_summary || null } : {}) }),
      ...(d.trip_id !== undefined ? { trip_id: d.trip_id } : {}),
      unit_id: unit.unit_id,
      status: 'pending', reviewed_by_id: null, reviewed_at: null, review_comment: null,
    },
  });
  if (via) await logAudit({ actorUserId: userId, actionType: 'expense_update', targetType: 'expense_claims', targetId: id, metadata: { amount, ...via } });
  if (claim.status === 'rejected') void notifyExpenseSubmitted(id, true);
  return done({ ok: true as const });
}
```

**(d) 取り下げ。**

```ts
/** The claimant withdraws a pending/rejected claim; 経理 can delete any unpaid one from the screen. `ownOnly` (tokens): another's claim is 404. */
export async function deleteClaim(actor: Actor, id: string, opts: { ownOnly?: boolean; via?: TokenVia } = {}): Promise<ActionResult<{ ok: true }>> {
  const claim = await prisma.expense_claims.findUnique({ where: { id }, include: { receipts: true } });
  if (!claim) return fail(404, 'not_found');
  const own = claim.user_id === actor.id;
  if (!own && opts.ownOnly) return fail(404, 'not_found');
  if (!own && !isFinance(actor)) return fail(403, 'forbidden');
  if (claim.batch_id && claim.status !== 'paid') return fail(409, 'in_batch');
  if (claim.status === 'paid' || (own && !isEditable(claim))) return fail(409, 'not_deletable');
  await prisma.expense_claims.delete({ where: { id } });
  await deleteStoredFiles(claim.receipts.map(r => r.storage_key));
  if (opts.via) await logAudit({ actorUserId: actor.id, actionType: 'expense_withdraw', targetType: 'expense_claims', targetId: id, metadata: { amount: claim.amount, ...opts.via } });
  return done({ ok: true as const });
}
```

注意: 元の `DELETE` は、`actor` も `claim` もないときに 404 を返していた。ルート側で `actor` がないときは 404 `not_found` を返すので、挙動は同じになる（Step 3 を参照）。

**(e) 承認と却下。**

```ts
const reviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(1000).optional(),
});

/** Approve or reject a pending claim (admins, or approvers of the 部署 the claim is for). With more than one admin, nobody approves their own claim. */
export async function reviewClaim(actor: Actor, id: string, input: unknown, via?: TokenVia): Promise<ActionResult<{ ok: true }>> {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return fail(400, 'invalid_body');
  const { action, comment } = parsed.data;
  if (action === 'reject' && !comment) return fail(400, 'comment_required');

  const claim = await prisma.expense_claims.findUnique({ where: { id } });
  if (!claim) return fail(404, 'not_found');
  if (!(await canReviewRequest(actor, claim))) return fail(403, 'forbidden');
  if (claim.status !== 'pending') return fail(409, 'not_pending');
  if (claim.user_id === actor.id && (await prisma.users.count({ where: { role: 'admin' } })) > 1) return fail(403, 'self_approval');

  const res = await prisma.expense_claims.updateMany({
    where: { id, status: 'pending' },
    data: { status: action === 'approve' ? 'approved' : 'rejected', reviewed_by_id: actor.id, reviewed_at: new Date(), review_comment: comment || null },
  });
  if (res.count === 0) return fail(409, 'not_pending');
  await logAudit({
    actorUserId: actor.id, actionType: `expense_${action}`, targetType: 'expense_claims', targetId: id,
    metadata: { user_id: claim.user_id, amount: claim.amount, ...via },
  });
  void notifyExpenseReviewed(id, action);
  return done({ ok: true as const });
}
```

**(f) 承認できる一覧。** `src/app/api/approvals/route.ts` の経費の部分と同じ判定にする。

```ts
export type ReviewableExpense = {
  id: string; user: { id: string; name: string }; unit: { id: string; name: string } | null; receipts: { id: string; filename: string }[];
  title: string; category: string; amount: number; payment_method: string; expense_date: string;
};

/** Pending claims waiting for this person's decision; null when they approve nothing (see /api/approvals). */
export async function reviewableExpenses(actor: Actor): Promise<ReviewableExpense[] | null> {
  const admin = isAdmin(actor);
  if (!admin && !(await menuAccessOf(actor)).can_approve) return null;
  const ctx = admin ? null : await loadReviewCtx();
  const rows = await prisma.expense_claims.findMany({
    where: { status: 'pending', ...(admin ? {} : { user_id: { not: actor.id } }) },
    orderBy: { created_at: 'asc' }, take: 500,
    include: { user: { select: { id: true, name: true } }, unit: { select: { id: true, name: true } }, receipts: { select: { id: true, filename: true }, orderBy: { created_at: 'asc' } } },
  });
  return rows.filter(c => !ctx || approverIdsFor(ctx, c.user_id, c.unit_id).has(actor.id)).slice(0, 200)
    .map(c => ({ id: c.id, user: c.user, unit: c.unit, receipts: c.receipts, title: c.title, category: c.category, amount: c.amount, payment_method: c.payment_method, expense_date: ymd(c.expense_date) }));
}
```

**(g) 自分の分の一覧と詳細**（トークンのルートが使う）。

```ts
export async function listOwnClaims(actor: Actor, month: string | null): Promise<ActionResult<{ items: unknown[] }>> {
  if (month && !isValidMonth(month)) return fail(400, 'invalid_query');
  const where: Record<string, unknown> = { user_id: actor.id };
  if (month) { const { start, end } = monthRange(month); where.expense_date = { gte: start, lt: end }; }
  const [rows, { schedules }] = await Promise.all([
    prisma.expense_claims.findMany({ where, include: claimInclude, orderBy: [{ expense_date: 'desc' }, { created_at: 'desc' }], take: 500 }),
    loadSchedules(),
  ]);
  return done({ items: rows.map(c => serializeClaim(c, schedules)) });
}

export async function getOwnClaim(actor: Actor, id: string): Promise<ActionResult<{ item: unknown }>> {
  const [row, { schedules }] = await Promise.all([
    prisma.expense_claims.findFirst({ where: { id, user_id: actor.id }, include: claimInclude }),
    loadSchedules(),
  ]);
  if (!row) return fail(404, 'not_found');
  return done({ item: serializeClaim(row, schedules) });
}
```

- [ ] **Step 3: 既存のルートを、関数を呼ぶ形に替える**

`src/app/api/expenses/route.ts`:
- `const include = …` と `function serialize …` と `const fieldsSchema = …` を消す。
- `GET` の中の `include` を `claimInclude` に、`serialize(` を `serializeClaim(` に替える。
- `POST` を次に替える。

```ts
// POST /api/expenses - submit a claim (multipart: fields + `file` receipts)
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  let fd: FormData;
  try { fd = await req.formData(); } catch { return NextResponse.json({ error: 'file_too_large' }, { status: 413 }); }
  return toResponse(await createClaim(actor, fd));
}
```

使わなくなった import は消す。`npm run typecheck` と `npx next lint --file src/app/api/expenses/route.ts` で見つける。追加する import は次のとおり:

```ts
import { claimInclude, createClaim, serializeClaim, toResponse } from '@/lib/expense-actions';
```

`src/app/api/expenses/[id]/route.ts` は、ファイル全体を次に替える:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { deleteClaim, toResponse, updateOwnClaim } from '@/lib/expense-actions';

// PATCH /api/expenses/:id - the claimant edits a pending or rejected claim. Editing a rejected claim resubmits it for approval.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  return toResponse(await updateOwnClaim(session.userId, id, await req.json().catch(() => ({}))));
}

// DELETE /api/expenses/:id - the claimant withdraws a pending/rejected claim; admins can delete any unpaid one.
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return toResponse(await deleteClaim(actor, id));
}
```

注意: 元の `PATCH` は、本文を読む前に、申請の有無・持ち主・編集できるかを確かめていた。`updateOwnClaim` でも、確かめる順は同じ（申請の有無 → 持ち主 → 編集できるか → 本文）。本文はルートで先に読むが、返す状態コードは変わらない。

`src/app/api/expenses/[id]/review/route.ts` は、ファイル全体を次に替える:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { reviewClaim, toResponse } from '@/lib/expense-actions';

// POST /api/expenses/:id/review - approve or reject a pending claim (admins, or approvers of the 部署 the claim is for).
// With more than one admin, nobody approves their own claim.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return toResponse(await reviewClaim(actor, id, await req.json().catch(() => ({}))));
}
```

`src/app/api/approvals/route.ts` は、経費の部分を替える:
- `prisma.expense_claims.findMany(...)` を `Promise.all` から外す。
- `expenses: expenses.filter(mine)…` を、`reviewableExpenses(actor)` の結果に替える（この時点で、承認できない人はもう return している。結果が null なら `[]` にする）。
- 出張（`trips`）の部分は、そのまま残す。

```ts
  const [expenses, trips] = await Promise.all([
    reviewableExpenses(actor),
    prisma.business_trips.findMany({ where: { status: 'pending', ...notMine }, orderBy: { created_at: 'asc' }, take: 500, include: { user: { select: { id: true, name: true } }, unit: { select: { id: true, name: true } } } }),
  ]);
  return NextResponse.json({
    allowed: true,
    expenses: expenses ?? [],
    trips: trips.filter(mine).slice(0, 200).map(t => ({ id: t.id, user: t.user, unit: t.unit, destination: t.destination, purpose: t.purpose, start_date: ymd(t.start_date), end_date: ymd(t.end_date) })),
  });
```

import に `import { reviewableExpenses } from '@/lib/expense-actions';` を足す。

- [ ] **Step 4: 型と lint を確かめる**

Run: `npm run typecheck && npx vitest run tests/unit/expense.test.ts tests/unit/expense-payslip.test.ts`
Expected: エラーなし。PASS。

- [ ] **Step 5: Step 1 と同じ e2e を流して比べる**

Run: Step 1 と同じコマンド。
Expected: Step 1 と同じ結果になる。作り替えの前に通っていたテストが、ここで落ちてはいけない。落ちたら、移した部分と元のコードを1行ずつ比べて直す。

- [ ] **Step 6: コミット**

```bash
git add src/lib/expense-actions.ts src/app/api/expenses src/app/api/approvals/route.ts
git commit -m "経費の申請・修正・取り下げ・承認のルールを expense-actions に切り出す（挙動は同じ）

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 経費の専用API（`/api/token/expenses/…`）

**Files:**
- Create: `src/app/api/token/expenses/route.ts`
- Create: `src/app/api/token/expenses/[id]/route.ts`
- Create: `src/app/api/token/expenses/[id]/review/route.ts`
- Create: `src/app/api/token/expenses/reviews/route.ts`
- Create: `src/app/api/token/expenses/categories/route.ts`

**Interfaces:**
- Consumes: `tokenActor`（Task 2）。`createClaim`, `updateOwnClaim`, `deleteClaim`, `reviewClaim`, `reviewableExpenses`, `listOwnClaims`, `getOwnClaim`, `toResponse`（Task 5）。`EXPENSE_CATEGORIES` from `@/lib/expense`。`unitsOf` from `@/lib/org-server`。
- Produces: spec の 5節の8本。返事の形は次のとおり。
  - `GET /` は `{ items }`
  - `GET /:id` は `{ item }`
  - `POST /` は 201 で `{ id }`
  - `PATCH /:id` と `DELETE /:id` と `POST /:id/review` は `{ ok: true }`
  - `GET /reviews` は `{ items: ReviewableExpense[] }`
  - `GET /categories` は `{ categories: string[]; units: { id; name; position }[] }`

- [ ] **Step 1: 一覧と申請**

`src/app/api/token/expenses/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { createClaim, listOwnClaims, toResponse } from '@/lib/expense-actions';

// API token (kind: expenses) - docs/36_api_tokens.md
// GET /api/token/expenses?month=YYYY-MM - the token owner's own claims
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await listOwnClaims(t.actor, new URL(req.url).searchParams.get('month')));
}

// POST /api/token/expenses - a new claim (multipart/form-data: the same fields as the screen, receipts as `file`)
export async function POST(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  let fd: FormData;
  try { fd = await req.formData(); } catch { return NextResponse.json({ error: 'invalid_body' }, { status: 400 }); }
  return toResponse(await createClaim(t.actor, fd, t.via));
}
```

- [ ] **Step 2: 1件の詳細・修正・取り下げ**

`src/app/api/token/expenses/[id]/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { deleteClaim, getOwnClaim, toResponse, updateOwnClaim } from '@/lib/expense-actions';

type Ctx = { params: Promise<{ id: string }> };

// GET /api/token/expenses/:id - one of the token owner's claims (another's is 404)
export async function GET(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await getOwnClaim(t.actor, (await params).id));
}

// PATCH /api/token/expenses/:id - edit an own pending or rejected claim (JSON; editing a rejected one resubmits it)
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await updateOwnClaim(t.actor.id, (await params).id, await req.json().catch(() => ({})), t.via));
}

// DELETE /api/token/expenses/:id - withdraw an own pending or rejected claim (never another's, whatever the owner's roles)
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await deleteClaim(t.actor, (await params).id, { ownOnly: true, via: t.via }));
}
```

- [ ] **Step 3: 承認・却下と、承認できる一覧**

`src/app/api/token/expenses/[id]/review/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { reviewClaim, toResponse } from '@/lib/expense-actions';

// POST /api/token/expenses/:id/review - { action: 'approve' | 'reject', comment? } (a comment is needed to reject). Same rules as the screen.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await reviewClaim(t.actor, (await params).id, await req.json().catch(() => ({})), t.via));
}
```

`src/app/api/token/expenses/reviews/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { reviewableExpenses } from '@/lib/expense-actions';

// GET /api/token/expenses/reviews - pending claims waiting for the token owner's decision (empty when they approve nothing)
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return NextResponse.json({ items: (await reviewableExpenses(t.actor)) ?? [] });
}
```

- [ ] **Step 4: 区分と部署**

`src/app/api/token/expenses/categories/route.ts`:

```ts
import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { EXPENSE_CATEGORIES } from '@/lib/expense';
import { unitsOf } from '@/lib/org-server';

// GET /api/token/expenses/categories - what a claim can be filed as, and the 部署 the owner can claim for (unit_id)
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return NextResponse.json({ categories: EXPENSE_CATEGORIES, units: await unitsOf(t.actor.id) });
}
```

- [ ] **Step 5: 型を確かめる**

Run: `npm run typecheck`
Expected: エラーなし。

- [ ] **Step 6: コミット**

```bash
git add src/app/api/token
git commit -m "経費の専用API（/api/token/expenses）: 自分の申請と、承認者としての承認・却下

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: プロフィール画面の「APIトークン」の欄

**Files:**
- Create: `src/components/profile/ApiTokenSection.tsx`
- Modify: `src/app/(app)/profile/page.tsx`（import を1行。`<SecuritySection />` の後に `<ApiTokenSection />` を1行）

**Interfaces:**
- Consumes: `API_TOKEN_KIND_LIST`, `ApiTokenKind`（Task 1）。Task 3 のAPI。`FoldCard`。パスワードの入れ直しは、`SessionGuard` が `recent_login_required` を受けて聞き、同じリクエストを送り直す（画面に処理は要らない）。
- Produces: 「APIトークン」の欄。e2e は、見出し「APIトークン」、ボタン「発行する」、ラベル「名前」「接続元（任意）」、「この画面を閉じると、二度と表示できません」の文を使う。

- [ ] **Step 1: 欄を書く**

`src/components/profile/ApiTokenSection.tsx`:

```tsx
'use client';
import { useCallback, useEffect, useState } from 'react';
import FoldCard from '@/components/mobile/FoldCard';
import { API_TOKEN_KINDS, API_TOKEN_KIND_LIST, type ApiTokenKind } from '@/lib/api-token-kinds';

type Item = {
  id: string; kind: ApiTokenKind; name: string; prefix: string; allowed_ips: string[];
  created_at: string; last_used_at: string | null; expires_at: string; status: 'active' | 'expired' | 'revoked';
};

const ERRORS: Record<string, string> = {
  too_many_tokens: 'この種類のトークンは5本までです。使っていないものを取り消してください。',
  invalid_allowed_ips: '接続元の書き方が正しくありません（例: 203.0.113.5、203.0.113.0/24）。10件までです。',
  invalid_body: '名前を入れてください（50文字まで）。',
};
const day = (s: string) => new Date(s).toLocaleDateString('ja-JP');

export default function ApiTokenSection() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<ApiTokenKind>(API_TOKEN_KIND_LIST[0].kind);
  const [name, setName] = useState('');
  const [ips, setIps] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/profile/api-tokens');
    if (res.ok) setItems((await res.json()).items ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function issue() {
    setBusy(true); setError(null); setIssued(null); setCopied(false);
    const allowed_ips = ips.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    const res = await fetch('/api/profile/api-tokens', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, name: name.trim(), allowed_ips }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(ERRORS[d.error] ?? '発行できませんでした'); return; }
    setIssued(d.token); setName(''); setIps('');
    await load();
  }

  async function copy() {
    if (!issued) return;
    await navigator.clipboard.writeText(issued).catch(() => {});
    setCopied(true);
  }

  async function revoke(id: string) {
    if (!confirm('このトークンを取り消しますか？ 取り消したトークンは、もう使えません。')) return;
    const res = await fetch(`/api/profile/api-tokens/${id}`, { method: 'DELETE' });
    if (res.ok) await load();
  }

  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return (
    <FoldCard title="APIトークン" className="card p-5" bodyClass="space-y-4">
      <p className="text-xs text-gray-500">
        AIエージェントやスクリプトから、決まった種類の操作だけを本人として行うための鍵です。種類ごとに専用のAPIしか呼べません。1週間使わないと、自動で失効します。
      </p>

      <div className="rounded-xl bg-gray-50 border border-gray-100 p-4 space-y-3">
        <div>
          <label className="label" htmlFor="api-token-kind">種類</label>
          <select id="api-token-kind" className="input" value={kind} onChange={e => setKind(e.target.value as ApiTokenKind)}>
            {API_TOKEN_KIND_LIST.map(k => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <p className="text-xs text-gray-400 mt-1">{API_TOKEN_KINDS[kind].description}</p>
        </div>
        <div>
          <label className="label" htmlFor="api-token-name">名前</label>
          <input id="api-token-name" className="input" maxLength={50} placeholder="例: Claude の経費エージェント" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="api-token-ips">接続元（任意）</label>
          <textarea id="api-token-ips" className="input font-mono text-sm" rows={2} placeholder={'203.0.113.5\n203.0.113.0/24'} value={ips} onChange={e => setIps(e.target.value)} />
          <p className="text-xs text-gray-400 mt-1">1行に1つ。空のままなら、どこからでも使えます。</p>
        </div>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button onClick={issue} disabled={busy || !name.trim()} className="btn btn-primary btn-sm">{busy ? '発行中…' : '発行する'}</button>
      </div>

      {issued && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2" role="status">
          <p className="text-sm font-medium text-amber-900">トークンを発行しました。この画面を閉じると、二度と表示できません。</p>
          <code data-testid="issued-token" className="block break-all rounded-sm bg-white border border-amber-200 px-2 py-1 text-xs">{issued}</code>
          <div className="flex items-center gap-2">
            <button onClick={copy} className="btn btn-secondary btn-sm">{copied ? 'コピーしました' : 'コピー'}</button>
          </div>
          <pre className="text-xs text-gray-600 whitespace-pre-wrap break-all">{`curl -H "Authorization: Bearer ${issued.slice(0, 12)}…" ${origin}/api/token/${kind}`}</pre>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-gray-400">読み込み中…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-400">発行したトークンはありません</p>
      ) : (
        <ul className="space-y-2">
          {items.map(t => (
            <li key={t.id} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{t.name} <span className="text-xs text-gray-500">（{API_TOKEN_KINDS[t.kind]?.label ?? t.kind}）</span></p>
                <p className="text-xs text-gray-500 font-mono">{t.prefix}…</p>
                <p className="text-xs text-gray-500">
                  作成: {day(t.created_at)}
                  {` · 最終使用: ${t.last_used_at ? day(t.last_used_at) : 'なし'}`}
                  {t.status === 'active' && ` · ${day(t.expires_at)} まで使わないと失効`}
                  {t.allowed_ips.length > 0 && ` · 接続元: ${t.allowed_ips.join(', ')}`}
                </p>
              </div>
              {t.status === 'active' ? (
                <button onClick={() => revoke(t.id)} className="btn btn-secondary btn-sm shrink-0">取り消す</button>
              ) : (
                <span className="shrink-0 text-xs text-gray-500">{t.status === 'expired' ? '失効' : '取り消し済み'}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </FoldCard>
  );
}
```

- [ ] **Step 2: プロフィール画面に置く**

`src/app/(app)/profile/page.tsx` の import の並びに、次を足す:

```tsx
import ApiTokenSection from '@/components/profile/ApiTokenSection';
```

「ログインとセキュリティ」の並びを、次のようにする:

```tsx
      <GroupTitle>ログインとセキュリティ</GroupTitle>
      <PasswordSection />
      <PasskeySection />
      <TwoFactorSection />
      <SecuritySection />
      <ApiTokenSection />
```

- [ ] **Step 3: 型を確かめる**

Run: `npm run typecheck`
Expected: エラーなし。

- [ ] **Step 4: コミット**

```bash
git add src/components/profile/ApiTokenSection.tsx "src/app/(app)/profile/page.tsx"
git commit -m "プロフィール画面に「APIトークン」の欄（種類・名前・接続元を選んで発行、一覧、取り消し）

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: e2e（通しのテスト）

**Files:**
- Create: `e2e/api-tokens.spec.ts`

**Interfaces:**
- Consumes: `test`, `expect`, `uniq` from `./fixtures`。`AUTH`, `BASE_URL`, `USERS` from `./helpers/constants`。`db` from `./helpers/db`。`makeClaim` from `./helpers/factories`。`resetExpenses` from `./helpers/seed`。`fakeIp` from `./helpers/ui`。Task 3、4、6、7 の動き。

- [ ] **Step 1: テストを書く**

`e2e/api-tokens.spec.ts`:

```ts
import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, BASE_URL, USERS } from './helpers/constants';
import { db } from './helpers/db';
import { makeClaim } from './helpers/factories';
import { resetExpenses } from './helpers/seed';
import { fakeIp } from './helpers/ui';

// APIトークン（docs/36）: プロフィールで種類を選んで発行し、その種類の専用API（/api/token/<kind>/）だけを Bearer で呼べる。1週間使わないと失効する。
test.describe.configure({ mode: 'serial' });
test.beforeEach(async () => { await resetExpenses(); await db.api_tokens.deleteMany({}); });
test.afterAll(async () => { await db.api_tokens.deleteMany({}); await db.users.updateMany({ where: { id: USERS.guest.id }, data: { locked_at: null } }); });

const made: APIRequestContext[] = [];
test.afterEach(async () => { await Promise.all(made.splice(0).map(c => c.dispose())); });

/** A client with no cookie, from its own address (so the per-address failure limit of one test does not touch another). */
async function bearer(token: string | null, o: { ip?: string; ua?: string } = {}) {
  const c = await pwRequest.newContext({
    baseURL: BASE_URL, storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-forwarded-for': o.ip ?? fakeIp(), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(o.ua !== undefined ? { 'user-agent': o.ua } : {}) },
  });
  made.push(c);
  return c;
}

async function issue(as: (r: any) => Promise<APIRequestContext>, role: keyof typeof USERS, body: Record<string, unknown> = {}) {
  const c = await as(role);
  const res = await c.post('/api/profile/api-tokens', { data: { kind: 'expenses', name: 'テスト', ...body } });
  expect(res.status()).toBe(201);
  return (await res.json()) as { token: string; item: { id: string; prefix: string } };
}

test.describe('APIトークン', () => {
  test('発行したトークンで、自分の経費の一覧・申請・詳細・取り下げができる。DB にはハッシュしかない', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    expect(token).toMatch(/^swa_exp_/);
    const row = await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } });
    expect(row.token_hash).not.toContain(token);
    expect(row.prefix).toBe(token.slice(0, 12));

    const api = await bearer(token, { ua: 'curl/8.5.0' });
    const made = await api.post('/api/token/expenses', { multipart: { expense_date: new Date().toISOString().slice(0, 10), category: '交通費', title: 'APIからの申請', amount: '980', payment_method: 'personal' } });
    expect(made.status()).toBe(201);
    const { id } = await made.json();
    expect(await db.expense_claims.findUniqueOrThrow({ where: { id } })).toMatchObject({ user_id: USERS.sato.id, amount: 980, status: 'pending' });

    const list = await (await api.get('/api/token/expenses')).json();
    expect(list.items.map((c: any) => c.id)).toContain(id);
    expect((await api.get(`/api/token/expenses/${id}`)).status()).toBe(200);
    expect((await api.get('/api/token/expenses/categories')).status()).toBe(200);

    const audit = await db.audit_logs.findFirst({ where: { action_type: 'expense_create', target_id: id } });
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: item.id });

    expect((await api.delete(`/api/token/expenses/${id}`)).status()).toBe(200);
    expect(await db.expense_claims.findUnique({ where: { id } })).toBeNull();
    expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).last_used_at).not.toBeNull();
  });

  test('他人の経費は、見えないし、取り下げられない（404）', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const other = await makeClaim({ role: 'tanaka' });
    const api = await bearer(token);
    expect((await api.get(`/api/token/expenses/${other.id}`)).status()).toBe(404);
    expect((await api.delete(`/api/token/expenses/${other.id}`)).status()).toBe(404);
    expect((await api.patch(`/api/token/expenses/${other.id}`, { data: {} })).status()).toBe(404);
    expect(await db.expense_claims.findUnique({ where: { id: other.id } })).not.toBeNull();
  });

  test('承認者のトークンで承認・却下できる。自分の申請は承認できない', async ({ as }) => {
    const { token } = await issue(as, 'admin');
    const api = await bearer(token);
    const theirs = await makeClaim({ role: 'sato' });
    const mine = await makeClaim({ role: 'admin' });

    const waiting = await (await api.get('/api/token/expenses/reviews')).json();
    expect(waiting.items.map((c: any) => c.id)).toContain(theirs.id);

    expect((await api.post(`/api/token/expenses/${theirs.id}/review`, { data: { action: 'reject' } })).status()).toBe(400); // a rejection needs a comment
    expect((await api.post(`/api/token/expenses/${theirs.id}/review`, { data: { action: 'approve' } })).status()).toBe(200);
    expect((await db.expense_claims.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe('approved');
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'expense_approve', target_id: theirs.id } });
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token' });

    const self = await api.post(`/api/token/expenses/${mine.id}/review`, { data: { action: 'approve' } });
    expect(self.status()).toBe(403);
    expect(await self.json()).toEqual({ error: 'self_approval' });
  });

  test('承認者でない人のトークンでは、承認できない', async ({ as }) => {
    const { token } = await issue(as, 'suzuki');
    const claim = await makeClaim({ role: 'sato' });
    const api = await bearer(token);
    expect((await api.post(`/api/token/expenses/${claim.id}/review`, { data: { action: 'approve' } })).status()).toBe(403);
    expect((await (await api.get('/api/token/expenses/reviews')).json()).items).toEqual([]);
  });

  test('専用: 種類の違うパスは 403。Cookie だけではトークンの道を通れず、Bearer だけでは画面用のAPIを通れない', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const api = await bearer(token);
    expect((await api.get('/api/token/evaluations')).status()).toBe(403);
    expect(await (await api.get('/api/token/evaluations')).json()).toEqual({ error: 'wrong_kind' });
    expect((await api.get('/api/expenses')).status()).toBe(401);
    expect((await api.get('/api/approvals')).status()).toBe(401);

    const session = await as('sato');
    const from = { 'x-forwarded-for': fakeIp() };
    expect((await session.get('/api/token/expenses', { headers: from })).status()).toBe(401);
    // a token and a cookie together: the token decides, and the route never sees the cookie
    const both = await session.get('/api/token/expenses', { headers: { ...from, authorization: `Bearer ${token}` } });
    expect(both.status()).toBe(200);
  });

  test('Authorization の形がおかしいものは 401（500 にならない）', async () => {
    for (const h of ['Bearer', 'Bearer ', 'Basic abc', 'Bearer swa_exp_short', 'Bearer  swa_exp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
      const c = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': fakeIp(), authorization: h } });
      made.push(c);
      const res = await c.get('/api/token/expenses');
      expect(res.status(), h).toBe(401);
    }
  });

  test('1週間使わないと失効する。失効したトークンを使っても、最終使用日時は変わらない', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await db.api_tokens.update({ where: { id: item.id }, data: { created_at: eightDaysAgo, last_used_at: eightDaysAgo } });
    const res = await (await bearer(token)).get('/api/token/expenses');
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: 'invalid_token', reason: 'expired' });
    expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).last_used_at).toEqual(eightDaysAgo);

    const list = await (await (await as('sato')).get('/api/profile/api-tokens')).json();
    expect(list.items.find((t: any) => t.id === item.id).status).toBe('expired');
  });

  test('6日前に使ったものは、まだ使える', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
    await db.api_tokens.update({ where: { id: item.id }, data: { created_at: sixDaysAgo, last_used_at: sixDaysAgo } });
    expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(200);
  });

  test('取り消したトークンと、ロックされた人のトークンは 401', async ({ as }) => {
    const a = await issue(as, 'sato');
    expect((await (await as('sato')).delete(`/api/profile/api-tokens/${a.item.id}`)).status()).toBe(200);
    expect((await (await bearer(a.token)).get('/api/token/expenses')).status()).toBe(401);
    // another person cannot revoke it
    const b = await issue(as, 'sato');
    expect((await (await as('tanaka')).delete(`/api/profile/api-tokens/${b.item.id}`)).status()).toBe(404);

    const g = await issue(as, 'guest');
    expect((await (await bearer(g.token)).get('/api/token/expenses')).status()).toBe(200);
    await db.users.update({ where: { id: USERS.guest.id }, data: { locked_at: new Date() } });
    expect((await (await bearer(g.token)).get('/api/token/expenses')).status()).toBe(401);
  });

  test('接続元を決めたトークンは、ほかのアドレスから使えない', async ({ as }) => {
    const { token } = await issue(as, 'sato', { allowed_ips: ['10.250.0.0/24'] });
    expect((await (await bearer(token, { ip: '10.250.0.7' })).get('/api/token/expenses')).status()).toBe(200);
    const away = await (await bearer(token, { ip: '10.251.0.7' })).get('/api/token/expenses');
    expect(away.status()).toBe(403);
    expect(await away.json()).toEqual({ error: 'ip_not_allowed' });
    const bad = await (await as('sato')).post('/api/profile/api-tokens', { data: { kind: 'expenses', name: 'x', allowed_ips: ['example.com'] } });
    expect(bad.status()).toBe(400);
  });

  test('種類ごとに5本まで', async ({ as }) => {
    for (let i = 0; i < 5; i++) await issue(as, 'sato', { name: `t${i}` });
    const sixth = await (await as('sato')).post('/api/profile/api-tokens', { data: { kind: 'expenses', name: 't5' } });
    expect(sixth.status()).toBe(409);
    expect(await sixth.json()).toEqual({ error: 'too_many_tokens' });
  });

  test('スクリプトやAIの User-Agent でも、トークンの道では断られず、アドレスもブロックされない', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const ip = fakeIp();
    for (const ua of ['curl/8.5.0', 'python-requests/2.31.0', 'Claude-User/1.0', '']) {
      expect((await (await bearer(token, { ip, ua })).get('/api/token/expenses')).status(), JSON.stringify(ua)).toBe(200);
    }
    // wrong tokens from a script: 401, then 429 after 20 a minute, never an address block
    const wrong = await bearer('swa_exp_' + 'A'.repeat(43), { ip, ua: 'curl/8.5.0' });
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await wrong.get('/api/token/expenses')).status());
    expect(codes.slice(0, 20).every(c => c === 401)).toBe(true);
    expect(codes.slice(20)).toEqual([429, 429]);
    expect(await db.ip_blocks.findUnique({ where: { ip } })).toBeNull();
  });

  test('プロフィール画面で発行し、一覧に出て、取り消せる', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.sato, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
    const page = await ctx.newPage();
    await page.goto('/profile');
    // FoldCard: open it only when it starts folded (a click on an open one would fold it)
    if (!(await page.getByLabel('名前').isVisible())) await page.getByText('APIトークン', { exact: true }).click();
    await page.getByLabel('名前').fill('画面から');
    await page.getByRole('button', { name: '発行する' }).click();
    await expect(page.getByText('この画面を閉じると、二度と表示できません')).toBeVisible();
    const token = (await page.getByTestId('issued-token').textContent())!.trim();
    expect(token).toMatch(/^swa_exp_/);
    expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(200);

    await expect(page.getByText(token.slice(0, 12) + '…')).toBeVisible();
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: '取り消す' }).click();
    await expect(page.getByText('取り消し済み')).toBeVisible();
    expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
    await ctx.close();
  });
});
```

注意:
- `FoldCard` の開き方が上の書き方と合わないときは、`src/components/mobile/FoldCard.tsx` を読んで合わせる。
- `as()` のクライアントは `x-forwarded-for` を持たない。接続元が `unknown` になって 403 `ip_unknown` が返るときは、そのリクエストに `x-forwarded-for: fakeIp()` を付ける。
- 承認のテストは `admin` を使う。e2e の種には管理者が2人いるので、自分の申請の承認は `self_approval` になる。

- [ ] **Step 2: 流す**

Run:

```bash
rm -rf .next/dev
E2E_DATABASE_URL='postgresql://postgres@localhost:5440/webmail_e2e?schema=public' npx playwright test -c playwright.tmp.config.ts e2e/api-tokens.spec.ts --project=desktop
```

Expected: 全件 PASS。落ちたら、テストではなく実装の誤りを先に疑う。直したら、もう一度流す。

- [ ] **Step 3: 関係する既存の e2e を流す**

Run:

```bash
rm -rf .next/dev
E2E_DATABASE_URL='postgresql://postgres@localhost:5440/webmail_e2e?schema=public' npx playwright test -c playwright.tmp.config.ts e2e/expenses.spec.ts e2e/executive-approval.spec.ts e2e/unit-designations.spec.ts e2e/bots.spec.ts e2e/session-end.spec.ts e2e/zero-trust.spec.ts e2e/profile.spec.ts --project=desktop
```

Expected: Task 5 の Step 1 と同じ結果になる。`bots.spec.ts:58` は、もとから順番しだいで落ちる（メモリ e2e-next-dev-cache）。それ以外が新しく落ちたら直す。

- [ ] **Step 4: コミット**

```bash
git add e2e/api-tokens.spec.ts
git commit -m "APIトークンの e2e（発行・専用・失効・取り消し・接続元・承認・ロボット扱いしない）

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: 文書

**Files:**
- Create: `docs/36_api_tokens.md`
- Modify: `docs/00_index.md`（一覧に1行）
- Modify: `docs/24_security.md`（「ロボット（AI・クローラ・スクリプト）の遮断」の節の末尾に1段落）
- Modify: `docs/28_profile.md`（「これから」の前に1節）
- Modify: `docs/appendix_routes_inventory.md`、`docs/appendix_schema_reference.md`（既存の書き方に合わせて足す）

- [ ] **Step 1: `docs/36_api_tokens.md` を書く**

```markdown
# 36. APIトークン（種類ごとの専用API）

AIエージェントやスクリプトに、本人の代わりに決まった種類の操作だけをさせるための鍵です。

## 発行と管理（プロフィール画面）

- 「プロフィール設定 → ログインとセキュリティ → APIトークン」で発行します。
- 選ぶもの: 種類（いまは「経費申請」だけ）、名前、接続元（任意）。
- 発行するときは、パスワードの入れ直しを求めます（`docs/35` のステップアップ認証）。
- トークンは、発行した直後に1回だけ表示します。サーバーには SHA-256 だけを保存します。
- 一覧に出すもの: 名前、種類、先頭12文字、作成日、最終使用日、失効する予定日。ここから取り消せます。
- 1人が持てるのは、種類ごとに5本までです。
- 発行は `api_token_create`、取り消しは `api_token_revoke` として監査ログに残します。

## 失効

- 最後に使ってから7日を過ぎると、失効します。一度も使わなければ、発行から7日で失効します。
- 判定は、呼び出しのたびに行います。失効したトークンで呼んでも、最終使用日時は変わりません（生き返りません）。
- 失効・取り消しから30日を過ぎた行は、本人が一覧を開いたときに消します。

## 呼び方

`Authorization: Bearer swa_exp_…` を付けて、`/api/token/<種類>/…` を呼びます。

```bash
curl -H "Authorization: Bearer $TOKEN" https://<host>/api/token/expenses
```

- トークンで呼べるのは、その種類の `/api/token/<種類>/` だけです。画面用のAPI（`/api/expenses` など）は、トークンでは呼べません。
- `/api/token/` では Cookie を使いません。Cookie を付けても、ルートには渡しません。

## 経費（`/api/token/expenses`）

| メソッドとパス | 内容 |
|---|---|
| `GET /api/token/expenses?month=YYYY-MM` | 自分の経費の一覧 |
| `GET /api/token/expenses/:id` | 自分の経費1件 |
| `POST /api/token/expenses` | 新規申請（`multipart/form-data`。項目は画面と同じ。領収書は `file`） |
| `PATCH /api/token/expenses/:id` | 自分の待ち中・却下された申請を直す（JSON。却下されたものは出し直しになる） |
| `DELETE /api/token/expenses/:id` | 自分の待ち中・却下された申請を取り下げる |
| `GET /api/token/expenses/reviews` | 自分が承認できる待ち中の申請 |
| `POST /api/token/expenses/:id/review` | `{ "action": "approve" \| "reject", "comment": "…" }`（却下にはコメントが要る） |
| `GET /api/token/expenses/categories` | 区分と、申請できる部署（`unit_id`） |

- ルールは画面と同じです（`src/lib/expense-actions.ts` を共有しています）。
- 他人の申請の id を指定すると、404 になります。
- 返金、振込、経理の操作はできません。
- トークンでした申請・修正・取り下げ・承認・却下は、監査ログの `metadata` に `via: "api_token"` と `token_id` を残します。

## エラー

| 状態 | `error` | 意味 |
|---|---|---|
| 401 | `unauthorized` | `Authorization: Bearer` がない、または形が違う |
| 401 | `invalid_token` | 知らない、取り消し済み、持ち主がロックされている。期限切れなら `reason: "expired"` が付く |
| 403 | `wrong_kind` | トークンの種類と、パスの種類が違う |
| 403 | `ip_not_allowed` | トークンに決めた接続元と違う |
| 403 | `access_denied` | 接続元のアドレスがブロックされている |
| 429 | `too_many_requests` | 1分に60回を超えた（トークンごと）、または間違いが1分に20回を超えた（アドレスごと） |

## 入口での扱い（`src/proxy.ts`）

- `/api/token/` は、ブラウザ用の確認を通りません。管理画面の「許可する接続元」、origin の確認、ロボットの判定、スイープの検知、セッションがそれにあたります。代わりにトークンを確かめます。
- 全停止（ロックダウン）とブロック一覧は効きます。
- クラウドのAIは、ほかの利用者と同じアドレスから来ることがあります。そのため、この道ではアドレスのブロックもストライクもしません。間違いが続くと、`api_token_failures` をセキュリティイベントに残します。
- ルートは、入口とは別に、もう一度トークンを確かめます（`tokenActor`）。

## 種類を足すには

1. `src/lib/api-token-kinds.ts` に種類を足す。
2. `src/app/api/token/<種類>/` にルートを作る。各ルートの最初で `tokenActor(req, '<種類>')` を呼ぶ。
3. ルールは、画面用のルートと関数を共有する（`expense-actions.ts` と同じ形）。
4. この文書に、エンドポイントの表を足す。
```

- [ ] **Step 2: ほかの文書からリンクする**

- `docs/00_index.md`: 既存の行の形に合わせて、`36_api_tokens.md` の行を足す。
- `docs/24_security.md` の「ロボット（AI・クローラ・スクリプト）の遮断」の節の末尾に、次を足す:
  「`/api/token/` は、本人が発行したAPIトークンで呼ぶ専用の道です。ここではロボットの判定をしません。アドレスのブロックもしません。詳しくは [36. APIトークン](36_api_tokens.md)。」
- `docs/28_profile.md` の「これから」の前に、次を足す:
  「## APIトークン ／ AIエージェントやスクリプトのための、種類ごとの鍵を発行できます。1週間使わないと失効します。詳しくは [36. APIトークン](36_api_tokens.md)。」（見出しと本文は、別の行に分ける）
- `docs/appendix_routes_inventory.md` と `docs/appendix_schema_reference.md` を開き、既存の書き方に合わせて足す。ルートは `/api/profile/api-tokens`、`/api/profile/api-tokens/:id`、`/api/token/expenses/**`。テーブルは `api_tokens`。

- [ ] **Step 3: コミット**

```bash
git add docs/36_api_tokens.md docs/00_index.md docs/24_security.md docs/28_profile.md docs/appendix_routes_inventory.md docs/appendix_schema_reference.md
git commit -m "APIトークンの文書（docs/36）とリンク

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 10: 仕上げの確認

- [ ] **Step 1: 単体テストと型**

Run: `npx vitest run tests/unit/api-token.test.ts tests/unit/expense.test.ts tests/unit/expense-payslip.test.ts tests/unit/bot-guard.test.ts tests/unit/cron-auth.test.ts && npm run typecheck`
Expected: PASS。エラーなし。

- [ ] **Step 2: 後片付け**

Run: `docker stop e2e-tmp-pg; git status`
Expected: `playwright.tmp.config.ts` と `.next` のほかに、コミットしていない変更がない。`AGENTS.md` の変更は、`next dev` が書き戻すものなので、メモリの指示に従って扱う。

- [ ] **Step 3: 報告**

流したテストと、流さなかったテストをユーザーに伝える。push はしない（main への push がデプロイになる）。
