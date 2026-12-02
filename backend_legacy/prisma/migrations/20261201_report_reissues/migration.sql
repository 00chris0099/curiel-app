CREATE TABLE IF NOT EXISTS inspection_report_reissues (
    inspection_id uuid NOT NULL REFERENCES inspections(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    version varchar(64) NOT NULL,
    source_version varchar(64),
    snapshot jsonb NOT NULL,
    created_by_id uuid NOT NULL,
    created_at timestamptz(6) NOT NULL DEFAULT now(),
    PRIMARY KEY (inspection_id, version)
);
CREATE INDEX IF NOT EXISTS inspection_report_reissues_history_idx
    ON inspection_report_reissues (inspection_id, created_at DESC);
