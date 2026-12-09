(() => {
  const VERSION = chrome.runtime.getManifest().version;
  const TOKEN_KEY = 'salamgate_session';
  const SALAMGATE_PATH = /^\/v1\/[A-Za-z0-9_\-\/]*$/;
  const DIGIKALA_PATH = /^\/api\/v2\/[A-Za-z0-9_\-\/]*$/;
  const READY_TIMEOUT_MS = 15000;
  const APP_STORAGE_KEY = 'app_local_storage';

  const frame = document.getElementById('app');
  const fallback = document.getElementById('fallback');
  const updateBar = document.getElementById('update');
  let readyTimer = null;
  let runningVersion = null;
  let appStorage = {};
  let storageWrite = Promise.resolve();

  function load() {
    fallback.hidden = true;
    updateBar.hidden = true;
    frame.hidden = false;
    frame.src = 'app/index.html';
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => {
      frame.hidden = true;
      fallback.hidden = false;
    }, READY_TIMEOUT_MS);
  }

  document.getElementById('retry').addEventListener('click', load);
  document.getElementById('apply-update').addEventListener('click', load);

  async function boot() {
    const app = await sgCurrentApp();
    appStorage = (await chrome.storage.local.get(APP_STORAGE_KEY))[APP_STORAGE_KEY] || {};
    runningVersion = app.version;
    frame.contentWindow.postMessage({ sg: 'boot', version: app.version, order: app.order, files: app.files, storage: appStorage }, '*');
  }

  function saveAppStorage(key, value) {
    if (typeof key !== 'string') {
      return;
    }
    if (value === null) {
      delete appStorage[key];
    } else {
      appStorage[key] = String(value);
    }
    const snapshot = { ...appStorage };
    storageWrite = storageWrite.then(() => chrome.storage.local.set({ [APP_STORAGE_KEY]: snapshot }));
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    const bundle = changes[SG_BUNDLE_KEY];
    if (area === 'local' && bundle && bundle.newValue && runningVersion
      && sgCompareVersions(bundle.newValue.version, runningVersion) > 0) {
      updateBar.hidden = false;
    }
  });

  function withQuery(url, query) {
    Object.entries(query || {}).forEach(([key, value]) => {
      if (value === null || value === undefined || value === '') {
        return;
      }
      (Array.isArray(value) ? value : [value]).forEach((item) => url.searchParams.append(key, String(item)));
    });
    return url;
  }

  async function readBody(response) {
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch (e) {
      return null;
    }
  }

  async function session() {
    const stored = (await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY];
    if (!stored || !stored.token || (stored.expiresAt && stored.expiresAt < Date.now())) {
      return null;
    }
    return stored;
  }

  function randomNonce() {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    return Array.from(bytes, (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
  }

  const handlers = {
    async hello() {
      return { version: VERSION, appVersion: runningVersion, extensionId: chrome.runtime.id };
    },

    async session() {
      const current = await session();
      return { loggedIn: !!current, expiresAt: current ? current.expiresAt : null };
    },

    async login() {
      const nonce = randomNonce();
      const authorize = withQuery(new URL(`${SG_CONFIG.apiUrl}/v1/oauth/chrome/authorize`), {
        return_url: chrome.identity.getRedirectURL(),
        nonce,
      });
      const redirected = await chrome.identity.launchWebAuthFlow({ url: authorize.toString(), interactive: true });
      const fragment = new URL(redirected).hash.replace(/^#[^?]*\?/, '');
      const params = new URLSearchParams(fragment);
      if (params.get('nonce') !== nonce) {
        throw Object.assign(new Error('پاسخ ورود نامعتبر است.'), { code: 'invalid_nonce' });
      }
      if (params.get('error') || !params.get('access_token')) {
        throw Object.assign(new Error('ورود با باسلام انجام نشد.'), { code: params.get('error') || 'token' });
      }
      const expiresIn = parseInt(params.get('expires_in') || '0', 10);
      const stored = { token: params.get('access_token'), expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : null };
      await chrome.storage.local.set({ [TOKEN_KEY]: stored });
      return { loggedIn: true, expiresAt: stored.expiresAt };
    },

    async logout() {
      await chrome.storage.local.remove(TOKEN_KEY);
      return { loggedIn: false };
    },

    async salamgate({ method = 'GET', path, query, body, auth = true }) {
      if (typeof path !== 'string' || !SALAMGATE_PATH.test(path) || path.includes('..')) {
        throw Object.assign(new Error('مسیر نامعتبر است.'), { code: 'invalid_path' });
      }
      const headers = { Accept: 'application/json' };
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (auth) {
        const current = await session();
        if (!current) {
          return { status: 401, data: { message: 'ابتدا با باسلام وارد شوید.' } };
        }
        headers.Authorization = `Bearer ${current.token}`;
      }
      const response = await fetch(withQuery(new URL(SG_CONFIG.apiUrl + path), query), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status === 401 && auth) {
        await chrome.storage.local.remove(TOKEN_KEY);
      }
      return { status: response.status, data: await readBody(response) };
    },

    async digikala({ path, query }) {
      if (typeof path !== 'string' || !DIGIKALA_PATH.test(path) || path.includes('..')) {
        throw Object.assign(new Error('مسیر نامعتبر است.'), { code: 'invalid_path' });
      }
      const response = await fetch(withQuery(new URL(SG_CONFIG.digikalaUrl + path), query), {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      const loggedOut = response.redirected || response.status === 401 || response.status === 403;
      return { status: loggedOut ? 401 : response.status, data: loggedOut ? null : await readBody(response) };
    },

    async openDigikalaLogin() {
      await chrome.tabs.create({ url: SG_CONFIG.digikalaLoginUrl });
      return true;
    },

    async open({ url }) {
      const target = new URL(url);
      if (target.protocol !== 'https:') {
        throw Object.assign(new Error('آدرس نامعتبر است.'), { code: 'invalid_url' });
      }
      await chrome.tabs.create({ url: target.toString() });
      return true;
    },
  };

  window.addEventListener('message', async (event) => {
    if (event.source !== frame.contentWindow) {
      return;
    }
    const message = event.data || {};
    if (message.sg === 'boot-request') {
      boot().catch(() => {
        frame.hidden = true;
        fallback.hidden = false;
      });
      return;
    }
    if (message.sg === 'storage') {
      saveAppStorage(message.key, message.value);
      return;
    }
    if (message.sg === 'ready') {
      clearTimeout(readyTimer);
      return;
    }
    if (message.sg !== 'request' || !handlers[message.method]) {
      return;
    }
    let reply;
    try {
      reply = { sg: 'response', id: message.id, ok: true, result: await handlers[message.method](message.params || {}) };
    } catch (error) {
      reply = { sg: 'response', id: message.id, ok: false, error: { message: error.message || String(error), code: error.code || null } };
    }
    frame.contentWindow.postMessage(reply, '*');
  });

  load();
  chrome.runtime.sendMessage({ type: 'check-update' }).catch(() => null);
})();
