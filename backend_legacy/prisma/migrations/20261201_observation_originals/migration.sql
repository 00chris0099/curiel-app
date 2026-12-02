ALTER TABLE photos
    ADD COLUMN IF NOT EXISTS original_digest varchar(64),
    ADD COLUMN IF NOT EXISTS original_format varchar(8);
