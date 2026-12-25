/* Boot sequence that must run before the app bundle.
 *
 * This used to be an inline <script> inside index.html. The server sends
 * `Content-Security-Policy: script-src 'self'` (see backend/server.js), and CSP
 * blocks inline scripts unless 'unsafe-inline' or a nonce/hash is present — so
 * the block was silently refused by the browser. That block is the ONLY code
 * that removes `#app-splash` (fixed, inset:0, z-index:2000), so a fully working
 * app stayed hidden behind the splash screen forever. Nothing in the console
 * looked like an error a visitor would notice, and the asset files themselves
 * loaded fine, which is why the page looked "stuck on loading" while every
 * request returned 200.
 *
 * Keeping it in its own file means the policy can stay strict. Do not move this
 * back inline without adding a nonce.
 */

(function () {
  'use strict';

  var splash = document.getElementById('app-splash');
  var started = Date.now();
  var finished = false;

  function dropSplash() {
    if (!splash || !splash.isConnected) return;
    splash.classList.add('is-leaving');
    setTimeout(function () {
      if (splash.isConnected) splash.remove();
    }, 320);
  }

  function finish() {
    if (finished) return;
    finished = true;
    // Respect a reduced-motion preference: no reel, no wait.
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var minimum = calm ? 0 : 1150; // long enough to enjoy the reel, short enough to feel instant
    var wait = Math.max(0, minimum - (Date.now() - started));
    setTimeout(dropSplash, wait);
  }

  // The SPA calls this when the first view is painted; the timer is a safety net.
  window.__vizostenSplashDone = finish;
  document.addEventListener('vizosten:ready', finish);
  if (document.readyState === 'complete') setTimeout(finish, 0);
  else window.addEventListener('load', finish);
  setTimeout(finish, 4200);

  // The SPA removes the skeleton itself. If it never boots — a script that fails
  // to parse, a request that never settles, an exception during setup — the site
  // would otherwise sit on the placeholder forever with no way to tell what
  // happened. Show an actionable panel instead, and always drop the splash so
  // the message is actually visible.
  setTimeout(function () {
    var loader = document.getElementById('initial-loader');
    if (!loader || !loader.isConnected) return;
    finish();
    var app = document.getElementById('app');
    if (app && app.childElementCount) return; // the app painted; nothing to do
    var box = document.createElement('div');
    box.className = 'boot-failure';
    box.setAttribute('role', 'alert');
    box.innerHTML = '<strong>صفحه بارگذاری نشد</strong>' +
      '<p>اتصال به سرور برقرار نشد یا پاسخ نداد. یک‌بار صفحه را تازه کنید.</p>' +
      '<button type="button" id="boot-retry">تلاش دوباره</button>';
    loader.replaceWith(box);
    box.querySelector('#boot-retry').addEventListener('click', function () { window.location.reload(); });
  }, 14000);

  // The Android shell used to draw a floating "عیب‌یابی" chip on top of the
  // artwork. It now lives here: a long-press on the brand opens the same report.
  // Harmless in a browser, where VizostenNative does not exist.
  document.addEventListener('DOMContentLoaded', function () {
    var brand = document.querySelector('.header-brand-center');
    if (!brand) return;
    var timer = null;
    var start = function () {
      timer = setTimeout(function () {
        try { window.VizostenNative?.postMessage(JSON.stringify({ action: 'diagnostics' })); } catch (error) { /* web only */ }
      }, 700);
    };
    var stop = function () { if (timer) { clearTimeout(timer); timer = null; } };
    brand.addEventListener('pointerdown', start);
    brand.addEventListener('pointerup', stop);
    brand.addEventListener('pointercancel', stop);
    brand.addEventListener('pointerleave', stop);
  });

  // Offline shell. Registration is best-effort: a private window or a browser
  // without service workers must not break the boot sequence.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }
}());
