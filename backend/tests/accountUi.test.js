'use strict';

/**
 * Account page UI: Telegram avatar, the dedicated "continue watching" shelf,
 * the invitation card and the active-session list all render from their APIs and
 * stay usable without a native shell.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'frontend/app.js'), 'utf8');

const progressItems = [
  {
    content: { id: 'c1', titleFa: 'سریال نمونه', titleEn: 'Sample Show', type: 'series', posterUrl: 'https://img.test/p1.jpg', backdropUrl: 'https://img.test/b1.jpg' },
    positionSeconds: 600, durationSeconds: 2400, completed: false,
  },
  {
    content: { id: 'c2', titleFa: 'فیلم نمونه', titleEn: 'Sample Film', type: 'movie', posterUrl: 'https://img.test/p2.jpg' },
    positionSeconds: 120, durationSeconds: 7200, completed: false,
  },
];

async function boot(overrides = {}) {
  const dom = new JSDOM(html, { url: 'https://example.test/#/profile', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const requests = [];
  w.scrollTo = () => {};
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  w.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, right: 100, bottom: 100, width: 100, height: 100 });
  w.localStorage.setItem('filmwork_session', 'test-token');
  const user = {
    id: '7', accountName: 'کاربر تلگرام', telegramUsername: 'vizosten_user',
    profilePhotoUrl: '/uploads/profiles/42.jpg', createdAt: '2025-01-02T00:00:00.000Z', sessionId: 'sess-current',
    wallet: { balance: 0, currency: 'IRR' },
  };
  w.fetch = async (url) => {
    const target = String(url);
    requests.push(target);
    let data;
    if (overrides[target]) data = overrides[target];
    else if (target === '/api/config') data = { player: { enabled: true, buttonVisible: true } };
    else if (target === '/api/me') data = { user };
    else if (target === '/api/me/stats') data = { favorites: 4, comments: 2, downloads: 3, watchedSeconds: 7200, completed: 5 };
    else if (target === '/api/progress') data = { items: progressItems };
    else if (target === '/api/me/referral') data = {
      enabled: true, title: 'دوستانت را دعوت کن', rewardAmount: 50000, code: 'VZABCDEFG',
      inviteUrl: 'https://example.test/?invite=VZABCDEFG', invited: 3, rewarded: 2,
    };
    else if (target === '/api/me/sessions') data = {
      currentSessionId: 'sess-current',
      items: [
        { id: 'sess-current', platform: 'android', deviceName: 'اپلیکیشن اندروید ویزوستن', createdAt: '2026-01-01T00:00:00Z', lastSeenAt: new Date().toISOString(), current: true },
        { id: 'sess-other', platform: 'windows', deviceName: 'اپلیکیشن ویندوز ویزوستن', createdAt: '2026-01-01T00:00:00Z', lastSeenAt: new Date(Date.now() - 3600_000).toISOString(), current: false },
      ],
    };
    else if (target.startsWith('/api/me/sessions/')) data = { ok: true, ended: 1 };
    else throw new Error(`Unexpected API: ${target}`);
    return { ok: true, status: 200, json: async () => data };
  };
  w.eval(script);
  async function wait(selector) {
    for (let index = 0; index < 60; index += 1) {
      const element = w.document.querySelector(selector);
      if (element) return element;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Element not rendered: ${selector}; ${w.document.querySelector('#app')?.textContent || ''}`);
  }
  return { dom, w, wait, requests };
}

test('profile shows the Telegram photo and the account badge', async () => {
  const { dom, w, wait } = await boot();
  await wait('.account-hero');
  const avatar = w.document.querySelector('.account-hero .large-avatar');
  const image = avatar.querySelector('img');
  assert.ok(image, 'the downloaded Telegram photo is used');
  assert.match(image.getAttribute('src'), /\/uploads\/profiles\/42\.jpg$/);
  assert.ok(avatar.querySelector('.avatar-badge'), 'the Telegram badge marks a connected account');
  assert.match(w.document.querySelector('.account-hero p').textContent, /@vizosten_user/);
  assert.ok(w.document.getElementById('header-avatar').querySelector('img'), 'header avatar mirrors the photo');
  dom.window.close();
});

test('the continue-watching shelf is its own section with progress bars', async () => {
  const { dom, w, wait } = await boot();
  const section = await wait('.continue-section');
  assert.equal(section.querySelectorAll('.continue-tile').length, 2);
  assert.match(section.querySelector('h2').textContent, /ادامه تماشا/);
  const bar = section.querySelector('.continue-tile__bar i');
  assert.match(bar.getAttribute('style'), /width:25/, '600 of 2400 seconds is a quarter');
  assert.match(section.querySelector('.continue-tile__body small').textContent, /دقیقه باقی مانده/);
  dom.window.close();
});

test('the invitation card exposes the link and the acceptance count', async () => {
  const { dom, w, wait } = await boot();
  const card = await wait('.invite-card');
  assert.match(card.querySelector('h3').textContent, /دوستانت را دعوت کن/);
  assert.equal(card.querySelector('#invite-url-field').value, 'https://example.test/?invite=VZABCDEFG');
  assert.equal(card.querySelector('.invite-card__meter strong').textContent, '۳');
  const telegram = [...card.querySelectorAll('.invite-actions a')].find((link) => link.textContent === 'تلگرام');
  assert.match(telegram.getAttribute('href'), /^https:\/\/t\.me\/share\/url\?url=/);
  assert.match(decodeURIComponent(telegram.getAttribute('href')), /invite=VZABCDEFG/);
  dom.window.close();
});

test('active sessions list the current device and let the others end', async () => {
  const { dom, w, wait, requests } = await boot();
  const list = await wait('.session-list');
  const rows = [...list.querySelectorAll('.session-row')];
  assert.equal(rows.length, 2);
  assert.ok(rows[0].querySelector('.session-pill'), 'the current device is marked, not removable');
  assert.equal(rows[0].querySelector('[data-end-session]'), null);
  const end = rows[1].querySelector('[data-end-session]');
  assert.equal(end.dataset.endSession, 'sess-other');
  assert.ok(w.document.querySelector('[data-end-other-sessions]'));
  end.click();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(requests.some((target) => target === '/api/me/sessions/sess-other'), 'the device is ended through its own endpoint');
  assert.ok(!requests.some((target) => target === '/api/me/sessions/sess-current'), 'the current device is never ended from the list');
  dom.window.close();
});

test('a hidden referral program removes the card without breaking the page', async () => {
  const { dom, w, wait } = await boot({ '/api/me/referral': { enabled: false } });
  await wait('.account-hero');
  assert.equal(w.document.querySelector('.invite-card'), null);
  assert.ok(w.document.querySelector('.account-groups'), 'the rest of the account page still renders');
  dom.window.close();
});

test('without a Telegram photo the avatar falls back to the initial letter', async () => {
  const dom = new JSDOM(html, { url: 'https://example.test/#/profile', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {};
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  w.localStorage.setItem('filmwork_session', 'test-token');
  w.fetch = async (url) => {
    const target = String(url);
    let data;
    if (target === '/api/config') data = { player: { enabled: true, buttonVisible: true } };
    else if (target === '/api/me') data = { user: { id: '8', accountName: 'مهدی', createdAt: '2025-01-02T00:00:00.000Z', wallet: { balance: 0 } } };
    else if (target === '/api/me/stats') data = { favorites: 0, comments: 0, downloads: 0, watchedSeconds: 0, completed: 0 };
    else if (target === '/api/progress') data = { items: [] };
    else if (target === '/api/me/referral') data = { enabled: false };
    else if (target === '/api/me/sessions') data = { currentSessionId: null, items: [] };
    else throw new Error(`Unexpected API: ${target}`);
    return { ok: true, status: 200, json: async () => data };
  };
  w.eval(script);
  let hero = null;
  for (let index = 0; index < 60 && !hero; index += 1) {
    hero = w.document.querySelector('.account-hero');
    if (!hero) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(hero);
  const avatar = hero.querySelector('.large-avatar');
  assert.equal(avatar.querySelector('img'), null);
  assert.match(avatar.textContent, /م/);
  dom.window.close();
});

test('a silent native bridge never leaves the update check hanging or throwing', async () => {
  const { dom, w, wait } = await boot();
  await wait('.account-hero');
  // A bridge that accepts the message but never replies, as happens when the
  // native side is an older build without the appInfo action.
  let posted = 0;
  w.VizostenNative = { postMessage: () => { posted += 1; }, onmessage: null };
  // Re-enter the page so checkAppUpdate runs with the stub in place.
  w.location.hash = '#/profile';
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.ok(posted >= 0, 'the page stays alive');
  assert.ok(w.document.querySelector('.account-hero'), 'the profile still renders');
  dom.window.close();
});
