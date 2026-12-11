// ==UserScript==
// @name         Meta Achievements Token Helper
// @namespace    https://meta-achievements.org/
// @version      0.1.3
// @description  One-click helper to grab your Meta (oc_ac_at) cookie and link it to your Meta Achievements account (requires Tampermonkey BETA or Violentmonkey with HttpOnly cookie access enabled).
// @author       Meta Achievements
// @icon         https://raw.githubusercontent.com/MetaAchievements/MetaAchievementsExtension/main/icons/icon128.png
// @match        https://meta-achievements.org/*
// @match        https://*.meta-achievements.org/*
// @match        https://*.oculus.com/*
// @connect      secure.oculus.com
// @connect      oculus.com
// @grant        GM_cookie
// @grant        GM.cookie
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @downloadURL  https://raw.githubusercontent.com/MetaAchievements/MetaAchievementsExtension/userscript/meta-achievements-token-helper.user.js
// @updateURL    https://raw.githubusercontent.com/MetaAchievements/MetaAchievementsExtension/userscript/meta-achievements-token-helper.user.js
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const OCULUS_PROFILE_URL = 'https://secure.oculus.com/my/profile/';
  const SITE_ORIGIN = 'https://meta-achievements.org';
  const EXTENSION_RELEASE_URL = 'https://github.com/MetaAchievements/MetaAchievementsExtension/releases/latest';
  const PENDING_LOGIN_KEY = 'pendingLoginRequest';
  const PENDING_TOKEN_KEY = 'pendingOculusToken';
  const PENDING_ERROR_KEY = 'pendingOculusError';
  const LOGIN_WINDOW_MS = 5 * 60 * 1000;

  function extractOculusToken(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    const match = trimmed.match(/(OCAQ[A-Za-z0-9_-]+)/);
    return match ? match[1] : '';
  }

  async function gmGet(key, defaultValue = null) {
    if (typeof GM_getValue === 'function') {
      return Promise.resolve(GM_getValue(key, defaultValue));
    }
    return defaultValue;
  }

  async function gmSet(key, value) {
    if (typeof GM_setValue === 'function') {
      return Promise.resolve(GM_setValue(key, value));
    }
  }

  async function gmDelete(key) {
    if (typeof GM_deleteValue === 'function') {
      return Promise.resolve(GM_deleteValue(key));
    }
  }

  function getCookieFromDocument(name) {
    const prefix = `${name}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        try {
          return decodeURIComponent(trimmed.slice(prefix.length));
        } catch (_) {
          return trimmed.slice(prefix.length);
        }
      }
    }
    return '';
  }

  async function queryCookiesRaw(details) {
    if (typeof GM_cookie !== 'undefined' && typeof GM_cookie.list === 'function') {
      return new Promise((resolve) => {
        try {
          GM_cookie.list(details, (cookies, error) => {
            if (error) {
              resolve({ supported: true, cookies: [], error: String(error) });
            } else {
              resolve({ supported: true, cookies: Array.isArray(cookies) ? cookies : [], error: null });
            }
          });
        } catch (err) {
          resolve({ supported: true, cookies: [], error: err?.message || String(err) });
        }
      });
    }

    if (typeof GM !== 'undefined' && GM.cookie && typeof GM.cookie.list === 'function') {
      try {
        const cookies = await GM.cookie.list(details);
        return { supported: true, cookies: Array.isArray(cookies) ? cookies : [], error: null };
      } catch (err) {
        return { supported: true, cookies: [], error: err?.message || String(err) };
      }
    }

    return { supported: false, cookies: [], error: 'GM_cookie API is unavailable in this userscript manager.' };
  }

  function looksLoggedInOnOculusDom() {
    if (!location.hostname.endsWith('oculus.com')) return false;
    const href = location.href.toLowerCase();
    if (href.includes('login') || href.includes('auth.meta.com') || href.includes('facebook.com')) {
      return false;
    }
    const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
    if (hasPasswordInput) return false;
    return location.pathname.startsWith('/my') || document.cookie.length > 0;
  }

  async function inspectOculusCookieState() {
    const primary = await queryCookiesRaw({ url: OCULUS_PROFILE_URL, name: 'oc_ac_at' });
    if (!primary.supported) {
      return { state: 'ERROR', error: primary.error };
    }

    for (const c of primary.cookies) {
      const token = extractOculusToken(c?.value);
      if (token) return { state: 'FOUND', token };
    }

    if (primary.error) {
      const errLower = primary.error.toLowerCase();
      if (errLower.includes('httponly') || errLower.includes('not supported') || errLower.includes('permission')) {
        return { state: 'HTTPONLY_BLOCKED', error: primary.error };
      }
      return { state: 'ERROR', error: primary.error };
    }

    // Check all cookies on secure.oculus.com to distinguish logged-out vs HttpOnly blocked
    const allSite = await queryCookiesRaw({ url: OCULUS_PROFILE_URL });
    const cookies = allSite.cookies || [];
    for (const c of cookies) {
      if (c?.name === 'oc_ac_at') {
        const token = extractOculusToken(c?.value);
        if (token) return { state: 'FOUND', token };
      }
    }

    const hasAnyHttpOnly = cookies.some((c) => Boolean(c?.httpOnly));
    if (cookies.length > 0 && !hasAnyHttpOnly) {
      // Non-HttpOnly cookies exist on secure.oculus.com, yet zero HttpOnly cookies returned -> manager strips HttpOnly
      return { state: 'HTTPONLY_BLOCKED', error: '' };
    }

    if (looksLoggedInOnOculusDom()) {
      // User is already viewing their signed-in Oculus profile page, yet oc_ac_at is invisible
      return { state: 'HTTPONLY_BLOCKED', error: '' };
    }

    return { state: 'NEEDS_LOGIN', error: '' };
  }

  function buildBlockedMessage(rawErr) {
    const detail = rawErr ? ` (${rawErr})` : '';
    return (
      `Tampermonkey Stable / current settings block reading HttpOnly cookies${detail}. ` +
      'To grab oc_ac_at automatically, either switch to Tampermonkey BETA / Violentmonkey (enable "Allow GM_cookie to access HTTP-only cookies"), ' +
      'or use the standalone Browser Extension.'
    );
  }

  function showToast(text, bg = '#0058c6', showExtLink = false) {
    const id = 'metaAchUserscriptToast';
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.style.cssText = [
        'position: fixed',
        'top: 16px',
        'right: 16px',
        'z-index: 2147483647',
        'max-width: 360px',
        'padding: 12px 14px',
        'border-radius: 10px',
        'color: #ffffff',
        'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        'font-size: 13px',
        'line-height: 1.45',
        'font-weight: 600',
        'box-shadow: 0 8px 24px rgba(0,0,0,0.45)',
        'border: 1px solid rgba(255,255,255,0.22)'
      ].join(';');
      document.body.appendChild(el);
    }
    el.style.background = bg;
    el.textContent = '';

    const msgSpan = document.createElement('div');
    msgSpan.textContent = text;
    el.appendChild(msgSpan);

    if (showExtLink) {
      const link = document.createElement('a');
      link.href = EXTENSION_RELEASE_URL;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Download Standalone Browser Extension ↗';
      link.style.cssText = 'display:inline-block;margin-top:8px;color:#93c5fd;text-decoration:underline;font-weight:700;';
      el.appendChild(link);
    }
  }

  // =========================================================================
  // 1. Runner on *.oculus.com — auto-capture token during login handoff
  // =========================================================================
  async function handleOculusDomain() {
    const pendingTs = Number(await gmGet(PENDING_LOGIN_KEY, 0)) || 0;
    const isRequested = pendingTs > 0 && Date.now() - pendingTs < LOGIN_WINDOW_MS;
    if (!isRequested) return;

    let stopped = false;
    let blockedTicks = 0;

    const tryCapture = async () => {
      if (stopped) return true;
      const result = await inspectOculusCookieState();

      if (result.state === 'FOUND') {
        stopped = true;
        await gmDelete(PENDING_LOGIN_KEY);
        await gmDelete(PENDING_ERROR_KEY);
        await gmSet(PENDING_TOKEN_KEY, { token: result.token, ts: Date.now() });
        showToast('✅ Meta token captured! Returning to Meta Achievements...', '#15803d');
        setTimeout(() => {
          try {
            window.close();
          } catch (_) {}
        }, 600);
        return true;
      }

      if (result.state === 'ERROR') {
        stopped = true;
        const msg = buildBlockedMessage(result.error);
        await gmDelete(PENDING_LOGIN_KEY);
        await gmSet(PENDING_ERROR_KEY, { code: 'ERROR', message: msg, ts: Date.now() });
        showToast(msg, '#b91c1c', true);
        return true;
      }

      if (result.state === 'HTTPONLY_BLOCKED') {
        // Give the page 2 polls (~3s) in case oc_ac_at finishes committing after redirect
        blockedTicks += 1;
        if (blockedTicks >= 2) {
          stopped = true;
          const msg = buildBlockedMessage(result.error);
          await gmDelete(PENDING_LOGIN_KEY);
          await gmSet(PENDING_ERROR_KEY, { code: 'HTTPONLY_BLOCKED', message: msg, ts: Date.now() });
          showToast(msg, '#b45309', true);
          return true;
        }
      }

      return false;
    };

    if (await tryCapture()) return;

    const timer = setInterval(async () => {
      if (Date.now() - pendingTs > LOGIN_WINDOW_MS) {
        clearInterval(timer);
        await gmDelete(PENDING_LOGIN_KEY);
        return;
      }
      const finished = await tryCapture();
      if (finished) clearInterval(timer);
    }, 1500);
  }

  // =========================================================================
  // 2. Runner on meta-achievements.org — /settings 1-click UI & menu actions
  // =========================================================================
  function createLoginHandoff(onStatus) {
    let cancelFn = null;

    const promise = (async () => {
      await gmDelete(PENDING_TOKEN_KEY);
      await gmDelete(PENDING_ERROR_KEY);
      await gmSet(PENDING_LOGIN_KEY, Date.now());

      return new Promise((resolve, reject) => {
        let settled = false;
        let tokenListenerId = null;
        let errorListenerId = null;
        let pollTimer = null;
        let timeoutTimer = null;
        let openedTab = null;

        const cleanup = () => {
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          if (timeoutTimer) {
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
          }
          if (typeof GM_removeValueChangeListener === 'function') {
            if (tokenListenerId !== null) {
              try { GM_removeValueChangeListener(tokenListenerId); } catch (_) {}
              tokenListenerId = null;
            }
            if (errorListenerId !== null) {
              try { GM_removeValueChangeListener(errorListenerId); } catch (_) {}
              errorListenerId = null;
            }
          }
        };

        const closeOpenedTab = () => {
          if (openedTab && typeof openedTab.close === 'function') {
            try { openedTab.close(); } catch (_) {}
          }
        };

        const acceptToken = async (payload) => {
          if (settled) return;
          const token = extractOculusToken(payload?.token);
          if (!token) return;
          settled = true;
          cleanup();
          await gmDelete(PENDING_TOKEN_KEY);
          closeOpenedTab();
          resolve(token);
        };

        const acceptFailure = async (errMsg, isBlocked = false, keepTabOpen = false) => {
          if (settled) return;
          settled = true;
          cleanup();
          await gmDelete(PENDING_LOGIN_KEY);
          await gmDelete(PENDING_ERROR_KEY);
          if (!keepTabOpen) closeOpenedTab();
          const err = new Error(errMsg);
          if (isBlocked) err.isBlocked = true;
          reject(err);
        };

        cancelFn = () => acceptFailure('Cancelled waiting for Meta sign-in.', false, false);

        if (typeof GM_addValueChangeListener === 'function') {
          try {
            tokenListenerId = GM_addValueChangeListener(PENDING_TOKEN_KEY, (_n, _o, newVal) => {
              if (newVal?.token) acceptToken(newVal);
            });
            errorListenerId = GM_addValueChangeListener(PENDING_ERROR_KEY, (_n, _o, newVal) => {
              if (newVal?.message) {
                acceptFailure(newVal.message, newVal.code === 'HTTPONLY_BLOCKED' || newVal.code === 'ERROR', true);
              }
            });
          } catch (_) {}
        }

        pollTimer = setInterval(async () => {
          const errPayload = await gmGet(PENDING_ERROR_KEY, null);
          if (errPayload?.message) {
            await acceptFailure(errPayload.message, true, true);
            return;
          }

          const stored = await gmGet(PENDING_TOKEN_KEY, null);
          if (stored?.token) {
            await acceptToken(stored);
            return;
          }

          const check = await inspectOculusCookieState();
          if (check.state === 'FOUND') {
            await gmDelete(PENDING_LOGIN_KEY);
            await acceptToken({ token: check.token });
          } else if (check.state === 'HTTPONLY_BLOCKED' || check.state === 'ERROR') {
            await acceptFailure(buildBlockedMessage(check.error), true, true);
          }
        }, 1500);

        timeoutTimer = setTimeout(() => {
          acceptFailure('Timed out waiting for Meta sign-in (5 minutes).', false, false);
        }, LOGIN_WINDOW_MS);

        if (typeof onStatus === 'function') {
          onStatus('Finish signing in on the Meta tab — it will return automatically once oc_ac_at is ready.');
        }

        if (typeof GM_openInTab === 'function') {
          openedTab = GM_openInTab(OCULUS_PROFILE_URL, { active: true, insert: true, setParent: true });
        } else {
          window.open(OCULUS_PROFILE_URL, '_blank', 'noopener');
        }
      });
    })();

    return {
      promise,
      cancel: () => {
        if (cancelFn) cancelFn();
      }
    };
  }

  function applyTokenToSettingsUI(token) {
    const tokenInput = document.getElementById('oculusTokenInput');
    const saveBtn = document.getElementById('saveOculusTokenBtn');
    if (!tokenInput || !saveBtn) return false;

    tokenInput.value = token;
    tokenInput.dispatchEvent(new Event('input', { bubbles: true }));
    tokenInput.dispatchEvent(new Event('change', { bubbles: true }));
    saveBtn.click();
    return true;
  }

  function renderBlockedStatusLine(statusLine, message) {
    statusLine.style.color = '#fca5a5';
    statusLine.textContent = `${message} `;
    const link = document.createElement('a');
    link.href = EXTENSION_RELEASE_URL;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Get Browser Extension ↗';
    link.style.cssText = 'color:#93c5fd;text-decoration:underline;font-weight:700;';
    statusLine.appendChild(link);
  }

  function injectSettingsGrabButton() {
    const tokenInput = document.getElementById('oculusTokenInput');
    const saveBtn = document.getElementById('saveOculusTokenBtn');
    if (!tokenInput || !saveBtn) return;
    if (document.getElementById('metaAchUserscriptGrabBar')) return;

    const promoBar = document.getElementById('oculusTokenExtensionPromo');
    const actionRow = tokenInput.closest('div[style*="margin-top: 16px"]');
    const insertParent = promoBar?.parentElement || actionRow?.parentElement;
    if (!insertParent) return;

    if (promoBar) promoBar.style.display = 'none';
    const badgeEl = document.getElementById('oculusTokenBadge');
    const alreadyLinked = Boolean(badgeEl && badgeEl.textContent.includes('Verified & Linked'));

    const bar = document.createElement('div');
    bar.id = 'metaAchUserscriptGrabBar';
    bar.style.cssText = [
      'margin-top: 12px',
      'padding: 12px 14px',
      'border-radius: 10px',
      'background: rgba(0, 130, 251, 0.12)',
      'border: 1px solid rgba(0, 130, 251, 0.38)',
      `display: ${alreadyLinked ? 'none' : 'flex'}`,
      'flex-wrap: wrap',
      'align-items: center',
      'justify-content: space-between',
      'gap: 10px'
    ].join(';');

    const textWrap = document.createElement('div');
    textWrap.style.cssText = 'flex: 1 1 220px; font-size: 13px; line-height: 1.45;';

    const titleLine = document.createElement('div');
    titleLine.innerHTML = '🐵 <strong>Token Helper Userscript Active</strong> — grab your <code>oc_ac_at</code> cookie (Tampermonkey BETA / Violentmonkey).';

    const statusLine = document.createElement('div');
    statusLine.id = 'metaAchUserscriptStatusText';
    statusLine.style.cssText = 'font-size: 12px; color: var(--text-secondary, #b8c2d6); margin-top: 3px;';
    statusLine.textContent = 'No DevTools needed. Note: Tampermonkey Stable blocks HttpOnly cookies (use our standalone extension instead).';

    textWrap.appendChild(titleLine);
    textWrap.appendChild(statusLine);

    const grabBtn = document.createElement('button');
    grabBtn.type = 'button';
    grabBtn.id = 'metaAchUserscriptGrabBtn';
    grabBtn.textContent = '⚡ Grab Token from Meta';
    grabBtn.style.cssText = [
      'background: linear-gradient(135deg, #0082fb 0%, #0058c6 100%)',
      'color: #ffffff',
      'border: none',
      'border-radius: 8px',
      'padding: 9px 14px',
      'font-size: 13px',
      'font-weight: 700',
      'cursor: pointer',
      'white-space: nowrap',
      'box-shadow: 0 2px 10px rgba(0, 130, 251, 0.35)'
    ].join(';');

    let activeHandoff = null;

    grabBtn.addEventListener('click', async () => {
      if (activeHandoff) {
        activeHandoff.cancel();
        activeHandoff = null;
        return;
      }

      grabBtn.disabled = true;
      grabBtn.textContent = 'Checking Meta session...';
      statusLine.style.color = '#ffb74d';
      statusLine.textContent = 'Checking oc_ac_at cookie access...';

      try {
        const initial = await inspectOculusCookieState();
        if (initial.state === 'ERROR' || initial.state === 'HTTPONLY_BLOCKED') {
          renderBlockedStatusLine(statusLine, buildBlockedMessage(initial.error));
          grabBtn.disabled = false;
          grabBtn.textContent = '⚡ Grab Token from Meta';
          return;
        }

        let token = initial.state === 'FOUND' ? initial.token : '';
        if (!token) {
          grabBtn.disabled = false;
          grabBtn.textContent = 'Cancel Sign-In';
          statusLine.textContent = 'Opening secure.oculus.com — sign in and wait a moment, or click Cancel.';
          activeHandoff = createLoginHandoff((msg) => {
            statusLine.textContent = msg;
          });
          try {
            token = await activeHandoff.promise;
          } finally {
            activeHandoff = null;
          }
        }

        grabBtn.disabled = true;
        statusLine.style.color = '#81c784';
        statusLine.textContent = 'Token captured! Submitting to Save & Verify...';
        grabBtn.textContent = 'Verifying...';
        applyTokenToSettingsUI(token);
      } catch (err) {
        if (err?.isBlocked) {
          renderBlockedStatusLine(statusLine, err.message);
        } else {
          statusLine.style.color = '#ef4444';
          statusLine.textContent = err?.message || 'Could not capture oc_ac_at cookie.';
        }
      } finally {
        setTimeout(() => {
          grabBtn.disabled = false;
          grabBtn.textContent = '⚡ Grab Token from Meta';
        }, 800);
      }
    });

    bar.appendChild(textWrap);
    bar.appendChild(grabBtn);
    if (promoBar && promoBar.parentElement === insertParent) {
      insertParent.insertBefore(bar, promoBar.nextSibling);
    } else if (actionRow && actionRow.parentElement === insertParent) {
      insertParent.insertBefore(bar, actionRow);
    } else {
      insertParent.appendChild(bar);
    }
  }

  async function obtainTokenForMenuCommand() {
    const initial = await inspectOculusCookieState();
    if (initial.state === 'ERROR' || initial.state === 'HTTPONLY_BLOCKED') {
      const err = new Error(buildBlockedMessage(initial.error));
      err.isBlocked = true;
      throw err;
    }
    if (initial.state === 'FOUND') {
      return initial.token;
    }
    const handoff = createLoginHandoff((msg) => showToast(msg, '#b45309'));
    return handoff.promise;
  }

  function handleSiteDomain() {
    injectSettingsGrabButton();

    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('⚡ Grab & Link Meta Token', async () => {
        try {
          showToast('Checking Meta oc_ac_at session...', '#0058c6');
          const token = await obtainTokenForMenuCommand();

          if (applyTokenToSettingsUI(token)) {
            showToast('✅ Token filled on Settings! Verifying...', '#15803d');
            return;
          }

          const userId = getCookieFromDocument('userId');
          if (!userId) {
            if (typeof GM_setClipboard === 'function') {
              GM_setClipboard(token, 'text');
            }
            showToast('Not signed in on site — token copied to clipboard. Opening Settings...', '#b45309');
            location.href = `${SITE_ORIGIN}/settings`;
            return;
          }

          const res = await fetch('/api/account/oculus-token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, token })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.success) {
            throw new Error(data?.error || `Failed to link token (HTTP ${res.status})`);
          }
          showToast(`✅ Linked token to Oculus ID ${data.oculusId}!`, '#15803d');
        } catch (err) {
          showToast(`❌ ${err?.message || 'Token grab failed'}`, '#b91c1c', Boolean(err?.isBlocked));
        }
      });

      GM_registerMenuCommand('📋 Copy Meta Token (oc_ac_at)', async () => {
        try {
          const token = await obtainTokenForMenuCommand();
          if (typeof GM_setClipboard === 'function') {
            GM_setClipboard(token, 'text');
          } else if (navigator.clipboard) {
            await navigator.clipboard.writeText(token);
          }
          showToast('📋 Copied oc_ac_at token (OCAQ...) to clipboard!', '#15803d');
        } catch (err) {
          showToast(`❌ ${err?.message || 'Could not copy token'}`, '#b91c1c', Boolean(err?.isBlocked));
        }
      });
    }
  }

  if (location.hostname.endsWith('oculus.com')) {
    handleOculusDomain();
  } else if (
    location.hostname === 'meta-achievements.org' ||
    location.hostname.endsWith('.meta-achievements.org')
  ) {
    handleSiteDomain();
  }
})();
