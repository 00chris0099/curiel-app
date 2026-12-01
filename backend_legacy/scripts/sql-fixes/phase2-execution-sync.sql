-- Safe for existing databases. Duplicate historical records and their photos stay intact.
DO $$
BEGIN
    PERFORM pg_advisory_xact_lock(721604183);
    IF to_regclass('inspection_summaries') IS NOT NULL THEN
        ALTER TABLE inspection_summaries ADD COLUMN IF NOT EXISTS metric_notes TEXT;
    END IF;
    IF to_regclass('inspection_areas') IS NOT NULL THEN
        ALTER TABLE inspection_areas ADD COLUMN IF NOT EXISTS sync_key VARCHAR(64);
        CREATE UNIQUE INDEX IF NOT EXISTS inspection_areas_inspection_id_sync_key_key
            ON inspection_areas (inspection_id, sync_key);
    END IF;
    IF to_regclass('inspection_observations') IS NOT NULL THEN
        ALTER TABLE inspection_observations ADD COLUMN IF NOT EXISTS sync_key VARCHAR(64);
        CREATE UNIQUE INDEX IF NOT EXISTS inspection_observations_inspection_id_sync_key_key
            ON inspection_observations (inspection_id, sync_key);
    END IF;
    IF to_regclass('photos') IS NOT NULL THEN
        ALTER TABLE photos ADD COLUMN IF NOT EXISTS client_id VARCHAR(64);
        ALTER TABLE photos ADD COLUMN IF NOT EXISTS upload_key VARCHAR(64);
        ALTER TABLE photos ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64);

        WITH historical AS (
            SELECT DISTINCT ON (inspection_id, client_id) id, inspection_id, client_id
            FROM photos
            WHERE client_id IS NOT NULL AND client_id <> ''
            ORDER BY inspection_id, client_id, created_at, id
        )
        UPDATE photos AS photo SET upload_key = historical.client_id
        FROM historical
        WHERE photo.id = historical.id AND photo.upload_key IS NULL
          AND NOT EXISTS (
              SELECT 1 FROM photos AS existing
              WHERE existing.inspection_id = historical.inspection_id
                AND existing.upload_key = historical.client_id
          );

        CREATE UNIQUE INDEX IF NOT EXISTS photos_inspection_id_upload_key_key
            ON photos (inspection_id, upload_key);
        CREATE UNIQUE INDEX IF NOT EXISTS photos_inspection_id_fingerprint_key
            ON photos (inspection_id, fingerprint);
    END IF;
END $$;
