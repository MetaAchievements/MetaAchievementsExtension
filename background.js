const ext = globalThis.browser || globalThis.chrome;

const OCULUS_PROFILE_URL = 'https://secure.oculus.com/my/profile/';
const SITE_ORIGIN = 'https://meta-achievements.org';
const SITE_SETTINGS_URL = `${SITE_ORIGIN}/settings`;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

let activeLoginPromise = null;
let activeLoginWindowId = null;

function extractOculusToken(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/(OCAQ[A-Za-z0-9_-]+)/);
  return match ? match[1] : '';
}

function safeDecodeCookieValue(val) {
  const str = String(val || '').trim();
  if (!str) return '';
  try {
    return decodeURIComponent(str);
  } catch (_) {
    return str;
  }
}

function maskToken(token) {
  if (!token) return '';
  if (token.length <= 10) return `${token.slice(0, 4)}••••`;
  return `${token.slice(0, 8)}••••${token.slice(-4)}`;
}

async function getOculusTokenCookie() {
  try {
    const primary = await ext.cookies.get({
      url: OCULUS_PROFILE_URL,
      name: 'oc_ac_at'
    });
    const primaryToken = extractOculusToken(primary?.value);
    if (primaryToken) return primaryToken;
  } catch (_) {
    // Fallback to getAll below
  }

  try {
    const matches = await ext.cookies.getAll({ name: 'oc_ac_at' });
    for (const c of matches || []) {
      const domain = String(c?.domain || '').toLowerCase();
      if (!domain.includes('oculus.com') && !domain.includes('meta.com')) continue;
      const token = extractOculusToken(c?.value);
      if (token) return token;
    }
  } catch (_) {
    // Ignore cookie read failures
  }

  return '';
}

async function getSiteAccountCookies() {
  let userId = '';
  let username = '';
  try {
    const [uidCookie, unameCookie] = await Promise.all([
      ext.cookies.get({ url: `${SITE_ORIGIN}/`, name: 'userId' }),
      ext.cookies.get({ url: `${SITE_ORIGIN}/`, name: 'username' })
    ]);
    userId = safeDecodeCookieValue(uidCookie?.value);
    username = safeDecodeCookieValue(unameCookie?.value);
  } catch (_) {
    // Ignore if site cookies unavailable
  }
  return { userId, username };
}

async function openMetaLoginAndWaitForToken() {
  const existingToken = await getOculusTokenCookie();
  if (existingToken) {
    return existingToken;
  }

  if (activeLoginPromise) {
    if (activeLoginWindowId !== null) {
      try {
        await ext.windows.update(activeLoginWindowId, { focused: true });
      } catch (_) {}
    }
    return activeLoginPromise;
  }

  activeLoginPromise = new Promise(async (resolve, reject) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;
    let winId = null;

    const cleanup = async ({ closePopup = false } = {}) => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      ext.cookies.onChanged.removeListener(onCookieChanged);
      ext.windows.onRemoved.removeListener(onWindowRemoved);
      activeLoginPromise = null;
      activeLoginWindowId = null;

      if (closePopup && winId !== null) {
        const idToClose = winId;
        winId = null;
        try {
          await ext.windows.remove(idToClose);
        } catch (_) {}
      }
    };

    const finishSuccess = async (token) => {
      if (settled) return;
      settled = true;
      await cleanup({ closePopup: true });
      resolve(token);
    };

    const finishError = async (errMsg, { closePopup = false } = {}) => {
      if (settled) return;
      settled = true;
      await cleanup({ closePopup });
      reject(new Error(errMsg));
    };

    const onCookieChanged = (changeInfo) => {
      if (changeInfo?.removed) return;
      const cookie = changeInfo?.cookie;
      if (!cookie || cookie.name !== 'oc_ac_at') return;
      const domain = String(cookie.domain || '').toLowerCase();
      if (!domain.includes('oculus.com') && !domain.includes('meta.com')) return;
      const token = extractOculusToken(cookie.value);
      if (token) {
        finishSuccess(token);
      }
    };

    const onWindowRemoved = (closedId) => {
      if (winId !== null && closedId === winId) {
        winId = null;
        getOculusTokenCookie().then((token) => {
          if (token) {
            finishSuccess(token);
          } else {
            finishError('Meta sign-in window was closed before login completed.');
          }
        });
      }
    };

    ext.cookies.onChanged.addListener(onCookieChanged);
    ext.windows.onRemoved.addListener(onWindowRemoved);

    pollTimer = setInterval(async () => {
      const token = await getOculusTokenCookie();
      if (token) {
        finishSuccess(token);
      }
    }, 1500);

    timeoutTimer = setTimeout(() => {
      finishError('Timed out waiting for Meta sign-in (5 minutes).', { closePopup: true });
    }, LOGIN_TIMEOUT_MS);

    try {
      const win = await ext.windows.create({
        url: OCULUS_PROFILE_URL,
        type: 'popup',
        width: 540,
        height: 720
      });
      winId = win?.id ?? null;
      activeLoginWindowId = winId;
    } catch (err) {
      finishError(`Failed to open Meta sign-in window: ${err?.message || err}`);
    }
  });

  return activeLoginPromise;
}

function waitForTabLoad(tabId, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      ext.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error('Timed out loading meta-achievements.org/settings.'));
    }, timeoutMs);

    const onUpdated = (updatedId, changeInfo) => {
      if (updatedId !== tabId || changeInfo?.status !== 'complete') return;
      if (done) return;
      done = true;
      clearTimeout(timer);
      ext.tabs.onUpdated.removeListener(onUpdated);
      // Small grace delay so document_idle content script finishes registering listeners
      setTimeout(resolve, 250);
    };

    ext.tabs.onUpdated.addListener(onUpdated);
  });
}

async function relayLinkToSiteTab({ userId, token, runSync }) {
  const payload = {
    type: 'EXECUTE_SITE_LINK',
    userId,
    token,
    runSync: Boolean(runSync)
  };

  let existingTabs = [];
  try {
    existingTabs = await ext.tabs.query({ url: [`${SITE_ORIGIN}/*`] });
  } catch (_) {
    existingTabs = [];
  }

  // Prefer /settings tab first, then active tab, then any site tab
  const sortedTabs = [...existingTabs].sort((a, b) => {
    const aSettings = String(a?.url || '').includes('/settings') ? 1 : 0;
    const bSettings = String(b?.url || '').includes('/settings') ? 1 : 0;
    if (aSettings !== bSettings) return bSettings - aSettings;
    return (b?.active ? 1 : 0) - (a?.active ? 1 : 0);
  });

  for (const tab of sortedTabs) {
    if (!tab?.id) continue;
    try {
      const response = await ext.tabs.sendMessage(tab.id, payload);
      if (response) return response;
    } catch (_) {
      // Tab may have been open prior to installing the extension; fall through
    }
  }

  let tempTabId = null;
  try {
    const created = await ext.tabs.create({
      url: SITE_SETTINGS_URL,
      active: false
    });
    tempTabId = created?.id ?? null;
    if (tempTabId === null) {
      throw new Error('Could not open temporary meta-achievements.org tab.');
    }
    await waitForTabLoad(tempTabId);
    const response = await ext.tabs.sendMessage(tempTabId, payload);
    if (!response) {
      throw new Error('No response from meta-achievements.org content script.');
    }
    return response;
  } finally {
    if (tempTabId !== null) {
      try {
        await ext.tabs.remove(tempTabId);
      } catch (_) {}
    }
  }
}

const UPDATE_MANIFEST_URL = 'https://raw.githubusercontent.com/MetaAchievements/MetaAchievementsExtension/main/manifest.json';
const RELEASES_URL = 'https://github.com/MetaAchievements/MetaAchievementsExtension/releases';
const UPDATE_CACHE_TTL_MS = 60 * 60 * 1000;
let cachedUpdateResult = null;
let cachedUpdateCheckedAt = 0;

function compareSemver(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

async function checkForExtensionUpdate(force = false) {
  const currentVersion = ext.runtime.getManifest()?.version || '0.0.0';
  if (!force && cachedUpdateResult && (Date.now() - cachedUpdateCheckedAt) < UPDATE_CACHE_TTL_MS) {
    return cachedUpdateResult;
  }

  try {
    const resp = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const remote = await resp.json();
    const latestVersion = String(remote?.version || currentVersion).trim();
    cachedUpdateResult = {
      ok: true,
      updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
      currentVersion,
      latestVersion,
      releaseUrl: RELEASES_URL
    };
    cachedUpdateCheckedAt = Date.now();
    return cachedUpdateResult;
  } catch (err) {
    return {
      ok: false,
      updateAvailable: false,
      currentVersion,
      latestVersion: currentVersion,
      releaseUrl: RELEASES_URL,
      error: err?.message || 'Update check failed'
    };
  }
}

ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_STATUS': {
        const [token, account] = await Promise.all([
          getOculusTokenCookie(),
          getSiteAccountCookies()
        ]);
        return {
          ok: true,
          hasToken: Boolean(token),
          maskedToken: maskToken(token),
          userId: account.userId,
          username: account.username
        };
      }

      case 'GRAB_TOKEN': {
        const token = await getOculusTokenCookie();
        if (!token) {
          return {
            ok: false,
            needsLogin: true,
            error: 'No active Meta session (oc_ac_at) cookie found.'
          };
        }
        return {
          ok: true,
          token,
          maskedToken: maskToken(token)
        };
      }

      case 'OPEN_LOGIN_AND_GRAB': {
        const token = await openMetaLoginAndWaitForToken();
        return {
          ok: true,
          token,
          maskedToken: maskToken(token)
        };
      }

      case 'LINK_TOKEN': {
        const token = extractOculusToken(message.token) || (await getOculusTokenCookie());
        if (!token) {
          return {
            ok: false,
            needsLogin: true,
            error: 'No Oculus token available. Please sign in to Meta first.'
          };
        }
        const targetUser = String(message.userId || '').trim();
        if (!targetUser) {
          return {
            ok: false,
            error: 'Please enter your Meta Achievements username or User ID.'
          };
        }
        const result = await relayLinkToSiteTab({
          userId: targetUser,
          token,
          runSync: Boolean(message.runSync)
        });
        return result;
      }

      case 'CHECK_UPDATE': {
        return checkForExtensionUpdate(Boolean(message.force));
      }

      default:
        return { ok: false, error: `Unknown message type: ${message?.type}` };
    }
  })()
    .then((res) => sendResponse(res))
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err?.message || 'Unexpected extension error'
      });
    });

  return true;
});
