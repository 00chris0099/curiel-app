ALTER TABLE notifications ADD COLUMN IF NOT EXISTS email_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS email_next_attempt timestamptz(6);
CREATE INDEX IF NOT EXISTS notifications_email_next_attempt_idx ON notifications (email_next_attempt);
