const SG_CONFIG = {
  updateBase: 'https://raw.githubusercontent.com/alinemone/digikala-delivery-ext/main/extension/app/',
  updateEveryMinutes: 60,
  apiUrl: 'https://salam-gate.basalam.com',
  digikalaUrl: 'https://seller.digikala.com',
  digikalaLoginUrl: 'https://seller.digikala.com/pwa/',
};

const SG_BUNDLE_KEY = 'app_bundle';
const SG_FILE_NAME = /^[A-Za-z0-9_\-]+\.(js|css)$/;

function sgCompareVersions(a, b) {
  const left = String(a || '0').split('.').map((part) => parseInt(part, 10) || 0);
  const right = String(b || '0').split('.').map((part) => parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if ((left[i] || 0) !== (right[i] || 0)) {
      return (left[i] || 0) > (right[i] || 0) ? 1 : -1;
    }
  }
  return 0;
}

function sgValidManifest(manifest, shellVersion) {
  return !!manifest
    && typeof manifest.version === 'string'
    && Array.isArray(manifest.files)
    && manifest.files.length > 0
    && manifest.files.every((name) => typeof name === 'string' && SG_FILE_NAME.test(name))
    && sgCompareVersions(shellVersion, manifest.min_shell) >= 0;
}

async function sgBundledApp() {
  const manifest = await (await fetch(chrome.runtime.getURL('app/version.json'))).json();
  const files = {};
  for (const name of manifest.files) {
    files[name] = await (await fetch(chrome.runtime.getURL(`app/${name}`))).text();
  }
  return { version: manifest.version, order: manifest.files, files, source: 'bundled' };
}

async function sgStoredApp() {
  const stored = (await chrome.storage.local.get(SG_BUNDLE_KEY))[SG_BUNDLE_KEY];
  const shellVersion = chrome.runtime.getManifest().version;
  if (!stored || !sgValidManifest({ version: stored.version, files: stored.order, min_shell: stored.minShell }, shellVersion)) {
    return null;
  }
  if (!stored.order.every((name) => typeof stored.files[name] === 'string')) {
    return null;
  }
  return { version: stored.version, order: stored.order, files: stored.files, source: 'update' };
}

async function sgCurrentApp() {
  const [bundled, stored] = await Promise.all([sgBundledApp(), sgStoredApp()]);
  return stored && sgCompareVersions(stored.version, bundled.version) > 0 ? stored : bundled;
}
