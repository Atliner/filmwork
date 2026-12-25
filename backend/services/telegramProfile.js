'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { query } = require('../config/db');

/**
 * Telegram profile photos.
 *
 * The login bot already knows who the visitor is, so the site can show the real
 * Telegram avatar instead of a fixed initial. The photo is fetched with the bot
 * token, stored under `uploads/profiles/` and served by the existing static
 * `/uploads` route; the browser URL is what the UI uses.
 *
 * Failures are never fatal: a closed profile, a missing token or a blocked
 * download simply leaves the initial-letter avatar in place.
 */

const uploadDirectory = path.join(__dirname, '..', 'uploads');
const profileDirectory = path.join(uploadDirectory, 'profiles');

function botToken() {
  return String(process.env.AUTH_BOT_TOKEN || '').trim();
}

async function telegram(method, payload) {
  const token = botToken();
  if (!token) return null;
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  const data = await response.json().catch(() => null);
  if (!data?.ok) return null;
  return data.result;
}

function profilePathFor(tgUserId, extension = '.jpg') {
  return path.join(profileDirectory, `${String(tgUserId).replace(/[^0-9-]/g, '')}${extension}`);
}

/** Telegram serves photos as JPEG; a size-appropriate variant is used. */
async function downloadPhoto(photos, tgUserId) {
  if (!Array.isArray(photos) || !photos.length) return null;
  const sizes = photos.sort((a, b) => Number(b.width || 0) * Number(b.height || 0) - Number(a.width || 0) * Number(a.height || 0));
  const photo = sizes.find((item) => Number(item.width || 0) <= 640) || sizes[sizes.length - 1];
  const file = await telegram('getFile', { file_id: photo.file_id });
  if (!file?.file_path) return null;
  const url = `https://api.telegram.org/file/bot${botToken()}/${file.file_path}`;
  const response = await fetch(url);
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) return null;
  fs.mkdirSync(profileDirectory, { recursive: true, mode: 0o750 });
  const target = profilePathFor(tgUserId);
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  await fs.promises.writeFile(temporary, bytes);
  await fs.promises.rename(temporary, target);
  return { path: `/uploads/profiles/${path.basename(target)}`, hash: crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32) };
}

/**
 * Refreshes the avatar for one Telegram account.
 * @param {object} options
 * @param {number|string} options.tgUserId Telegram user id
 * @param {number|string} options.userId database id (for rows)
 */
async function syncProfilePhoto({ tgUserId, userId }) {
  if (!botToken() || !tgUserId) return null;
  const photos = await telegram('getUserProfilePhotos', { user_id: Number(tgUserId), limit: 1 });
  if (!photos || !photos.total_count) {
    // Nothing to store; keep whatever the row already has.
    return null;
  }
  const downloaded = await downloadPhoto(photos.photos?.[0], tgUserId);
  if (!downloaded) return null;
  await query(
    `UPDATE users SET tg_photo_url = :url, tg_photo_hash = :hash, tg_photo_synced_at = UTC_TIMESTAMP(3)
     WHERE id = :id`,
    { url: downloaded.path, hash: downloaded.hash, id: userId },
  ).catch((error) => console.warn('Profile photo could not be saved:', error.code || error.message));
  return downloaded.path;
}

async function photoUrlFor(tgUserId) {
  try {
    const rows = await query('SELECT tg_photo_url FROM users WHERE tg_user_id = :tgUserId LIMIT 1', { tgUserId });
    return rows[0]?.tg_photo_url || null;
  } catch {
    return null;
  }
}

module.exports = { syncProfilePhoto, photoUrlFor, downloadPhoto, profileDirectory };
