-- AIがブラウザを操作しているのを見つけたログインを、本人が確認するまで保留にするための日時。
-- agent_held_at: 保留にした日時（空なら保留ではない）。agent_cleared_at: 本人が最後に確認した日時。今あるログインはすべて空のまま。
ALTER TABLE "sessions" ADD COLUMN "agent_held_at" TIMESTAMP(3),
ADD COLUMN "agent_cleared_at" TIMESTAMP(3);
