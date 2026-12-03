# Meta Achievements Token Helper

Lightweight **Manifest V3** browser extension prototype for **Meta Achievements** (`https://meta-achievements.org`) that reads your `HttpOnly` `oc_ac_at` cookie from `https://secure.oculus.com` in one click — no DevTools required.

## What It Does
1. **One-click grab right on Settings (`https://meta-achievements.org/settings`)**:
   - Injects a **"Grab Token from Meta"** button inside the Personal Oculus Access Token section.
   - If you are already logged into `secure.oculus.com` in the browser, it fills `oc_ac_at` and runs **Save & Verify Token** automatically.
   - If not logged in yet, it opens a compact popup to `https://secure.oculus.com/my/profile/`, auto-closes as soon as login finishes, and verifies the token.
2. **Toolbar Popup**:
   - Shows whether your Meta `oc_ac_at` session cookie is present.
   - Auto-detects your signed-in Meta Achievements account from site cookies.
   - Links the token to your account (with an optional **Full History Sync** toggle) or copies the clean `OCAQ...` token to your clipboard.

## Minimal Permissions
- `cookies` (only for `https://secure.oculus.com/*` and `https://meta-achievements.org/*`)
- No broad `<all_urls>` or `tabs` permission required.

## Local Testing Instructions

### Chrome / Edge / Brave / Opera
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (`E:\Projects\WebstormProjects\MetaAchievementsExtension`).
4. Visit `https://meta-achievements.org/settings` or click the **Meta Achievements Token Helper** icon in your toolbar.

### Firefox
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...** and select `manifest.json` in this folder.
3. Under Add-on Permissions in Firefox, grant access to `https://secure.oculus.com/*` and `https://meta-achievements.org/*` if prompted.
