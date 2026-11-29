-- Back up before applying. This table contains only unapproved edits; the
-- published campaign and its financial history remain in their existing tables.
CREATE TABLE IF NOT EXISTS ad_campaign_edits (
  ad_id BIGINT UNSIGNED NOT NULL,
  revision_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payload JSON NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (ad_id),
  UNIQUE KEY uq_ad_campaign_edit_revision (revision_id),
  CONSTRAINT fk_ad_campaign_edit_ad FOREIGN KEY (ad_id) REFERENCES ads(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sessions from an earlier approved creative must not charge a later rate.
SET @has_creative_revision = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ads' AND column_name='creative_revision');
SET @sql = IF(@has_creative_revision=0, 'ALTER TABLE ads ADD COLUMN creative_revision INT UNSIGNED NOT NULL DEFAULT 0 AFTER review_note', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
