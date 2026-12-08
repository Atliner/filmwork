-- Filmwork: Telegram profile photos, referral program and active-session control.
--
-- Additive and repeatable: every statement checks information_schema or uses
-- CREATE TABLE IF NOT EXISTS, so running the file twice is safe. Back up first.
-- Apply after all 2026-11 migrations, then reload the application.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET time_zone = '+00:00';

-- ---------------------------------------------------------------------------
-- users: Telegram profile photo and referral fields
-- ---------------------------------------------------------------------------
SET @exists_col = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='users' AND column_name='tg_photo_url');
SET @sql = IF(@exists_col=0, 'ALTER TABLE users ADD COLUMN tg_photo_url VARCHAR(2048) NULL AFTER status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_col = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='users' AND column_name='tg_photo_hash');
SET @sql = IF(@exists_col=0, 'ALTER TABLE users ADD COLUMN tg_photo_hash VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER tg_photo_url', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_col = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='users' AND column_name='tg_photo_synced_at');
SET @sql = IF(@exists_col=0, 'ALTER TABLE users ADD COLUMN tg_photo_synced_at TIMESTAMP(3) NULL AFTER tg_photo_hash', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_col = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='users' AND column_name='referral_code');
SET @sql = IF(@exists_col=0, 'ALTER TABLE users ADD COLUMN referral_code VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER tg_photo_synced_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_col = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='users' AND column_name='referred_by');
SET @sql = IF(@exists_col=0, 'ALTER TABLE users ADD COLUMN referred_by BIGINT UNSIGNED NULL AFTER referral_code', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_col = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='users' AND column_name='referral_rewarded_at');
SET @sql = IF(@exists_col=0, 'ALTER TABLE users ADD COLUMN referral_rewarded_at TIMESTAMP(3) NULL AFTER referred_by', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_idx = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='users' AND index_name='uq_users_referral_code');
SET @sql = IF(@exists_idx=0, 'ALTER TABLE users ADD UNIQUE KEY uq_users_referral_code (referral_code)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_idx = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='users' AND index_name='idx_users_referred_by');
SET @sql = IF(@exists_idx=0, 'ALTER TABLE users ADD KEY idx_users_referred_by (referred_by)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists_fk = (SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='users' AND constraint_name='fk_users_referred_by');
SET @sql = IF(@exists_fk=0, 'ALTER TABLE users ADD CONSTRAINT fk_users_referred_by FOREIGN KEY (referred_by) REFERENCES users(id) ON DELETE SET NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- Active sessions and the referral ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_sessions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  platform ENUM('web', 'android', 'windows', 'pwa', 'other') NOT NULL DEFAULT 'web',
  device_name VARCHAR(120) NULL,
  ip_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  user_agent VARCHAR(500) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  revoked_at TIMESTAMP(3) NULL,
  PRIMARY KEY (id),
  KEY idx_user_sessions_user (user_id, revoked_at, last_seen_at),
  CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS referral_rewards (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  referrer_id BIGINT UNSIGNED NOT NULL,
  invitee_id BIGINT UNSIGNED NOT NULL,
  reward_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_referral_invitee (invitee_id),
  KEY idx_referral_referrer (referrer_id, created_at),
  CONSTRAINT fk_referral_referrer FOREIGN KEY (referrer_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_referral_invitee FOREIGN KEY (invitee_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
