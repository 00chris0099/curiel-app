CREATE TABLE IF NOT EXISTS final_inspection_reports (
    inspection_id uuid PRIMARY KEY REFERENCES inspections(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    version varchar(64) NOT NULL,
    snapshot jsonb NOT NULL,
    delivery_to varchar(255),
    attempts integer NOT NULL DEFAULT 0,
    next_attempt timestamptz(6) NOT NULL DEFAULT now(),
    completed_at timestamptz(6),
    link_expires timestamptz(6),
    last_failure varchar(40)
);
CREATE INDEX IF NOT EXISTS final_inspection_reports_completed_at_next_attempt_idx
    ON final_inspection_reports (completed_at, next_attempt);
