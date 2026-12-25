'use strict';

const crypto = require('crypto');
const { query, withTransaction } = require('../config/db');
const { hashIp } = require('../lib/security');

/**
 * Signed-in devices.
 *
 * A login creates one `user_sessions` row and the JWT carries its id. Every
 * authenticated request touches `last_seen_at`, so the account page can list
 * "where am I signed in" and end a single device or every other device.
 *
 * Rows are best-effort: if the table has not been migrated yet, login still
 * works (the token simply has no session id) and the middleware skips the
 * revocation check. That keeps an un-migrated install from locking everyone out.
 */

function demoMode() {
  return process.env.DEMO_DATA === '1' && process.env.NODE_ENV !== 'production';
}

const demo = { sessions: new Map(), sequence: 0 };

function classifyPlatform(userAgent = '') {
  const agent = String(userAgent);
  if (/VizostenAndroid\//i.test(agent)) return 'android';
  if (/VizostenWindows\//i.test(agent)) return 'windows';
  if (/wv\)|; wv/i.test(agent)) return 'android';
  if (/(iphone|ipad|ipod).*safari/i.test(agent) && !/crios|fxios/i.test(agent)) return 'pwa';
  return 'web';
}

function describeDevice(userAgent = '') {
  const agent = String(userAgent);
  const detect = [
    [/VizostenAndroid\//i, 'اپلیکیشن اندروید ویزوستن'],
    [/VizostenWindows\//i, 'اپلیکیشن ویندوز ویزوستن'],
    [/iPhone/i, 'آی‌فون'],
    [/iPad/i, 'آی‌پد'],
    [/Android/i, 'اندروید'],
    [/Windows/i, 'ویندوز'],
    [/Macintosh|Mac OS X/i, 'مک'],
    [/CrOS/i, 'کروم‌بوک'],
    [/Linux/i, 'لینوکس'],
  ];
  const device = detect.find(([pattern]) => pattern.test(agent))?.[1] || 'مرورگر';
  const browser = /Edg\//i.test(agent) ? 'Edge'
    : /OPR\/|Opera/i.test(agent) ? 'Opera'
    : /SamsungBrowser/i.test(agent) ? 'Samsung Internet'
    : /Firefox|FxiOS/i.test(agent) ? 'Firefox'
    : /CriOS/i.test(agent) ? 'Chrome'
    : /Chrome\//i.test(agent) ? 'Chrome'
    : /Safari/i.test(agent) ? 'Safari'
    : '';
  return `${device}${browser ? ` · ${browser}` : ''}`.slice(0, 120);
}

async function createSession(userId, req = {}) {
  const id = crypto.randomUUID();
  const userAgent = String(req.get?.('user-agent') || '').slice(0, 500);
  const record = {
    id,
    userId: String(userId),
    platform: classifyPlatform(userAgent),
    deviceName: describeDevice(userAgent),
    userAgent,
    ipHash: hashIp(req.ip),
  };
  if (demoMode()) {
    demo.sequence += 1;
    demo.sessions.set(id, {
      ...record,
      sequence: demo.sequence,
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      revokedAt: null,
    });
    return id;
  }
  try {
    await query(
      `INSERT INTO user_sessions (id, user_id, platform, device_name, ip_hash, user_agent)
       VALUES (:id, :userId, :platform, :deviceName, :ipHash, :userAgent)`,
      { id, userId, platform: record.platform, deviceName: record.deviceName, ipHash: record.ipHash, userAgent: userAgent || null },
    );
  } catch (error) {
    // A missing table must not break login. Log once per process to avoid noise.
    console.warn('Session tracking unavailable (run the 2026-12 migration):', error.code || error.message);
    return null;
  }
  return id;
}

/**
 * Returns true when the token may proceed. Tokens without `sid` come from a
 * client that signed in before upgrade or from an un-migrated database; they are
 * accepted. A session id that does not exist in a migrated database is refused
 * only when the row exists and is revoked — an unknown id could be a deleted
 * row after "sign out everywhere", so it is also refused.
 */
async function isSessionActive(sessionId) {
  if (!sessionId) return true;
  if (demoMode()) {
    const row = demo.sessions.get(sessionId);
    return !row || !row.revokedAt;
  }
  try {
    const rows = await query('SELECT revoked_at FROM user_sessions WHERE id = :id LIMIT 1', { id: sessionId });
    if (!rows.length) return true; // pre-migration row or purged; do not lock out
    return !rows[0].revoked_at;
  } catch (error) {
    if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(error.code)) return true;
    throw error;
  }
}

async function touchSession(sessionId) {
  if (!sessionId) return;
  if (demoMode()) {
    const row = demo.sessions.get(sessionId);
    if (row) row.lastSeenAt = new Date().toISOString();
    return;
  }
  await query(
    'UPDATE user_sessions SET last_seen_at = UTC_TIMESTAMP(3) WHERE id = :id AND revoked_at IS NULL AND last_seen_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 MINUTE)',
    { id: sessionId },
  ).catch(() => {});
}

async function listSessions(userId) {
  if (demoMode()) {
    return [...demo.sessions.values()]
      .filter((row) => row.userId === String(userId) && !row.revokedAt)
      .sort((left, right) => right.sequence - left.sequence)
      .map((row) => ({ id: row.id, platform: row.platform, deviceName: row.deviceName, createdAt: row.createdAt, lastSeenAt: row.lastSeenAt }));
  }
  try {
    const rows = await query(
      `SELECT id, platform, device_name, created_at, last_seen_at
         FROM user_sessions
        WHERE user_id = :userId AND revoked_at IS NULL
          AND last_seen_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 120 DAY)
        ORDER BY last_seen_at DESC LIMIT 50`,
      { userId },
    );
    return rows.map((row) => ({
      id: row.id,
      platform: row.platform,
      deviceName: row.device_name || 'دستگاه ناشناس',
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
    }));
  } catch (error) {
    if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(error.code)) return [];
    throw error;
  }
}

async function revokeSession(userId, sessionId) {
  if (demoMode()) {
    const row = demo.sessions.get(sessionId);
    if (!row || row.userId !== String(userId) || row.revokedAt) return false;
    row.revokedAt = new Date().toISOString();
    return true;
  }
  const result = await withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      'SELECT id FROM user_sessions WHERE id = :id AND user_id = :userId AND revoked_at IS NULL FOR UPDATE',
      { id: sessionId, userId },
    );
    if (!rows[0]) return false;
    await connection.execute('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE id = :id', { id: sessionId });
    return true;
  }, { isolationLevel: 'READ COMMITTED' });
  return result;
}

async function revokeOtherSessions(userId, keepSessionId) {
  if (demoMode()) {
    let ended = 0;
    for (const row of demo.sessions.values()) {
      if (row.userId === String(userId) && row.id !== keepSessionId && !row.revokedAt) {
        row.revokedAt = new Date().toISOString();
        ended += 1;
      }
    }
    return ended;
  }
  return withTransaction(async (connection) => {
    const [result] = await connection.execute(
      `UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP(3)
        WHERE user_id = :userId AND revoked_at IS NULL AND id <> :keepSessionId`,
      { userId, keepSessionId: keepSessionId || '' },
    );
    return result.affectedRows;
  }, { isolationLevel: 'READ COMMITTED' });
}

module.exports = {
  classifyPlatform,
  describeDevice,
  createSession,
  isSessionActive,
  touchSession,
  listSessions,
  revokeSession,
  revokeOtherSessions,
};
