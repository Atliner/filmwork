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
  assert.match(server, /const archive = await githubRequest\(\s*`https:\/\/codeload\.github\.com/);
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
  const block = admin.match(/function deploySnippets\(branch\) \{[\s\S]*?\n  \}/);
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
