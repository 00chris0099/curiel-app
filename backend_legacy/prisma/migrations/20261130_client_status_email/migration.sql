CREATE TABLE IF NOT EXISTS client_status_emails (
    id uuid PRIMARY KEY,
    recipient varchar(255) NOT NULL,
    subject varchar(255) NOT NULL,
    body text NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt timestamptz(6) NOT NULL DEFAULT now(),
    sent_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS client_status_emails_sent_at_next_attempt_idx ON client_status_emails (sent_at, next_attempt);
