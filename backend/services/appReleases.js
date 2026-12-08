'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * In-app updates for the Android and Windows clients.
 *
 * The owner console publishes a build (upload or URL) and the apps ask
 * `GET /api/app/release?platform=android&abi=arm64-v8a&versionCode=12` on launch.
 * A newer `versionCode` for the matching architecture answers with a download
 * link and, when present, a SHA-256 checksum the client verifies before running
 * the installer. The manifest lives in `app_settings` so it survives deploys.
 *
 * Built APKs and installers are large; they are served from `/uploads/apps/`
 * (already outside Git) or from an owner-supplied HTTPS URL, never from the code
 * tree. Files are validated by extension and size in the upload route.
 */

const SETTING = 'app.release.android';
const SETTING_WINDOWS = 'app.release.windows';

const ABI_LABELS = {
  'arm64-v8a': 'ARM64 (اکثر گوشی‌های ۶۴بیتی)',
  'armeabi-v7a': 'ARMv7 (گوشی‌های قدیمی ۳۲بیتی)',
  'x86_64': 'x86_64 (شبیه‌ساز و رایانه)',
  x86: 'x86 (شبیه‌ساز و رایانه)',
};

const packageFile = path.join(__dirname, '..', '..', 'apps', 'android', 'app', 'build.gradle');

function packageVersion() {
  try {
    const text = fs.readFileSync(packageFile, 'utf8');
    const versionName = text.match(/versionName\s+'([^']+)'/)?.[1] || null;
    const versionCode = Number(text.match(/versionCode\s+(\d+)/)?.[1] || 0);
    return { versionName, versionCode };
  } catch {
    return { versionName: null, versionCode: 0 };
  }
}

// Each setting stores one published build as JSON. Older/alternate shapes may
// wrap it as `{ android: build }` / `{ windows: build }`, so unwrap both.
function parseBuild(raw, platform) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed[platform] || parsed;
  } catch {
    return null;
  }
}

function readManifest(settings = {}) {
  return {
    android: parseBuild(settings[SETTING], 'android'),
    windows: parseBuild(settings[SETTING_WINDOWS], 'windows'),
  };
}

function normalizeBuild(build, { platform }) {
  if (!build || typeof build !== 'object') return null;
  const versionCode = Number(build.versionCode);
  const versionName = String(build.versionName || '').slice(0, 40);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1 || !versionName) return null;
  const url = String(build.url || '').trim();
  if (!/^https?:\/\//i.test(url) && !/^\/uploads\/apps\/[A-Za-z0-9._-]+$/.test(url)) return null;
  const notes = String(build.notes || '').slice(0, 1200);
  const sizeBytes = Number(build.sizeBytes) || null;
  const sha256 = /^[a-f0-9]{64}$/i.test(String(build.sha256 || '')) ? String(build.sha256).toLowerCase() : null;
  const split = platform === 'android' && build.splitAbi ? String(build.splitAbi) : platform === 'android' ? String(build.splitAbi || 'arm64-v8a') : null;
  return {
    versionCode,
    versionName,
    url,
    notes,
    sizeBytes,
    sha256,
    splitAbi: platform === 'android' ? split : null,
    publishedAt: build.publishedAt || new Date().toISOString(),
    mandatory: Boolean(build.mandatory),
  };
}

/**
 * Builds the answer for one app install.
 * @param {object} manifest owner-published builds
 * @param {object} query    platform, versionCode, abi
 */
function resolveRelease(manifest, queryParams = {}) {
  const pkg = packageVersion();
  const platform = queryParams.platform === 'windows' ? 'windows' : 'android';
  const build = platform === 'android' ? manifest.android : manifest.windows;
  const current = Number(queryParams.versionCode) || 0;
  const abi = String(queryParams.abi || '').trim();
  const base = {
    platform,
    current: {
      versionCode: current || null,
      versionName: String(queryParams.versionName || '').slice(0, 40) || null,
    },
    built: pkg,
  };
  if (!build) return { ...base, update: null, latest: null };
  // A single uploaded APK can be the universal build; only withhold when the
  // published file is explicitly for another ABI.
  const abiMismatch = platform === 'android' && build.splitAbi && abi && build.splitAbi !== abi && build.splitAbi !== 'universal';
  const latest = {
    versionCode: build.versionCode,
    versionName: build.versionName,
    notes: build.notes,
    sizeBytes: build.sizeBytes,
    mandatory: build.mandatory,
    publishedAt: build.publishedAt,
  };
  if (abiMismatch || build.versionCode <= current) return { ...base, update: null, latest };
  return {
    ...base,
    latest,
    update: {
      ...latest,
      url: build.url,
      sha256: build.sha256,
      splitAbi: build.splitAbi || null,
    },
  };
}

/** Newest published build for one platform, regardless of the caller's version. */
function latestFor(manifest, platform) {
  return resolveRelease(manifest, { platform, versionCode: '0' }).update;
}

function safeUploadName(name) {
  const base = path.basename(String(name || 'release')).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return base || 'release';
}

module.exports = {
  SETTING,
  SETTING_WINDOWS,
  ABI_LABELS,
  packageVersion,
  readManifest,
  resolveRelease,
  latestFor,
  normalizeBuild,
  safeUploadName,
};
