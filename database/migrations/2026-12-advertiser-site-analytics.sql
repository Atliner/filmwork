-- Run after taking a database backup. Adds anonymous, deduplicated native playback
-- start receipts so advertiser analytics can distinguish online plays from downloads.
CREATE TABLE IF NOT EXISTS content_play_receipts (
  content_id BIGINT UNSIGNED NOT NULL,
  session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (content_id, session_id),
  KEY idx_play_receipts_content (content_id, created_at),
  CONSTRAINT fk_play_receipts_content FOREIGN KEY (content_id) REFERENCES contents(id) ON DELETE CASCADE,
  CONSTRAINT fk_play_receipts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
