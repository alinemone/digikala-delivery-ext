importScripts('config.js');

const ALARM = 'check-app-update';
const LAST_CHECK_KEY = 'app_update_checked_at';
let checking = null;

async function fetchText(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`${response.status} ${url}`);
  }
  return response.text();
}

async function checkForUpdate() {
  const shellVersion = chrome.runtime.getManifest().version;
  const stamp = `?t=${Date.now()}`;
  const remote = JSON.parse(await fetchText(`${SG_CONFIG.updateBase}version.json${stamp}`));
  await chrome.storage.local.set({ [LAST_CHECK_KEY]: Date.now() });
  if (!sgValidManifest(remote, shellVersion)) {
    return { updated: false, reason: 'incompatible' };
  }
  const current = await sgCurrentApp();
  if (sgCompareVersions(remote.version, current.version) <= 0) {
    return { updated: false, version: current.version };
  }
  const files = {};
  for (const name of remote.files) {
    files[name] = await fetchText(`${SG_CONFIG.updateBase}${name}${stamp}`);
    if (!files[name].trim()) {
      throw new Error(`empty ${name}`);
    }
  }
  await chrome.storage.local.set({
    [SG_BUNDLE_KEY]: { version: remote.version, minShell: remote.min_shell || '0', order: remote.files, files, fetchedAt: Date.now() },
  });
  return { updated: true, version: remote.version };
}

function checkOnce() {
  if (!checking) {
    checking = checkForUpdate()
      .catch((error) => ({ updated: false, error: String(error && error.message || error) }))
      .finally(() => { checking = null; });
  }
  return checking;
}

function setup() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  chrome.alarms.create(ALARM, { periodInMinutes: SG_CONFIG.updateEveryMinutes, delayInMinutes: 1 });
  checkOnce();
}

chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) {
    checkOnce();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || message.type !== 'check-update') {
    return false;
  }
  chrome.storage.local.get(LAST_CHECK_KEY).then((stored) => {
    const last = stored[LAST_CHECK_KEY] || 0;
    if (!message.force && Date.now() - last < SG_CONFIG.updateEveryMinutes * 60000) {
      sendResponse({ updated: false, skipped: true });
      return;
    }
    checkOnce().then(sendResponse);
  });
  return true;
});
