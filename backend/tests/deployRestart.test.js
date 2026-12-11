'use strict';

/**
 * Passenger restart ordering.
 *
 * The deploy endpoint used to write `tmp/restart.txt` while its own request was
 * still open. Passenger then recycled the process before the JSON reply was
 * flushed, and the browser saw a bare platform 502 — looking like a failed
 * deploy even though every file had been written. These tests pin the ordering
 * so it cannot regress.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { deployRestartAfterResponse, requestPassengerRestart } = require('../lib/deployRestart');

function fakeResponse() {
  const res = new EventEmitter();
  res.writableEnded = false;
  res.headersSent = false;
  return res;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('the marker is not written before the response finishes', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'deploy-restart-test-'));
  const res = fakeResponse();
  try {
    const scheduled = deployRestartAfterResponse(res, dir, { delayMs: 5 });
    assert.equal(scheduled, true);
    await wait(40);
    assert.equal(fs.existsSync(path.join(dir, 'tmp', 'restart.txt')), false, 'nothing may be written while the request is open');

    res.writableEnded = true;
    res.emit('finish');
    await wait(60);
    assert.equal(fs.existsSync(path.join(dir, 'tmp', 'restart.txt')), true, 'the marker appears once the reply is flushed');
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

test('a dropped connection still schedules the restart', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'deploy-restart-test-'));
  const res = fakeResponse();
  try {
    deployRestartAfterResponse(res, dir, { delayMs: 5 });
    res.emit('close'); // client went away before `finish`
    await wait(60);
    assert.equal(fs.existsSync(path.join(dir, 'tmp', 'restart.txt')), true);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

test('repeated deploys queue at most one restart', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'deploy-restart-test-'));
  const first = fakeResponse();
  const second = fakeResponse();
  try {
    assert.equal(deployRestartAfterResponse(first, dir, { delayMs: 5 }), true);
    assert.equal(deployRestartAfterResponse(second, dir, { delayMs: 5 }), false, 'the second call is a no-op');
    first.writableEnded = true;
    first.emit('finish');
    await wait(60);
    const stamp = await fs.promises.readFile(path.join(dir, 'tmp', 'restart.txt'), 'utf8');
    assert.match(stamp.trim(), /^\d+$/);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

test('the deploy endpoint restarts only after it has answered', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  // The direct write inside the handler is what caused the platform 502.
  const handler = server.match(/app\.post\('\/api\/admin\/deploy\/github'[\s\S]*?\n\}\)\);/);
  assert.ok(handler, 'the deploy handler must exist');
  assert.doesNotMatch(handler[0], /await requestPassengerRestart\(/, 'the handler must not restart inline');
  assert.match(handler[0], /deployRestartAfterResponse\(res, __dirname\)/);
});

test('GitHub calls carry a timeout so a blocked host cannot hang the page', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  assert.match(server, /function githubRequest\(url/);
  assert.match(server, /timeout: deployTimeoutMs\(\)/);
  assert.match(server, /GITHUB_TIMEOUT/);
  // Both the API probe and the archive download go through it.
  assert.match(server, /const response = await githubRequest\(`https:\/\/api\.github\.com/);
  // Private repos must use the REST tarball endpoint, which redirects to a signed
  // codeload URL; codeload alone answers 404/403 for them even with a token.
  assert.match(server, /const archive = await githubRequest\(\s*`https:\/\/api\.github\.com\/repos\/\$\{repo\}\/tarball\/\$\{sha\}/);
  assert.match(server, /'User-Agent': 'filmwork-deploy'/);
});

test('a TLS rejection is reported as TLS, not as an unreachable network', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  assert.match(server, /GITHUB_TLS/);
  assert.match(server, /UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_VERIFY/);
  // The relaxed escape hatch must stay opt-in, never the default.
  assert.match(server, /process\.env\.DEPLOY_TLS \|\| 'strict'/);
  assert.match(server, /DEPLOY_TLS=relaxed/);
});

test('the deploy helper refuses hosts other than GitHub', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  assert.match(server, /const DEPLOY_HOSTS = new Set\(\['api\.github\.com', 'codeload\.github\.com'\]\)/);
  assert.match(server, /if \(!DEPLOY_HOSTS\.has\(parsed\.hostname\)\)/);
});

test('the helper still writes a valid marker on its own', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'deploy-restart-test-'));
  try {
    const target = await requestPassengerRestart(dir);
    const text = await fs.promises.readFile(target, 'utf8');
    assert.match(text.trim(), /^\d{10,}$/);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

test('the manual fallback command targets the configured branch, not always main', () => {
  const admin = fs.readFileSync(path.join(__dirname, '../private/admin.js'), 'utf8');
  const block = admin.match(/function deploySnippets\(branch, gitCheckout = true\) \{[\s\S]*?\n  \}/);
  assert.ok(block, 'deploySnippets must exist');
  const snippets = new Function(`${block[0]}; return deploySnippets;`)()('arena/dcc32b92-filmwork');
  // Hard-coding origin/main on a feature branch silently deploys nothing.
  assert.match(snippets['deploy-full'], /origin\/arena\/dcc32b92-filmwork/);
  assert.doesNotMatch(snippets['deploy-full'], /origin\/main/);
  assert.deepEqual(Object.keys(snippets).sort(), ['deploy-css', 'deploy-full', 'deploy-manual', 'deploy-restart']);
});

test('the panel explains platform 5xx instead of showing a bare status code', () => {
  const admin = fs.readFileSync(path.join(__dirname, '../private/admin.js'), 'utf8');
  assert.match(admin, /\[502, 504\]\.includes\(response\.status\)/);
  assert.match(admin, /response\.status === 503/);
  // The deploy error path must offer the recovery command.
  assert.match(admin, /offline \? `.*deploy-full/s);
  // The unreachable-GitHub state is shown before the buttons, from status.
  assert.match(admin, /status\.upstreamError \?/);
});

test('a private repo without a token is reported as missing auth, not a bad branch', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  // GitHub returns 404 (not 401) to an unauthenticated read of a private repo.
  assert.match(server, /GITHUB_NOT_AUTHORIZED/);
  assert.match(server, /const tokenConfigured = Boolean\(process\.env\.GITHUB_TOKEN\)/);
  assert.match(server, /این یعنی توکن تنظیم نشده/);
  // The message must point at personal settings; that page is where tokens live.
  assert.match(server, /settings\/personal-access-tokens\/new/);
  // Deploy keys come up because that is what the operator finds first.
  assert.match(server, /Deploy key/);
});

test('a missing audio migration degrades the listing instead of breaking it', () => {
  const store = fs.readFileSync(path.join(__dirname, '../services/contentStore.js'), 'utf8');
  assert.match(store, /CONTENT_COLUMN_LIST/);
  // The retry loop must recognise the field error and drop the named columns.
  assert.match(store, /error\.code !== 'ER_BAD_FIELD_ERROR'/);
  assert.match(store, /missingColumns\(error, contentColumns, 'c'\)/);
  assert.match(store, /missingColumns\(error, botUrls, 'ml'\)/);
  // An all-columns-missing case must not emit `SELECT` with nothing after it.
  assert.match(store, /contentColumns\.length === missingContent\.length/);
});

test('missingColumns extracts only the columns the server named', () => {
  const store = fs.readFileSync(path.join(__dirname, '../services/contentStore.js'), 'utf8');
  const block = store.match(/function missingColumns\(error, columns, alias\) \{[\s\S]*?\n\}/);
  assert.ok(block, 'missingColumns must exist');
  const missingColumns = new Function(`${block[0]}; return missingColumns;`)();
  const error = { sqlMessage: "Unknown column 'ml.audio_link_primary' in 'SELECT'" };
  const columns = ['tg_link_primary', 'audio_link_primary', 'audio_link_fallback_1'];
  assert.deepEqual(missingColumns(error, columns, 'ml'), ['audio_link_primary']);
  // A message naming nothing must not silently drop the whole list.
  assert.deepEqual(missingColumns({ sqlMessage: 'some other failure' }, columns, 'ml'), []);
});

test('a host without .git gets adoption steps, not failing git commands', () => {
  const admin = fs.readFileSync(path.join(__dirname, '../private/admin.js'), 'utf8');
  const block = admin.match(/function deploySnippets\(branch, gitCheckout = true\) \{[\s\S]*?\n  \}/);
  assert.ok(block, 'deploySnippets must accept the gitCheckout flag');
  const deploySnippets = new Function(`${block[0]}; return deploySnippets;`)();

  const withGit = deploySnippets('main', true);
  assert.match(withGit['deploy-full'], /git fetch origin/);
  assert.equal(withGit['deploy-adopt'], undefined, 'no adoption step when .git exists');

  const withoutGit = deploySnippets('arena/dcc32b92-filmwork', false);
  // A plain `git fetch` in a non-repo is exactly the failure the operator hit.
  assert.ok(withoutGit['deploy-adopt'], 'adoption snippet must exist');
  assert.match(withoutGit['deploy-adopt'], /git init/);
  assert.match(withoutGit['deploy-adopt'], /git remote add origin https:\/\/github\.com\/Atliner\/filmwork\.git/);
  // Must target the same branch the panel deploys, not a hard-coded main.
  assert.match(withoutGit['deploy-adopt'], /origin arena\/dcc32b92-filmwork/);
  // Adopting must keep the live tree, not wipe it.
  assert.match(withoutGit['deploy-adopt'], /git reset --mixed FETCH_HEAD/);
  assert.doesNotMatch(withoutGit['deploy-adopt'], /reset --hard/);
  // Pasting a multi-line block makes git's credential prompt eat the next lines
  // (the operator saw "Password for 'https://git%20reset...'").
  assert.doesNotMatch(withoutGit['deploy-adopt'], /\n/, 'adoption must be a single line');
  // A private repo needs both an authenticated form and a no-persist variant.
  assert.match(withoutGit['deploy-auth'], /YOUR_TOKEN@github\.com/);
  assert.match(withoutGit['deploy-auth-once'], /http\.extraheader/);
  assert.doesNotMatch(withoutGit['deploy-auth-once'], /\n/, 'one-off fetch must stay on one line');
});

test('the status endpoint reports whether the host is a git checkout', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  assert.match(server, /gitCheckout: fs\.existsSync\(path\.join\(appRoot, '\.git'\)\)/);
  const admin = fs.readFileSync(path.join(__dirname, '../private/admin.js'), 'utf8');
  // The panel must branch on it, and warn before offering doomed commands.
  assert.match(admin, /deploySnippets\(status\.branch, status\.gitCheckout !== false\)/);
  assert.match(admin, /status\.gitCheckout === false/);
  assert.match(admin, /این پوشه مخزن گیت نیست/);
});

test('a second domain works without being listed in .env', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  // Origin host === request Host means same-origin, whatever alias is in .env.
  assert.match(server, /function originAllowed\(origin, req\)/);
  assert.match(server, /new URL\(clean\)\.host\.toLowerCase\(\) === String\(req\.headers\.host \|\| ''\)\.toLowerCase\(\)/);
  // A genuinely foreign origin must still be refused.
  assert.match(server, /ORIGIN_REJECTED/);
  // And an explicit allowlist entry still short-circuits.
  assert.match(server, /if \(allowedOrigins\.has\(clean\)\) return true;/);
});

test('CORS_ORIGINS accepts a comma-separated list of domains', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  const block = server.match(/const allowedOrigins = new Set\([\s\S]*?\);/);
  assert.ok(block, 'allowlist construction must exist');
  assert.match(block[0], /\.split\(','\)/);
  assert.match(block[0], /CORS_ORIGINS \|\| process\.env\.APP_URL/);
});
