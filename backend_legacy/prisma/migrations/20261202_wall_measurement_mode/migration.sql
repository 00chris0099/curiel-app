ALTER TABLE inspection_areas ADD COLUMN IF NOT EXISTS measurement_mode varchar(12)
    CHECK (measurement_mode IN ('manual', 'automatico'));
