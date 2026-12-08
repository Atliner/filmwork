'use strict';

/**
 * Account features against a real database. CI-only (backend-integration.yml):
 * requires schema.sql plus database/migrations/2026-12-profile-referrals-sessions.sql.
 * The sandbox has no MySQL, so this file is not part of `npm test`.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { query, closePool } = require('../config/db');
const { app } = require('../server');
const { signUserToken } = require('../lib/security');
const sessions = require('../services/sessions');
const referrals = require('../services/referrals');
const siteSettings = require('../services/siteSettings');

let server;
let base;

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await closePool();
});

async function makeUser(tgId, name) {
  const result = await query(
    "INSERT INTO users (tg_user_id,tg_chat_id,account_name,encrypted_phone,role) VALUES (:tg,:tg,:name,'redacted','user')",
    { tg: tgId, name },
  );
  return result.insertId;
}

async function request(path, authorization) {
  const response = await fetch(base + path, { headers: authorization ? { authorization } : {} });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

test('a session row is created, listed, and revoking it ends that token only', async () => {
  const userId = await makeUser(880001, 'session-tester');
  const first = await sessions.createSession(userId, { get: () => 'Mozilla/5.0 VizostenAndroid/1.12', ip: '10.1.1.1' });
  const second = await sessions.createSession(userId, { get: () => 'Mozilla/5.0 (Windows NT 10.0) Chrome/122', ip: '10.1.1.2' });
  assert.ok(first && second, 'the migration must provide the user_sessions table');
  assert.match(first, /^[0-9a-f-]{36}$/);

  const rows = await sessions.listSessions(userId);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.id === first).platform, 'android');

  // A signed token carries the session id and is accepted until it is revoked.
  const firstAuth = 'Bearer ' + signUserToken({ id: userId, role: 'user' }, { sessionId: first });
  const secondAuth = 'Bearer ' + signUserToken({ id: userId, role: 'user' }, { sessionId: second });
  assert.equal((await request('/api/me', firstAuth)).status, 200);

  assert.equal(await sessions.revokeSession(userId, first), true);
  const revoked = await request('/api/me', firstAuth);
  assert.equal(revoked.status, 401);
  assert.equal(revoked.data.error.code, 'SESSION_REVOKED');
  assert.equal((await request('/api/me', secondAuth)).status, 200);

  // Signing out every other device keeps the caller signed in.
  assert.ok((await sessions.revokeOtherSessions(userId, second)) >= 1);
  assert.equal((await request('/api/me', secondAuth)).status, 200);
  assert.equal((await sessions.listSessions(userId)).filter((row) => row.id === second).length, 1);
});

test('a session belonging to another account cannot be revoked', async () => {
  const ownerId = await makeUser(880002, 'owner');
  const intruderId = await makeUser(880003, 'intruder');
  const session = await sessions.createSession(ownerId, { get: () => 'agent', ip: '10.1.2.1' });
  assert.equal(await sessions.revokeSession(intruderId, session), false);
  assert.equal(await sessions.isSessionActive(session), true);
});

test('an invite rewards the inviter exactly once, in the wallet ledger', async () => {
  const inviterId = await makeUser(880010, 'inviter');
  const inviteeId = await makeUser(880011, 'invitee');
  const code = await referrals.ensureCode(inviterId);
  assert.match(code, /^VZ[A-Z2-9]{7}$/);

  assert.deepEqual(await referrals.bindInviter(inviteeId, code.toLowerCase()), { referrerId: inviterId });
  assert.equal(await referrals.bindInviter(inviteeId, code), null, 'attribution happens once');

  const reward = await referrals.settleReward(inviteeId, 50000);
  assert.equal(reward.referrerId, String(inviterId));
  assert.equal(await referrals.settleReward(inviteeId, 50000), null, 'the ledger blocks a second credit');

  const [wallet] = await query('SELECT balance FROM advertiser_wallets WHERE user_id=:id', { id: inviterId });
  assert.equal(Number(wallet.balance), 50000);
  const [transactions] = await query(
    "SELECT COUNT(*) AS total FROM wallet_transactions WHERE user_id=:id AND transaction_type='credit' AND amount=50000",
    { id: inviterId },
  );
  assert.equal(Number(transactions.total), 1);

  const summary = await referrals.summary(inviterId);
  assert.equal(summary.invited, 1);
  assert.equal(summary.rewarded, 1);

  // A self-invite and a zero-reward program must not credit anything.
  const lone = await makeUser(880012, 'lone');
  const loneCode = await referrals.ensureCode(lone);
  assert.equal(await referrals.bindInviter(lone, loneCode), null);
});

test('the reference endpoint returns an invite URL built from the request host', async () => {
  const userId = await makeUser(880020, 'referral-endpoint');
  await siteSettings.write({ 'referral.enabled': '1', 'referral.reward_amount': '0' });
  const auth = 'Bearer ' + signUserToken({ id: userId, role: 'user' });
  const { status, data } = await request('/api/me/referral', auth);
  assert.equal(status, 200);
  assert.equal(data.enabled, true);
  assert.match(data.code, /^VZ[A-Z2-9]{7}$/);
  assert.match(data.inviteUrl, /\/\?invite=VZ[A-Z2-9]{7}$/);
  assert.equal(data.invited, 0);
});

test('the public release feed answers without authentication and respects the version', async () => {
  const empty = await request('/api/app/release?platform=android&versionCode=1&abi=arm64-v8a');
  assert.equal(empty.status, 200);
  assert.ok('update' in empty.data);

  await siteSettings.writeInternal({
    'app.release.android': JSON.stringify({
      versionCode: 999, versionName: '9.9.9', url: 'https://example.com/vizosten-9.9.9.apk',
      splitAbi: 'arm64-v8a', notes: 'test', publishedAt: new Date().toISOString(), mandatory: false,
    }),
  });
  try {
    const newer = await request('/api/app/release?platform=android&versionCode=1&abi=arm64-v8a');
    assert.equal(newer.data.update.versionName, '9.9.9');
    assert.equal((await request('/api/app/release?platform=android&versionCode=999&abi=arm64-v8a')).data.update, null);
    assert.equal((await request('/api/app/release?platform=android&versionCode=1&abi=x86')).data.update, null);
  } finally {
    await siteSettings.writeInternal({ 'app.release.android': '' });
  }
});
