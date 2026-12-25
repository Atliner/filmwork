'use strict';

/**
 * Schema/migration parity for the December 2026 account features.
 *
 * These are text-level checks: the sandbox has no MySQL, so the real DDL is
 * exercised only in CI (backend-integration.yml imports schema.sql and applies
 * every migration twice against MySQL 8 and MariaDB 11.4). What they guard is
 * the cheap, common breakage: a column added to the migration but forgotten in
 * schema.sql, or a migration statement that is not repeatable.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const schema = read('database/schema.sql');
const migration = read('database/migrations/2026-12-profile-referrals-sessions.sql');

test('fresh installs get every account-feature column', () => {
  const users = schema.match(/CREATE TABLE IF NOT EXISTS users \(([\s\S]*?)\n\) ENGINE/s)?.[1];
  assert.ok(users, 'the users table must be in schema.sql');
  for (const column of [
    'tg_photo_url', 'tg_photo_hash', 'tg_photo_synced_at',
    'referral_code', 'referred_by', 'referral_rewarded_at',
  ]) {
    assert.match(users, new RegExp(`^\\s+${column}\\b`, 'm'), `users.${column} is missing from schema.sql`);
    assert.match(migration, new RegExp(`'${column}'`), `users.${column} is missing from the migration`);
  }
});

test('fresh installs get both new tables with their uniqueness guarantees', () => {
  for (const table of ['user_sessions', 'referral_rewards']) {
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
  }
  const rewards = schema.match(/CREATE TABLE IF NOT EXISTS referral_rewards \(([\s\S]*?)\n\) ENGINE/s)?.[1];
  assert.match(rewards, /UNIQUE KEY uq_referral_invitee \(invitee_id\)/, 'an invitee can be rewarded once');
  const sessions = schema.match(/CREATE TABLE IF NOT EXISTS user_sessions \(([\s\S]*?)\n\) ENGINE/s)?.[1];
  assert.match(sessions, /PRIMARY KEY \(id\)/);
  assert.match(sessions, /KEY idx_user_sessions_user/);
  assert.match(sessions, /ON DELETE CASCADE/);
});

test('the migration is repeatable and reversible in intent', () => {
  // Every ALTER is guarded by an information_schema probe.
  const alters = migration.match(/ALTER TABLE/g) || [];
  const probes = migration.match(/SELECT COUNT\(\*\) FROM information_schema\.(columns|statistics|table_constraints)/g) || [];
  assert.ok(probes.length >= alters.length, 'every ALTER needs a matching exists-probe');
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|COLUMN|DATABASE)\b/i, 'the migration must not destroy data');
  assert.match(migration, /SET NAMES utf8mb4/);
  assert.match(migration, /SET time_zone = '\+00:00'/);
});

test('referral codes cannot collide across accounts', () => {
  assert.match(schema, /UNIQUE KEY uq_users_referral_code \(referral_code\)/);
  assert.match(migration, /'ALTER TABLE users ADD UNIQUE KEY uq_users_referral_code \(referral_code\)'/);
});

test('the Telegram photo column can hold a long public URL or path', () => {
  assert.match(schema, /tg_photo_url VARCHAR\(2048\)/);
  assert.match(schema, /tg_photo_hash VARCHAR\(32\) CHARACTER SET ascii/);
});
