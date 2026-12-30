# 付録: Prismaスキーマリファレンス

> 最終更新: 2026-12-26
> ソースファイル: `prisma/schema.prisma`

---

## 概要

| 項目 | 値 |
|---|---|
| generator | `prisma-client-js` |
| datasource provider | `postgresql` |
| datasource url | `env("DATABASE_URL")` |
| モデル数 | 24 |
| Enum数 | 6 |
| migration数 | 10 |

---

## Enum一覧

```prisma
enum MailboxType   { personal  team }
enum MessageDirection { incoming  outgoing }
enum ThreadStatus  { open  in_progress  waiting  done  archived }
enum JobStatus     { pending  success  failed }
enum NotificationPriority { high  normal  low }
enum ThreadImportance { high  normal  low }
enum AuthType      { password  oauth }
```

---

## モデル一覧

| モデル名 | DBテーブル名 | 主な関連 |
|---|---|---|
| `users` | `users` | mailboxes, threads, push_subscriptions, passkey_credentials 等 |
| `teams` | `teams` | team_members, mailboxes |
| `team_members` | `team_members` | teams, users |
| `mailboxes` | `mailboxes` | users, teams, mailbox_credentials, threads 等 |
| `mailbox_credentials` | `mailbox_credentials` | mailboxes（1:1） |
| `mailbox_permissions` | `mailbox_permissions` | mailboxes, users |
| `mailbox_sync_states` | `mailbox_sync_states` | mailboxes（1:1） |
| `threads` | `threads` | mailboxes, users, messages 等 |
| `messages` | `messages` | threads, mailboxes, attachments, message_sends |
| `attachments` | `attachments` | messages |
| `thread_assignments` | `thread_assignments` | threads, users |
| `thread_state_history` | `thread_state_history` | threads, users |
| `thread_visibility` | `thread_visibility` | threads, users |
| `thread_reads` | `thread_reads` | threads, users |
| `known_devices`（追加列 `remember_until` `public_key` `key_id` `device_fp`） | `known_devices` | users（アプリのログイン維持。docs/24） |
| `thread_embeddings` | `thread_embeddings` | threads（意味検索用のベクトル。docs/30） |
| `importance_senders` | `importance_senders` | mailboxes, users（重要度モードで覚えた差出人。docs/37） |
| `message_sends` | `message_sends` | messages, threads, mailboxes, users |
| `mattermost_links` | `mattermost_links` | threads, users |
| `mattermost_notifications` | `mattermost_notifications` | threads, users |
| `mattermost_forwards` | `mattermost_forwards` | threads, messages, users |
| `push_subscriptions` | `push_subscriptions` | users |
| `notification_events` | `notification_events` | users, threads |
| `notification_deliveries` | `notification_deliveries` | notification_events |
| `audit_logs` | `audit_logs` | users |
| `app_settings` | `app_settings` | — |
| `passkey_credentials` | `passkey_credentials` | users |
| `contacts` | `contacts` | users |
| `google_oauth_tokens` | `google_oauth_tokens` | users（1:1） |
| `password_reset_tokens` | `password_reset_tokens` | users |
| `api_tokens`（列: `id` `user_id` `scopes` `name` `token_hash` `prefix` `allowed_ips` `created_at` `last_used_at` `revoked_at`。docs/36） | `api_tokens` | users |
| `org_budgets` | `org_budgets` | org_units, users（部署の経費の予算。docs/19） |
| `sso_clients`（社内アプリの登録。docs/40） | `sso_clients` | — |
| `sso_client_units` / `sso_client_users` | 同名 | sso_clients, org_units / users |
| `sso_grants`（社内アプリへのログイン） | `sso_grants` | sso_clients, users |
| `sso_logouts`（ログアウト通知） | `sso_logouts` | sso_clients |
| `sso_keys`（署名鍵） | `sso_keys` | — |
| `drafts` | `drafts` | users, mailboxes, threads |

---

## Unique制約一覧

| モデル | Unique制約 |
|---|---|
| `users` | `email` |
| `team_members` | `(team_id, user_id)` |
| `mailbox_credentials` | `mailbox_id` |
| `mailbox_permissions` | `(mailbox_id, user_id)` |
| `mailbox_sync_states` | `mailbox_id` |
| `messages` | `external_message_id` |
| `thread_visibility` | `(thread_id, user_id)` |
| `thread_reads` | `(thread_id, user_id)` |
| `mattermost_links` | `thread_id` |
| `push_subscriptions` | `endpoint` |
| `app_settings` | `key` |
| `passkey_credentials` | `credential_id` |
| `contacts` | `google_id` |
| `google_oauth_tokens` | `user_id` |
| `password_reset_tokens` | `token` |
| `api_tokens` | `token_hash` |
| `importance_senders` | `(mailbox_id, address)` |
| `org_budgets` | `(unit_id, start_date, end_date)` |

---

## Cascade削除設定

| 子モデル | 親モデル | 動作 |
|---|---|---|
| `passkey_credentials` | `users` | CASCADE |
| `google_oauth_tokens` | `users` | CASCADE |
| `password_reset_tokens` | `users` | CASCADE |
| `api_tokens` | `users` | CASCADE |
| `thread_reads` | `threads` | CASCADE |
| `thread_reads` | `users` | CASCADE |
| `importance_senders` | `mailboxes` | CASCADE |
| `importance_senders` | `users` | SET NULL |
| `org_budgets` | `org_units` | CASCADE |
| `org_budgets` | `users` | SET NULL |

---

## 更新時チェック項目

- `prisma/schema.prisma` を変更したら本ドキュメントと `docs/06_database.md` を更新すること
