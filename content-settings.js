(() => {
  const ext = globalThis.browser || globalThis.chrome;

  async function safeJsonFetch(url, options) {
    const res = await fetch(url, options);
    const rawText = await res.text();
    let data = {};
    try {
      data = JSON.parse(rawText);
    } catch (_) {
      // Non-JSON error page
    }
    return { res, rawText, data };
  }

  async function executeSiteLink({ userId, token, runSync }) {
    const { res, rawText, data } = await safeJsonFetch('/api/account/oculus-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, token })
    });

    if (!res.ok || !data?.success) {
      return {
        ok: false,
        error: data?.error || `Failed to link token (HTTP ${res.status || 'network'}).`,
        details: data?.details || (rawText && rawText.startsWith('<') ? 'Server returned HTML error.' : undefined)
      };
    }

    // Update settings page UI cleanly if user is viewing /settings
    try {
      const tokenInput = document.getElementById('oculusTokenInput');
      const statusMsg = document.getElementById('oculusTokenStatusMsg');
      const badge = document.getElementById('oculusTokenBadge') || document.getElementById('oculusTokenStatusBadge');
      const grabBar = document.getElementById('metaAchExtGrabBar');
      const promoBar = document.getElementById('oculusTokenExtensionPromo');
      if (tokenInput) tokenInput.value = '';
      if (badge) {
        badge.textContent = '✅ Verified & Linked';
        badge.style.background = 'rgba(76, 175, 80, 0.16)';
        badge.style.borderColor = 'rgba(76, 175, 80, 0.4)';
        badge.style.color = '#81c784';
      }
      if (grabBar) grabBar.style.display = 'none';
      if (promoBar) promoBar.style.display = 'none';
      if (statusMsg) {
        statusMsg.style.display = 'block';
        statusMsg.style.color = '#81c784';
        statusMsg.textContent = `✅ Token verified and saved via Extension! (Oculus ID: ${data.oculusId})`;
      }
    } catch (_) {}

    let syncResult = null;
    if (runSync) {
      const syncResp = await safeJsonFetch(`/api/sync/historical/${encodeURIComponent(userId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (syncResp.res.ok && syncResp.data?.success) {
        syncResult = {
          ok: true,
          gamesDiscovered: syncResp.data.gamesDiscovered ?? 0,
          achievementsDiscovered: syncResp.data.achievementsDiscovered ?? 0
        };
      } else {
        syncResult = {
          ok: false,
          error: syncResp.data?.error || `Full History Sync failed (HTTP ${syncResp.res.status})`
        };
      }
    }

    return {
      ok: true,
      oculusId: data.oculusId,
      message: data.message || 'Personal Oculus token verified and linked!',
      syncResult
    };
  }

  ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'EXECUTE_SITE_LINK') return false;

    executeSiteLink({
      userId: message.userId,
      token: message.token,
      runSync: Boolean(message.runSync)
    })
      .then((result) => sendResponse(result))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err?.message || 'Network error contacting Meta Achievements API.'
        });
      });

    return true;
  });

  function injectSettingsGrabButton() {
    const tokenInput = document.getElementById('oculusTokenInput');
    const saveBtn = document.getElementById('saveOculusTokenBtn');
    if (!tokenInput || !saveBtn) return;
    if (document.getElementById('metaAchExtGrabBar')) return;

    const promoBar = document.getElementById('oculusTokenExtensionPromo');
    const actionRow = tokenInput.closest('div[style*="margin-top: 16px"]');
    const insertParent = promoBar?.parentElement || actionRow?.parentElement;
    if (!insertParent) return;

    if (promoBar) promoBar.style.display = 'none';
    const badgeEl = document.getElementById('oculusTokenBadge');
    const alreadyLinked = Boolean(badgeEl && badgeEl.textContent.includes('Verified & Linked'));

    const bar = document.createElement('div');
    bar.id = 'metaAchExtGrabBar';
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
    titleLine.innerHTML = '⚡ <strong>Token Helper Extension Active</strong> — grab your <code>oc_ac_at</code> cookie in one click.';

    const statusLine = document.createElement('div');
    statusLine.id = 'metaAchExtStatusText';
    statusLine.style.cssText = 'font-size: 12px; color: var(--text-secondary, #b8c2d6); margin-top: 3px;';
    statusLine.textContent = 'No DevTools needed. Uses your active secure.oculus.com browser session.';

    textWrap.appendChild(titleLine);
    textWrap.appendChild(statusLine);

    const grabBtn = document.createElement('button');
    grabBtn.type = 'button';
    grabBtn.id = 'metaAchExtGrabBtn';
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
      statusLine.textContent = 'Looking for your oc_ac_at cookie...';

      try {
        let resp = await ext.runtime.sendMessage({ type: 'GRAB_TOKEN' });

        if (!resp?.ok && resp?.needsLogin) {
          grabBtn.textContent = 'Waiting for Meta Sign-In...';
          statusLine.textContent = 'Sign in using the popup window — it will close automatically once done.';
          resp = await ext.runtime.sendMessage({ type: 'OPEN_LOGIN_AND_GRAB' });
        }

        if (!resp?.ok || !resp?.token) {
          statusLine.style.color = '#ef4444';
          statusLine.textContent = resp?.error || 'Could not capture oc_ac_at token.';
          grabBtn.disabled = false;
          grabBtn.textContent = '⚡ Grab Token from Meta';
          return;
        }

        tokenInput.value = resp.token;
        tokenInput.dispatchEvent(new Event('input', { bubbles: true }));
        tokenInput.dispatchEvent(new Event('change', { bubbles: true }));

        statusLine.style.color = '#81c784';
        statusLine.textContent = 'Token captured! Submitting to Save & Verify...';
        grabBtn.textContent = 'Verifying...';

        saveBtn.click();
      } catch (err) {
        statusLine.style.color = '#ef4444';
        statusLine.textContent = err?.message || 'Extension communication failed.';
      } finally {
        setTimeout(() => {
          grabBtn.disabled = false;
          grabBtn.textContent = '⚡ Grab Token from Meta';
        }, 1200);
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

  injectSettingsGrabButton();
})();
