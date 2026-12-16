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
  for (const asset of ['/styles.css?v=31', '/app.js?v=30', '/boot.js?v=4']) {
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

test('native Android draws edge to edge under the system bars, like Telegram', () => {
  const activity = read('apps/android/app/src/main/java/com/filmwork/app/MainActivity.java');
  const css = read('frontend/tailwind.css');
  // Padding the WebView out of the status/navigation bars left two flat black
  // strips: the page never reached the edge and CSS never saw a safe-area inset.
  // The bars must now be overlapped, with the insets handed to CSS instead.
  assert.match(activity, /WindowCompat\.setDecorFitsSystemWindows\(getWindow\(\), false\)/);
  assert.match(activity, /ViewCompat\.setOnApplyWindowInsetsListener\(root/);
  assert.match(activity, /return insets;/, 'system insets must continue through the hierarchy');
  // Status, navigation, cutout and IME are calculated separately using the
  // AndroidX compatibility API, including stable insets on gesture navigation.
  assert.match(activity, /Type\.systemBars\(\) \| WindowInsetsCompat\.Type\.displayCutout\(\)/);
  assert.match(activity, /getInsetsIgnoringVisibility\(barsType\)/);
  assert.match(activity, /Type\.navigationBars\(\)/);
  assert.match(activity, /Type\.ime\(\)/);
  assert.match(activity, /content\.setPadding\(safe\.left, 0, safe\.right, keyboard\)/);
  assert.match(activity, /--native-safe-top/);
  assert.match(activity, /--native-safe-bottom/);
  assert.match(css, /--safe-top: var\(--native-safe-top, env\(safe-area-inset-top, 0px\)\)/);
  assert.match(css, /--safe-bottom: var\(--native-safe-bottom, env\(safe-area-inset-bottom, 0px\)\)/);
  // Two native, touch-transparent gradient views sit above the WebView and are
  // anchored to the root rather than scrolling with its content.
  assert.match(activity, /new SystemBarGradientView\(this, true\)/);
  assert.match(activity, /new SystemBarGradientView\(this, false\)/);
  assert.match(activity, /root\.addView\(topBarGradient/);
  assert.match(activity, /root\.addView\(bottomBarGradient/);
  assert.match(activity, /new LinearGradient\(0, 0, 0, height, colors, STOPS/);
  assert.match(activity, /setClickable\(false\)/);
  assert.match(activity, /bottomBarGradient\.setVisibility\(imeVisible \? View\.GONE : View\.VISIBLE\)/);
  assert.match(activity, /native-system-bar-gradients/);
  assert.match(css, /html\.native-system-bar-gradients \.status-veil \{ display:none; \}/);
  // Telegram disables the platform's automatic status/navigation contrast
  // scrims and enables content into display cutouts. Without this, Android can
  // put a black slab on top of the transparent window even when CSS is glassy.
  assert.match(activity, /setStatusBarContrastEnforced\(false\)/);
  assert.match(activity, /setNavigationBarContrastEnforced\(false\)/);
  assert.match(activity, /LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS/);
  assert.match(activity, /setStatusBarColor\(Color\.TRANSPARENT\)/);
  assert.match(activity, /setNavigationBarColor\(Color\.TRANSPARENT\)/);
  assert.match(activity, /setNavigationBarDividerColor\(Color\.TRANSPARENT\)/);
  assert.match(activity, /MAX_SPLASH_MS = 3500/);
  // No debug chip floats over the artwork any more.
  assert.doesNotMatch(activity, /diagnostics\.setText\("عیب‌یابی"\)/);
  assert.match(activity, /"diagnostics"\.equals\(action\)/);
});

test('a failing emulator run can never cost the release its APKs', () => {
  // Two real failures shaped this: an instrumented test that did not compile
  // (ActivityScenario has no getActivity) and an emulator step ordered before
  // assembleRelease, so a device-specific assertion left the job with zero APKs.
  const workflow = read('.github/workflows/build-apps.yml');
  const build = workflow.indexOf('name: Build APKs');
  const emulator = workflow.indexOf('name: Exercise native playback on Android emulator');
  assert.ok(build > 0 && emulator > 0, 'both steps must exist');
  assert.ok(build < emulator, 'assembleRelease must run before the emulator, so an emulator failure cannot take the APKs with it');
  assert.match(workflow, /build_desktop:[\s\S]*?default: false/);
  assert.match(workflow, /windows:\s+if: \$\{\{ inputs\.build_desktop \}\}/);
  // The UI test is not part of the release gate any more: a layout assertion that
  // depends on a simulated status bar must not block shipping.
  assert.doesNotMatch(read('apps/android/run-release-test.sh'), /NativeEdgeToEdgeTest/);
  assert.equal(fs.existsSync(path.join(root, 'apps/android/app/src/androidTest/java/com/filmwork/app/NativeEdgeToEdgeTest.java')), false);
});

test('the top bar and the dock reach the screen edges', () => {
  const css = read('frontend/tailwind.css');
  // The status-bar share belongs to the header pane, not to a gap above it.
  assert.match(css, /\.site-header \{ position:sticky;top:0;z-index:40;height:calc\(72px \+ var\(--safe-top\)\);/);
  assert.match(css, /padding-top:var\(--safe-top\);/);
  // Telegram's bar gets denser once content slides under it.
  assert.match(css, /\.site-header\.is-solid \{/);
  assert.match(css, /background:linear-gradient\(180deg,rgba\(10,10,13,\.68\),rgba\(10,10,13,\.52\)\)/);
  assert.match(css, /background:linear-gradient\(180deg,rgba\(14,14,18,\.58\),rgba\(10,10,13,\.40\)\)/);
  assert.match(css, /rgba\(8,8,13,\.48\),rgba\(8,8,13,\.24\)/);
  assert.match(read('frontend/app.js'), /header\.classList\.toggle\('is-solid', y > 24\)/);
  // The dock sits on the gesture bar instead of floating above a black band.
  assert.match(css, /\.floating-dock \{[^}]*bottom:0;/);
  assert.match(css, /\.floating-dock \{[^}]*padding:6px 12px calc\(6px \+ var\(--safe-bottom\)\);/);
  // Body must not double the header's inset.
  assert.match(css, /padding-top: 0;\n    padding-left: env\(safe-area-inset-left, 0px\)/);
  // The skip link used to peek into the status area because -150% did not
  // account for its safe-top offset; it is hidden except during keyboard focus.
  assert.match(css, /\.skip-link[^}]*visibility:hidden/);
  assert.match(css, /\.skip-link:focus-visible[^}]*visibility:visible/);
  // Content clearance for the dock moved to <main> so heroes can stay full-bleed.
  assert.match(css, /main \{ padding-bottom: calc\(96px \+ var\(--safe-bottom\)\); \}/);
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
  assert.match(server, /assetVersions: \{ styles: 31, app: 30, boot: 4 \}/);
  // The ids must match what index.html actually asks for, or the marker lies.
  const html = read('frontend/index.html');
  assert.match(html, /\/styles\.css\?v=31/);
  assert.match(html, /\/app\.js\?v=30/);
  assert.match(html, /\/boot\.js\?v=4/);
});

test('the splash is dismissed from a file, not an inline block', () => {
  const html = read('frontend/index.html');
  const boot = read('frontend/boot.js');
  // boot.js must load BEFORE app.js: app.js calls window.__vizostenSplashDone.
  assert.match(html, /<script src="\/boot\.js\?v=4" defer><\/script>\s*<script src="\/campaign-date\.js/);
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
