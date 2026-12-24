-- アカウントごとに使える画面のまとまり: プリセット（すべて / メールと予定表 / メールのみ / カスタム）と、カスタム時に使わない機能の一覧。
-- 既存のアカウントはすべて「すべて」で始まるので、見え方は変わらない。
ALTER TABLE "users" ADD COLUMN "feature_preset" TEXT NOT NULL DEFAULT 'all',
ADD COLUMN "feature_disabled" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
