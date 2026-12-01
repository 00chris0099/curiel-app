ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedup_key varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedup_key_key ON notifications (dedup_key);
