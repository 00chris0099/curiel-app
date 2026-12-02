CREATE TABLE IF NOT EXISTS inspection_report_preparations (
    inspection_id uuid PRIMARY KEY REFERENCES inspections(id) ON DELETE CASCADE ON UPDATE CASCADE,
    submission_id uuid NOT NULL,
    status varchar(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'ready', 'failed')),
    attempts integer NOT NULL DEFAULT 0,
    next_attempt timestamptz(6) NOT NULL DEFAULT now(),
    version varchar(64)
);
CREATE INDEX IF NOT EXISTS inspection_report_preparations_due_idx
    ON inspection_report_preparations (status, next_attempt);
