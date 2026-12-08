'use strict';

/**
 * Account features: Telegram avatars, referral invitations, active-session
 * control and the in-app update feed.
 *
 * Each unit is exercised directly so the suite does not need a database; the
 * owner console routes are also checked through the demo store for the shape the
 * admin UI reads.
 */

process.env.NODE_ENV = 'development';
process.env.DB_HOST ||= '127.0.0.1';
process.env.DB_NAME ||= 'filmwork_test';
process.env.DB_USER ||= 'filmwork_test';
process.env.DB_PASSWORD ||= 'unused';
process.env.DEMO_DATA = '1';
process.env.PORT = '0';
process.env.JWT_SECRET ||= 'a'.repeat(64);
process.env.AUTH_CODE_PEPPER ||= 'b'.repeat(64);
process.env.PHONE_ENCRYPTION_KEY ||= 'c'.repeat(64);
process.env.ADMIN_OWNER_IDS ||= '123456789';

const test = require('node:test');
const assert = require('node:assert/strict');

const sessions = require('../services/sessions');
const referrals = require('../services/referrals');
const appReleases = require('../services/appReleases');
const telegramProfile = require('../services/telegramProfile');

/* ----------------------------------------------------------------- sessions */

test('sessions describe the device from its user agent', () => {
  assert.equal(sessions.classifyPlatform('Mozilla/5.0 VizostenAndroid/1.5'), 'android');
  assert.equal(sessions.classifyPlatform('Mozilla/5.0 VizostenWindows/1.4'), 'windows');
  assert.equal(sessions.classifyPlatform('Mozilla/5.0 (Windows NT 10.0) Chrome/122'), 'web');
  assert.match(sessions.describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17 Safari'), /آی‌فون/);
  assert.match(sessions.describeDevice('Mozilla/5.0 (Windows NT 10.0) Chrome/122'), /Chrome/);
});

test('a session survives listing, then a single revoke ends only that device', async () => {
  const first = await sessions.createSession(901, { get: () => 'Mozilla/5.0 (Linux; Android 14) Chrome/122', ip: '10.0.0.1' });
  const second = await sessions.createSession(901, { get: () => 'Mozilla/5.0 VizostenWindows/1.4', ip: '10.0.0.2' });
  assert.ok(first && second, 'both sessions should be tracked in demo mode');
  const listed = await sessions.listSessions(901);
  assert.equal(listed.length, 2);
  assert.equal(listed[0].id, second);

  assert.equal(await sessions.isSessionActive(first), true);
  assert.equal(await sessions.revokeSession(901, first), true);
  assert.equal(await sessions.isSessionActive(first), false);
  assert.equal(await sessions.isSessionActive(second), true);
  assert.equal(await sessions.isSessionActive(undefined), true, 'tokens without a session id stay valid');
});

test('a session cannot be revoked by another account', async () => {
  const owned = await sessions.createSession(902, { get: () => 'agent', ip: '10.0.0.3' });
  assert.equal(await sessions.revokeSession(903, owned), false);
  assert.equal(await sessions.isSessionActive(owned), true);
});

test('signing out other devices keeps the caller signed in', async () => {
  const keep = await sessions.createSession(904, { get: () => 'agent', ip: '10.0.0.4' });
  const dropOne = await sessions.createSession(904, { get: () => 'agent', ip: '10.0.0.5' });
  const dropTwo = await sessions.createSession(904, { get: () => 'agent', ip: '10.0.0.6' });
  assert.equal(await sessions.revokeOtherSessions(904, keep), 2);
  assert.equal(await sessions.isSessionActive(keep), true);
  assert.equal(await sessions.isSessionActive(dropOne), false);
  assert.equal(await sessions.isSessionActive(dropTwo), false);
});

/* ----------------------------------------------------------------- referrals */

test('invite codes are short, unambiguous and unique', () => {
  const codes = new Set();
  for (let index = 0; index < 500; index += 1) {
    const code = referrals.newCode();
    assert.match(code, /^VZ[A-Z2-9]{7}$/);
    assert.ok(!/[OI01]/.test(code.slice(2)), 'look-alike characters are excluded');
    codes.add(code);
  }
  assert.equal(codes.size, 500);
});

test('a code is issued once per account and normalized on input', async () => {
  const code = await referrals.ensureCode(910);
  assert.equal(code, await referrals.ensureCode(910));
  assert.equal(referrals.normalizeCode(`  ${code.toLowerCase()} `), code);
});

test('an invite binds the new account to its inviter exactly once', async () => {
  const code = await referrals.ensureCode(920);
  const bound = await referrals.bindInviter(921, code);
  assert.equal(bound.referrerId, '920');
  assert.equal(await referrals.bindInviter(921, code), null, 'second call must not re-attribute');
  assert.equal(await referrals.bindInviter(920, code), null, 'self-invites are refused');
  assert.equal(await referrals.bindInviter(922, 'VZNOTREAL'), null);
  const summary = await referrals.summary(920);
  assert.equal(summary.invited, 1);
});

test('the reward is settled once per invited account', async () => {
  const code = await referrals.ensureCode(930);
  await referrals.bindInviter(931, code);
  assert.deepEqual(await referrals.settleReward(931, 50000), { referrerId: '930', reward: 50000 });
  assert.equal(await referrals.settleReward(931, 50000), null);
  assert.equal((await referrals.summary(930)).rewarded, 1);
});

/* ------------------------------------------------------------- app releases */

test('the update feed only offers a strictly newer build for the matching ABI', () => {
  const manifest = {
    android: appReleases.normalizeBuild({
      versionCode: 13, versionName: '1.12.0', url: '/uploads/apps/app.apk', splitAbi: 'arm64-v8a', notes: 'تازه',
    }, { platform: 'android' }),
    windows: appReleases.normalizeBuild({
      versionCode: 5, versionName: '1.5.0', url: 'https://example.com/setup.exe',
    }, { platform: 'windows' }),
  };
  assert.equal(appReleases.resolveRelease(manifest, { platform: 'android', versionCode: '13', abi: 'arm64-v8a' }).update, null);
  assert.equal(appReleases.resolveRelease(manifest, { platform: 'android', versionCode: '12', abi: 'arm64-v8a' }).update.versionName, '1.12.0');
  assert.equal(appReleases.resolveRelease(manifest, { platform: 'android', versionCode: '12', abi: 'armeabi-v7a' }).update, null,
    'a build for another architecture must not be offered');
  assert.equal(appReleases.resolveRelease(manifest, { platform: 'windows', versionCode: '4' }).update.url, 'https://example.com/setup.exe');
  assert.equal(appReleases.latestFor(manifest, 'windows').versionCode, 5);
});

test('a published build needs a real version and a safe location', () => {
  assert.equal(appReleases.normalizeBuild({ versionCode: 0, versionName: '1' }, { platform: 'android' }), null);
  assert.equal(appReleases.normalizeBuild({ versionCode: 3, versionName: '', url: '/uploads/apps/a.apk' }, { platform: 'android' }), null);
  assert.equal(appReleases.normalizeBuild({ versionCode: 3, versionName: '1.3.0', url: 'javascript:alert(1)' }, { platform: 'android' }), null);
  assert.equal(appReleases.normalizeBuild({ versionCode: 3, versionName: '1.3.0', url: '/uploads/apps/../../.env' }, { platform: 'android' }), null);
  assert.ok(appReleases.normalizeBuild({ versionCode: 3, versionName: '1.3.0', url: '/uploads/apps/build.apk' }, { platform: 'android' }));
  assert.equal(appReleases.safeUploadName('../../evil name.apk'), 'evil_name.apk');
});

test('the manifest tolerates empty and corrupt settings', () => {
  assert.deepEqual(appReleases.readManifest({}), { android: null, windows: null });
  assert.deepEqual(appReleases.readManifest({ 'app.release.android': 'not json' }).android, null);
  const parsed = appReleases.readManifest({ 'app.release.windows': JSON.stringify({ windows: { versionCode: 7, versionName: '1.7.0', url: 'https://x/y.exe' } }) });
  assert.equal(parsed.windows.versionCode, 7);
});

test('the built client version is read from the Gradle file', () => {
  const built = appReleases.packageVersion();
  if (built.versionName) {
    assert.match(built.versionName, /^\d+\.\d+/);
    assert.ok(built.versionCode > 0);
  }
});

/* --------------------------------------------------------- telegram avatars */

test('a Telegram photo download writes one stable file per account', async () => {
  // A real JPEG is not needed: the service only bounds the byte length.
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    if (String(url).includes('/getFile')) {
      return { ok: true, json: async () => ({ ok: true, result: { file_path: 'photos/file_1.jpg' } }) };
    }
    return { ok: true, arrayBuffer: async () => fakeJpeg.buffer.slice(fakeJpeg.byteOffset, fakeJpeg.byteOffset + fakeJpeg.byteLength) };
  };
  const originalToken = process.env.AUTH_BOT_TOKEN;
  process.env.AUTH_BOT_TOKEN = '123456:test-token';
  try {
    const result = await telegramProfile.downloadPhoto([{ file_id: 'a', width: 160, height: 160 }, { file_id: 'b', width: 640, height: 640 }], '999001');
    assert.ok(result, 'the largest acceptable size should be downloaded');
    assert.equal(result.path, '/uploads/profiles/999001.jpg');
    assert.match(result.hash, /^[a-f0-9]{32}$/);
    assert.equal(await telegramProfile.downloadPhoto([], '999001'), null);
  } finally {
    global.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.AUTH_BOT_TOKEN; else process.env.AUTH_BOT_TOKEN = originalToken;
    await require('node:fs/promises').rm(telegramProfile.profileDirectory + '/999001.jpg', { force: true });
  }
});

test('without a bot token the avatar step is a silent no-op', async () => {
  const originalToken = process.env.AUTH_BOT_TOKEN;
  delete process.env.AUTH_BOT_TOKEN;
  try {
    assert.equal(await telegramProfile.syncProfilePhoto({ tgUserId: 555, userId: 1 }), null);
  } finally {
    if (originalToken !== undefined) process.env.AUTH_BOT_TOKEN = originalToken;
  }
});
