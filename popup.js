const ext = globalThis.browser || globalThis.chrome;

const metaBadge = document.getElementById('metaBadge');
const updateBanner = document.getElementById('updateBanner');
const tokenPreview = document.getElementById('tokenPreview');
const metaLoginBtn = document.getElementById('metaLoginBtn');
const accountInput = document.getElementById('accountInput');
const accountHint = document.getElementById('accountHint');
const runSyncCheckbox = document.getElementById('runSyncCheckbox');
const linkBtn = document.getElementById('linkBtn');
const copyBtn = document.getElementById('copyBtn');
const statusBox = document.getElementById('statusBox');

let cachedStatus = {
  hasToken: false,
  maskedToken: '',
  userId: '',
  username: ''
};

function setStatus(message, kind = 'info') {
  if (!message) {
    statusBox.className = 'status-box hidden';
    statusBox.textContent = '';
    return;
  }
  const kindClass = kind === 'ok' ? 'status-ok' : (kind === 'err' ? 'status-err' : 'status-info');
  statusBox.className = `status-box ${kindClass}`;
  statusBox.textContent = message;
}

function setButtonsDisabled(disabled) {
  linkBtn.disabled = disabled;
  copyBtn.disabled = disabled;
  metaLoginBtn.disabled = disabled;
}

function renderStatus(status) {
  cachedStatus = status || cachedStatus;

  if (cachedStatus.hasToken) {
    metaBadge.className = 'badge badge-ok';
    metaBadge.textContent = 'Ready';
    tokenPreview.textContent = `Token detected: ${cachedStatus.maskedToken}`;
    tokenPreview.classList.remove('hidden');
    metaLoginBtn.classList.add('hidden');
  } else {
    metaBadge.className = 'badge badge-warn';
    metaBadge.textContent = 'Not Signed In';
    tokenPreview.classList.add('hidden');
    metaLoginBtn.classList.remove('hidden');
  }

  if (!accountInput.value.trim()) {
    if (cachedStatus.username || cachedStatus.userId) {
      accountInput.value = cachedStatus.username || cachedStatus.userId;
      accountHint.textContent = cachedStatus.username
        ? `Detected signed-in site account: ${cachedStatus.username}`
        : `Detected signed-in site User ID: ${cachedStatus.userId}`;
    } else {
      accountHint.textContent = 'Not signed in on meta-achievements.org — type your username above.';
    }
  }
}

async function refreshStatus() {
  try {
    const resp = await ext.runtime.sendMessage({ type: 'GET_STATUS' });
    if (resp?.ok) {
      renderStatus(resp);
    }
  } catch (err) {
    setStatus(err?.message || 'Failed to read browser cookie status.', 'err');
  }
}

async function ensureTokenInteractive() {
  const grabResp = await ext.runtime.sendMessage({ type: 'GRAB_TOKEN' });
  if (grabResp?.ok && grabResp?.token) {
    return grabResp.token;
  }

  setStatus('Opening Meta sign-in popup window — finish logging in and it will close automatically...', 'info');
  const loginResp = await ext.runtime.sendMessage({ type: 'OPEN_LOGIN_AND_GRAB' });
  if (!loginResp?.ok || !loginResp?.token) {
    throw new Error(loginResp?.error || 'Meta sign-in did not provide an oc_ac_at token.');
  }
  await refreshStatus();
  return loginResp.token;
}

metaLoginBtn.addEventListener('click', async () => {
  setButtonsDisabled(true);
  try {
    await ensureTokenInteractive();
    setStatus('Meta session captured! Click "Link Token to Account" to verify and save it.', 'ok');
  } catch (err) {
    setStatus(err?.message || 'Meta sign-in cancelled or failed.', 'err');
  } finally {
    setButtonsDisabled(false);
  }
});

linkBtn.addEventListener('click', async () => {
  const accountVal = accountInput.value.trim();
  const targetUser = (
    cachedStatus.username &&
    accountVal.toLowerCase() === cachedStatus.username.toLowerCase() &&
    cachedStatus.userId
  )
    ? cachedStatus.userId
    : accountVal;

  if (!targetUser) {
    accountInput.focus();
    setStatus('Please enter your Meta Achievements username or User ID first.', 'err');
    return;
  }

  setButtonsDisabled(true);
  try {
    const token = await ensureTokenInteractive();
    setStatus(
      runSyncCheckbox.checked
        ? 'Linking token and running Full History Sync (this can take 10–30s)...'
        : 'Verifying token with Meta & linking to your account...',
      'info'
    );

    const linkResp = await ext.runtime.sendMessage({
      type: 'LINK_TOKEN',
      userId: targetUser,
      token,
      runSync: runSyncCheckbox.checked
    });

    if (!linkResp?.ok) {
      setStatus(linkResp?.error || 'Failed to link token.', 'err');
      return;
    }

    let msg = `✅ Linked to Oculus ID ${linkResp.oculusId}!`;
    if (linkResp.syncResult) {
      if (linkResp.syncResult.ok) {
        msg += ` Full History Sync discovered ${linkResp.syncResult.gamesDiscovered} games & ${linkResp.syncResult.achievementsDiscovered} unlocked achievements.`;
      } else {
        msg += ` (Full History Sync warning: ${linkResp.syncResult.error})`;
      }
    }
    setStatus(msg, 'ok');
    await refreshStatus();
  } catch (err) {
    setStatus(err?.message || 'Error linking token.', 'err');
  } finally {
    setButtonsDisabled(false);
  }
});

copyBtn.addEventListener('click', async () => {
  setButtonsDisabled(true);
  try {
    const token = await ensureTokenInteractive();
    await navigator.clipboard.writeText(token);
    setStatus('📋 Copied oc_ac_at token (OCAQ...) to clipboard!', 'ok');
  } catch (err) {
    setStatus(err?.message || 'Could not copy token.', 'err');
  } finally {
    setButtonsDisabled(false);
  }
});

async function checkForUpdates() {
  if (!updateBanner) return;
  try {
    const resp = await ext.runtime.sendMessage({ type: 'CHECK_UPDATE' });
    if (resp?.updateAvailable && resp.latestVersion) {
      updateBanner.href = resp.releaseUrl || 'https://github.com/MetaAchievements/MetaAchievementsExtension/releases';
      updateBanner.textContent = `⬆️ Update available (v${resp.latestVersion}) — Download Release ↗`;
      updateBanner.classList.remove('hidden');
    } else {
      updateBanner.classList.add('hidden');
    }
  } catch (_) {
    // Ignore transient offline/rate-limit update check errors
  }
}

document.addEventListener('DOMContentLoaded', () => {
  refreshStatus();
  checkForUpdates();
});
