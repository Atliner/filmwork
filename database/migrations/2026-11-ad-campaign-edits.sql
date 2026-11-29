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
