CREATE TABLE IF NOT EXISTS inspection_conclusion_drafts (
    inspection_id uuid NOT NULL REFERENCES inspections(id) ON DELETE CASCADE ON UPDATE CASCADE,
    source_version varchar(64) NOT NULL,
    status varchar(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'ready')),
    due_at timestamptz(6) NOT NULL DEFAULT now(),
    selection jsonb,
    used_ai boolean NOT NULL DEFAULT false,
    approved_at timestamptz(6),
    PRIMARY KEY (inspection_id, source_version)
);
CREATE INDEX IF NOT EXISTS inspection_conclusion_drafts_due_idx
    ON inspection_conclusion_drafts (status, due_at);

-- Only the CURIEL backend (through its direct database connection) accesses these drafts.
ALTER TABLE inspection_conclusion_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE inspection_conclusion_drafts FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('REVOKE ALL ON TABLE inspection_conclusion_drafts FROM %I', role_name);
        END IF;
    END LOOP;
END $$;
