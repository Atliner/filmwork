'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Vizosten browser and PWA branding reference shipped assets', () => {
  const html = read('frontend/index.html');
  const manifest = JSON.parse(read('frontend/manifest.webmanifest'));
  assert.match(html, /<title>Vizosten \| ویزوستن<\/title>/);
  assert.match(html, /href="\/favicon.ico"/);
  const header = html.match(/<header\b[\s\S]*?<\/header>/)?.[0];
  assert.ok(header);
  assert.match(header, /<span class="brand-name">Vizosten<\/span>/);
  assert.doesNotMatch(header, /<img\b/);
  assert.doesNotMatch(html, /سینمای شخصی شما/);
  const worker = read('frontend/sw.js');
  for (const asset of ['/styles.css?v=25', '/app.js?v=28', '/boot.js?v=1']) {
    assert.ok(html.includes(asset));
    assert.ok(worker.includes(asset));
  }
  assert.match(worker, /SHELL_PATHS\.has\(url\.pathname\)/);
  assert.equal(manifest.name, 'Vizosten | ویزوستن');
  for (const file of ['frontend/favicon.ico', 'frontend/icons/icon-192.png', 'frontend/icons/icon-512.png', 'frontend/icons/splash.jpg']) {
    assert.ok(fs.statSync(path.join(root, file)).size > 0, file);
  }
  assert.match(html, /src="\/icons\/splash.jpg"/);
  assert.match(read('frontend/app.js'), /document\.title = 'Vizosten \| ویزوستن'/);
});

test('native Android consumes insets after applying them to its content', () => {
  const activity = read('apps/android/app/src/main/java/com/filmwork/app/MainActivity.java');
  assert.match(activity, /content\.setPadding\(left, top, right, bottom\)/);
  assert.match(activity, /return WindowInsets\.CONSUMED/);
  assert.match(activity, /consumeDisplayCutout\(\)/);
  assert.match(activity, /MAX_SPLASH_MS = 3500/);
});

test('Windows release does not open a console and retains native window controls', () => {
  const main = read('apps/desktop/src-tauri/src/main.rs');
  const config = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json'));
  assert.match(main, /windows_subsystem = "windows"/);
  assert.notEqual(config.app.windows[0].decorations, false);
  assert.match(read('apps/desktop/src-tauri/src/lib.rs'), /DwmSetWindowAttribute/);
});

test('the top bar hides on scroll but never strands the user', () => {
  const app = read('frontend/app.js');
  const css = read('frontend/tailwind.css');
  // Telegram-style chrome: slide away going down, return going up.
  assert.match(app, /function watchHeader\(\)/);
  assert.match(app, /header\.classList\.add\('is-hidden'\)/);
  assert.match(app, /header\.classList\.remove\('is-hidden'\)/);
  // A jittery touch screen must not flicker the bar.
  assert.match(app, /Math\.abs\(delta\) < 8/);
  // It must always be visible at the top of the page.
  assert.match(app, /const atTop = y < 64/);
  assert.match(css, /\.site-header\.is-hidden \{ transform:translateY\(-100%\); \}/);
  // Respect reduced motion rather than sliding under the user's feet.
  assert.match(css, /prefers-reduced-motion:reduce\) \{ \.site-header \{ transition:none; \}/);
});

test('no page ships an inline <script> the CSP would refuse', () => {
  // The server sends `script-src 'self'` (backend/server.js). An inline block is
  // silently dropped by the browser, which is exactly how the splash screen once
  // covered a fully working app: the only code that removed #app-splash was inline.
  const server = read('backend/server.js');
  assert.match(server, /scriptSrc: \["'self'"\]/, 'this test assumes inline scripts are disallowed');
  for (const page of ['frontend/index.html', 'backend/private/admin.html']) {
    const html = read(page);
    const inline = html.match(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/g) || [];
    assert.deepEqual(inline.map((tag) => tag.slice(0, 60)), [], `${page} must not rely on inline scripts`);
  }
});

test('health reports which build is running', () => {
  // "I deployed and nothing changed" must be answerable without an admin login:
  // the booted build id and the asset versions the running process serves.
  const server = read('backend/server.js');
  assert.match(server, /build:\s*\{\s*id: BUILD_ID/);
  assert.match(server, /assetVersions: \{ styles: 25, app: 28, boot: 1 \}/);
  // The ids must match what index.html actually asks for, or the marker lies.
  const html = read('frontend/index.html');
  assert.match(html, /\/styles\.css\?v=25/);
  assert.match(html, /\/app\.js\?v=28/);
  assert.match(html, /\/boot\.js\?v=1/);
});

test('the splash is dismissed from a file, not an inline block', () => {
  const html = read('frontend/index.html');
  const boot = read('frontend/boot.js');
  // boot.js must load BEFORE app.js: app.js calls window.__vizostenSplashDone.
  assert.match(html, /<script src="\/boot\.js\?v=1" defer><\/script>\s*<script src="\/campaign-date\.js/);
  // It is the only thing that can remove the splash, so it must do so on a timer
  // even when the SPA never boots.
  assert.match(boot, /splash\.remove\(\)/);
  assert.match(boot, /setTimeout\(finish, 4200\)/);
  assert.match(boot, /window\.__vizostenSplashDone = finish/);
  // The 14s watchdog still replaces the skeleton with a retry panel.
  assert.match(boot, /boot-failure/);
  assert.match(boot, /boot-retry/);
});

test('the SPA can never leave the loading skeleton on screen forever', () => {
  const app = read('frontend/app.js');
  const html = read('frontend/index.html');
  // A request with no deadline used to block the first paint indefinitely.
  assert.match(app, /new AbortController\(\)/);
  assert.match(app, /NETWORK_TIMEOUT/);
  assert.match(app, /clearTimeout\(timer\)/);
  // The skeleton is cleared in `finally`, and nothing may run before the try.
  assert.match(app, /try \{\s*rememberInviteCode\(\);/);
  assert.match(app, /finally \{\s*loader\?\.remove\(\);/);
  // If the script never boots at all, boot.js shows a retry panel.
  assert.match(read('frontend/boot.js'), /boot-failure/);
  assert.match(read('frontend/boot.js'), /boot-retry/);
});
