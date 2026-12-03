// ==UserScript==
// @name         Meta Achievements Token Helper
// @namespace    https://meta-achievements.org/
// @version      0.1.1
// @description  One-click helper to grab your Meta (oc_ac_at) cookie and link it to your Meta Achievements account without DevTools.
// @author       Meta Achievements
// @icon         https://raw.githubusercontent.com/MetaAchievements/MetaAchievementsExtension/main/icons/icon128.png
// @match        https://meta-achievements.org/*
// @match        https://secure.oculus.com/*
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
  const PENDING_LOGIN_KEY = 'pendingLoginRequest';
  const PENDING_TOKEN_KEY = 'pendingOculusToken';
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

    return { supported: false, cookies: [], error: 'GM_cookie API is not available in this userscript manager.' };
  }

  async function listOculusCookies() {
    const primary = await queryCookiesRaw({ url: OCULUS_PROFILE_URL, name: 'oc_ac_at' });
    if (!primary.supported) {
      return { supported: false, token: '', error: primary.error };
    }

    for (const c of primary.cookies) {
      const token = extractOculusToken(c?.value);
      if (token) return { supported: true, token, error: null };
    }

    // Fallback query without url filter when executing directly on secure.oculus.com
    if (location.hostname.endsWith('oculus.com')) {
      const secondary = await queryCookiesRaw({ name: 'oc_ac_at' });
      for (const c of secondary.cookies) {
        const domain = String(c?.domain || '').toLowerCase();
        if (domain && !domain.includes('oculus.com') && !domain.includes('meta.com')) continue;
        const token = extractOculusToken(c?.value);
        if (token) return { supported: true, token, error: null };
      }
      if (secondary.error) {
        return { supported: true, token: '', error: secondary.error };
      }
    }

    return { supported: true, token: '', error: primary.error };
  }

  function formatCookieHelpMessage(rawErr) {
    const detail = rawErr ? ` (${rawErr})` : '';
    return (
      `Could not access the HttpOnly oc_ac_at cookie${detail}. ` +
      'Make sure HttpOnly cookie access is enabled: in Tampermonkey set Config mode = Advanced and allow cookie access, ' +
      'or in Violentmonkey enable "Allow GM_cookie to access HTTP-only cookies" in Advanced Settings — or use the standalone browser extension release.'
    );
  }

  function showToast(text, bg = '#0058c6') {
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
        'max-width: 340px',
        'padding: 12px 14px',
        'border-radius: 10px',
        'color: #ffffff',
        'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        'font-size: 13px',
        'font-weight: 600',
        'box-shadow: 0 8px 24px rgba(0,0,0,0.4)',
        'border: 1px solid rgba(255,255,255,0.2)'
      ].join(';');
      document.body.appendChild(el);
    }
    el.style.background = bg;
    el.textContent = text;
  }

  // =========================================================================
  // 1. Runner on secure.oculus.com — auto-capture token during login handoff
  // =========================================================================
  async function handleOculusDomain() {
    const pendingTs = Number(await gmGet(PENDING_LOGIN_KEY, 0)) || 0;
    const isRequested = pendingTs > 0 && Date.now() - pendingTs < LOGIN_WINDOW_MS;
    if (!isRequested) return;

    let stopped = false;
    const tryCapture = async () => {
      if (stopped) return true;
      const res = await listOculusCookies();
      if (!res.supported) {
        stopped = true;
        showToast(formatCookieHelpMessage(res.error), '#b91c1c');
        return true;
      }
      if (!res.token) return false;

      stopped = true;
      await gmDelete(PENDING_LOGIN_KEY);
      await gmSet(PENDING_TOKEN_KEY, { token: res.token, ts: Date.now() });
      showToast('✅ Meta token captured! Returning to Meta Achievements...', '#15803d');

      setTimeout(() => {
        try {
          window.close();
        } catch (_) {}
      }, 600);
      return true;
    };

    if (await tryCapture()) return;

    const timer = setInterval(async () => {
      if (Date.now() - pendingTs > LOGIN_WINDOW_MS) {
        clearInterval(timer);
        await gmDelete(PENDING_LOGIN_KEY);
        return;
      }
      const captured = await tryCapture();
      if (captured) clearInterval(timer);
    }, 1500);
  }

  // =========================================================================
  // 2. Runner on meta-achievements.org — /settings 1-click UI & menu actions
  // =========================================================================
  async function requestLoginHandoffAndWait(onStatus) {
    await gmDelete(PENDING_TOKEN_KEY);
    await gmSet(PENDING_LOGIN_KEY, Date.now());

    return new Promise((resolve, reject) => {
      let settled = false;
      let listenerId = null;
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
        if (listenerId !== null && typeof GM_removeValueChangeListener === 'function') {
          try {
            GM_removeValueChangeListener(listenerId);
          } catch (_) {}
          listenerId = null;
        }
      };

      const acceptToken = async (payload) => {
        if (settled) return;
        const token = extractOculusToken(payload?.token);
        if (!token) return;
        settled = true;
        cleanup();
        await gmDelete(PENDING_TOKEN_KEY);
        if (openedTab && typeof openedTab.close === 'function') {
          try {
            openedTab.close();
          } catch (_) {}
        }
        resolve(token);
      };

      if (typeof GM_addValueChangeListener === 'function') {
        try {
          listenerId = GM_addValueChangeListener(PENDING_TOKEN_KEY, (_name, _oldVal, newVal) => {
            if (newVal?.token) acceptToken(newVal);
          });
        } catch (_) {}
      }

      pollTimer = setInterval(async () => {
        const stored = await gmGet(PENDING_TOKEN_KEY, null);
        if (stored?.token) {
          await acceptToken(stored);
          return;
        }
        const direct = await listOculusCookies();
        if (direct.supported && direct.token) {
          await gmDelete(PENDING_LOGIN_KEY);
          await acceptToken({ token: direct.token });
        }
      }, 1500);

      timeoutTimer = setTimeout(async () => {
        if (settled) return;
        settled = true;
        cleanup();
        await gmDelete(PENDING_LOGIN_KEY);
        reject(new Error('Timed out waiting for Meta sign-in (5 minutes).'));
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
  }

  async function obtainTokenInteractive(onStatus) {
    const initial = await listOculusCookies();
    if (!initial.supported) {
      throw new Error(formatCookieHelpMessage(initial.error));
    }
    if (initial.token) {
      return initial.token;
    }
    return requestLoginHandoffAndWait(onStatus);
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

  function injectSettingsGrabButton() {
    const tokenInput = document.getElementById('oculusTokenInput');
    const saveBtn = document.getElementById('saveOculusTokenBtn');
    if (!tokenInput || !saveBtn) return;
    if (document.getElementById('metaAchUserscriptGrabBar')) return;

    const actionRow = tokenInput.closest('div[style*="margin-top: 16px"]');
    if (!actionRow || !actionRow.parentElement) return;

    const promoBar = document.getElementById('oculusTokenExtensionPromo');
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
    titleLine.innerHTML = '🐵 <strong>Token Helper Userscript Active</strong> — grab your <code>oc_ac_at</code> cookie in one click.';

    const statusLine = document.createElement('div');
    statusLine.id = 'metaAchUserscriptStatusText';
    statusLine.style.cssText = 'font-size: 12px; color: var(--text-secondary, #b8c2d6); margin-top: 3px;';
    statusLine.textContent = 'No DevTools needed. Requires GM_cookie / HttpOnly cookie permission enabled.';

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

    grabBtn.addEventListener('click', async () => {
      grabBtn.disabled = true;
      grabBtn.textContent = 'Checking Meta session...';
      statusLine.style.color = '#ffb74d';
      statusLine.textContent = 'Reading oc_ac_at cookie via userscript manager...';

      try {
        const token = await obtainTokenInteractive((msg) => {
          grabBtn.textContent = 'Waiting for Meta Sign-In...';
          statusLine.textContent = msg;
        });

        statusLine.style.color = '#81c784';
        statusLine.textContent = 'Token captured! Submitting to Save & Verify...';
        grabBtn.textContent = 'Verifying...';
        applyTokenToSettingsUI(token);
      } catch (err) {
        statusLine.style.color = '#ef4444';
        statusLine.textContent = err?.message || 'Could not capture oc_ac_at cookie.';
      } finally {
        setTimeout(() => {
          grabBtn.disabled = false;
          grabBtn.textContent = '⚡ Grab Token from Meta';
        }, 1200);
      }
    });

    bar.appendChild(textWrap);
    bar.appendChild(grabBtn);
    actionRow.parentElement.insertBefore(bar, actionRow);
  }

  function handleSiteDomain() {
    injectSettingsGrabButton();

    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('⚡ Grab & Link Meta Token', async () => {
        try {
          showToast('Checking Meta oc_ac_at session...', '#0058c6');
          const token = await obtainTokenInteractive((msg) => showToast(msg, '#b45309'));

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
          showToast(`❌ ${err?.message || 'Token grab failed'}`, '#b91c1c');
        }
      });

      GM_registerMenuCommand('📋 Copy Meta Token (oc_ac_at)', async () => {
        try {
          const token = await obtainTokenInteractive((msg) => showToast(msg, '#b45309'));
          if (typeof GM_setClipboard === 'function') {
            GM_setClipboard(token, 'text');
          } else if (navigator.clipboard) {
            await navigator.clipboard.writeText(token);
          }
          showToast('📋 Copied oc_ac_at token (OCAQ...) to clipboard!', '#15803d');
        } catch (err) {
          showToast(`❌ ${err?.message || 'Could not copy token'}`, '#b91c1c');
        }
      });
    }
  }

  if (location.hostname.endsWith('oculus.com')) {
    handleOculusDomain();
  } else if (location.hostname === 'meta-achievements.org') {
    handleSiteDomain();
  }
})();
