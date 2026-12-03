# Meta Achievements Token Helper (Userscript)

Tampermonkey / Violentmonkey userscript edition of the **Meta Achievements Token Helper**.

> Looking for the standalone browser extension (`chrome://extensions` / Firefox)? See the [`main`](https://github.com/MetaAchievements/MetaAchievementsExtension/tree/main) branch.

## One-Click Install URL
Once Tampermonkey or Violentmonkey is installed in your browser, open this raw `.user.js` link directly:

`https://raw.githubusercontent.com/MetaAchievements/MetaAchievementsExtension/userscript/meta-achievements-token-helper.user.js`

## Important: Enabling `HttpOnly` Cookie Access (`GM_cookie`)
Meta marks the `oc_ac_at` session cookie as `HttpOnly`, so your userscript manager must be configured to allow `@grant GM_cookie` to read `HttpOnly` cookies:

- **Tampermonkey**:
  1. Open Tampermonkey **Settings**.
  2. Set **Config mode** to **Advanced** (top dropdown).
  3. Under **Security** / cookie permissions, allow script cookie access (or grant `oc_ac_at` access when prompted). *Note: if your Tampermonkey stable build restricts cross-origin `HttpOnly` reads, install the standalone MV3 Browser Extension from the `main` branch.*
- **Violentmonkey**:
  1. Open Violentmonkey **Settings** → **Advanced**.
  2. Enable **"Allow `GM_cookie` to access HTTP-only cookies"**.

## Usage
1. Open `https://meta-achievements.org/settings`.
2. Click the injected **⚡ Grab Token from Meta** button inside the Personal Oculus Access Token section.
3. If you're already logged into `secure.oculus.com`, it immediately fills and verifies your token. Otherwise it opens `secure.oculus.com/my/profile/` so you can sign in and automatically passes the token back.
4. You can also click the Tampermonkey/Violentmonkey toolbar icon on `meta-achievements.org` and choose **⚡ Grab & Link Meta Token** or **📋 Copy Meta Token (oc_ac_at)**.
