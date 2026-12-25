'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '../..');
const script = fs.readFileSync(path.join(root, 'frontend/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
const delay = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup({ native = false, noNativeBridge = false, signedIn = false, prices = [], mediaItems = [], ad = null, bannerAd = null } = {}) {
  const dom = new JSDOM(html, { url: 'https://example.com/#/player/asset', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, requests = [], nativeMessages = [];
  if (native) {
    Object.defineProperty(w.navigator, 'userAgent', { value: 'Android VizostenAndroid/1.5' });
    if (!noNativeBridge) w.VizostenNative = { postMessage: (message) => nativeMessages.push(JSON.parse(message)) };
  }
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  w.HTMLMediaElement.prototype.pause = function () {};
  if (signedIn) w.localStorage.setItem('filmwork_session', 'test-token');
  w.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    let data;
    if (url === '/api/config') data = { player: { enabled: true }, placementPrices: prices };
    else if (url === '/api/app/releases') data = { android: { versionName: '1.0', url: 'https://cdn.example/android.apk' }, windows: { versionName: '1.0', url: 'https://cdn.example/desktop.exe' } };
    else if (url === '/api/me') data = { user: { id: '1', accountName: 'آزمایش' } };
    else if (url === '/api/progress') data = { items: [] };
    else if (url === '/api/advertiser/profile') data = { campaigns: [], wallet: { balance: 0, currency: 'IRR' }, analytics: {}, siteStats: { views: { total: 150, movies: 100, series: 50 }, downloads: { total: 40, movies: 25, series: 15 }, plays: { total: 60, movies: 20, series: 40 } } };
    else if (url === '/api/contents/asset') data = { content: { id: 'asset', title: 'فیلم آزمایشی', titleFa: 'اثر آزمایشی', type: 'series', genres: [], imdbScore: null, streamUrl: 'https://cdn.example/video.mp4' } };
    else if (url === '/api/contents/asset/media-options') data = { items: mediaItems };
    else if (url === '/api/contents/asset/comments?limit=20') data = { items: [] };
    else if (String(url).startsWith('/api/contents/asset/views')) data = { views: 10, counted: true };
    else if (String(url).startsWith('/api/ads/serve')) {
      const placement = new URL(String(url), 'https://example.com').searchParams.get('placement');
      data = { ad: placement === 'video_download' ? ad : placement === 'banner_download' ? bannerAd : null };
    } else if (String(url).startsWith('/api/ads/')) data = { ok: true };
    else if (url === '/api/download') data = { delivered: true, message: 'ارسال شد', downloadBotUrl: 'https://t.me/download_bot' };
    else throw new Error(`Unexpected URL ${url}`);
    return { ok: true, status: 200, json: async () => data };
  };
  w.eval(fs.readFileSync(path.join(root, 'frontend/campaign-date.js'), 'utf8'));
  w.eval(script);
  const selector = native ? '#native-player-open' : '.app-player-required__hero';
  for (let i = 0; i < 50 && !w.document.querySelector(selector); i++) await delay();
  assert.ok(w.document.querySelector(selector), w.document.querySelector('#app').textContent);
  return { dom, w, d: w.document, requests, nativeMessages };
}

const media = [
  { id: 'm1', season: 1, episode: 1, audioLabel: 'دوبله فارسی', resolution: '1080p', quality: 'FHD', version: 'WEB-DL', fileSizeBytes: 900 },
  { id: 'm2', season: 1, episode: 1, audioLabel: 'زیرنویس چسبیده', resolution: '720p', quality: 'HD', version: 'WEB-DL', fileSizeBytes: 600 },
  { id: 'm3', season: 1, episode: 2, audioLabel: 'دوبله فارسی', resolution: '720p', quality: 'HD', version: 'WEB-DL', fileSizeBytes: 500 },
  { id: 'm4', season: 2, episode: 1, audioLabel: 'زبان اصلی', resolution: '480p', quality: 'SD', version: 'WEB-DL', fileSizeBytes: 300 },
];

test('browser player route is app-only and offers app installs plus web downloads', async () => {
  const { dom, d } = await setup();
  try {
    assert.equal(d.querySelector('video'), null);
    assert.equal(d.querySelector('#player-shell'), null);
    assert.match(d.querySelector('.app-player-required__hero').textContent, /پخش در مرورگر وب غیرفعال شده است/);
    assert.equal(d.querySelector('a[href="https://cdn.example/android.apk"]')?.textContent.includes('دریافت برنامه'), true);
    assert.ok(d.querySelector('[data-open-download="asset"]'));
  } finally { dom.window.close(); }
});

test('Android app route launches only the native player bridge', async () => {
  const { dom, d, nativeMessages } = await setup({ native: true });
  try {
    assert.equal(d.querySelector('video'), null);
    assert.equal(nativeMessages.length, 1);
    assert.equal(nativeMessages[0].action, 'openPlayer');
    assert.equal(nativeMessages[0].contentId, 'asset');
  } finally { dom.window.close(); }
});

test('Android without its native bridge fails closed instead of creating a web player', async () => {
  const { dom, d } = await setup({ native: true, noNativeBridge: true });
  try {
    assert.equal(d.querySelector('video'), null);
    assert.match(d.querySelector('#native-player-status').textContent, /WebView/);
  } finally { dom.window.close(); }
});

test('detail page gives a season, episode, dub/subtitle and quality picker', async () => {
  const { dom, w, d } = await setup({ mediaItems: media });
  try {
    w.location.hash = '#/content/asset';
    for (let i = 0; i < 50 && !d.querySelector('#detail-media-browser'); i++) await delay();
    const picker = d.querySelector('#detail-media-browser');
    assert.ok(picker);
    assert.equal(picker.querySelector('[data-detail-media-filter="season"]').value, '1');
    assert.equal(picker.querySelector('[data-detail-media-filter="episode"]').value, '1');
    assert.match(picker.textContent, /دوبله فارسی/);
    assert.ok(picker.querySelector('[data-download-media="m1"]'));
    const episode = picker.querySelector('[data-detail-media-filter="episode"]');
    episode.value = '2'; episode.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.ok(picker.querySelector('[data-download-media="m3"]'));
    assert.equal(picker.querySelector('[data-download-media="m1"]'), null);
  } finally { dom.window.close(); }
});

test('pre-download creative fills the viewport and every area links to the advertiser', async () => {
  const ad = { id: 'ad-1', session: 'signed-session', creativeUrl: 'https://cdn.example/ad.mp4', tunnelUrl: '/api/ad-tunnel/ad-1', headline: 'تبلیغ نمونه', body: 'متن آگهی', assetType: 'video', skipAfterSeconds: 0, durationSeconds: 10 };
  const { dom, d, requests } = await setup({ signedIn: true, mediaItems: [media[0]], ad });
  try {
    d.querySelector('[data-open-download]').click(); await delay();
    d.querySelector('[data-download-media="m1"]').click(); await delay(); await delay();
    const backdrop = d.querySelector('.ad-fullscreen-backdrop');
    const sheet = d.querySelector('.ad-fullscreen-sheet');
    const fullClick = d.querySelector('.ad-fullscreen-click');
    assert.ok(backdrop && sheet && fullClick);
    assert.equal(fullClick.href, 'https://example.com/api/ad-tunnel/ad-1');
    assert.ok(fullClick.querySelector('#preroll-video'));
    assert.ok(d.querySelector('#skip-ad'));
    fullClick.addEventListener('click', (event) => event.preventDefault()); fullClick.click(); await delay();
    assert.ok(requests.some((request) => request.url.includes('/events') && JSON.parse(request.options.body).eventType === 'click'));
    assert.ok(requests.some((request) => request.url.includes('placement=video_download') && request.url.includes('device=')));
  } finally { dom.window.close(); }
});

test('sitewide movie/series analytics are rendered in advertiser dashboard', async () => {
  const { dom, w, d } = await setup({ signedIn: true });
  try {
    w.location.hash = '#/advertiser';
    for (let i = 0; i < 50 && !d.querySelector('.site-analytics'); i++) await delay();
    const analytics = d.querySelector('.site-analytics');
    assert.ok(analytics);
    assert.match(analytics.textContent, /آمار کلی سایت/);
    assert.match(analytics.textContent, /بازدید آثار/);
    assert.match(analytics.textContent, /دانلودها/);
    assert.match(analytics.textContent, /شروع پخش آنلاین/);
    assert.match(analytics.textContent, /فیلم ۱۰۰ · سریال ۵۰/);
  } finally { dom.window.close(); }
});
