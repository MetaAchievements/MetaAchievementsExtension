# Meta Achievements Token Helper (Userscript)

> **Recommended for most desktop users:** Use the [**Standalone Browser Extension (`main`)**](https://github.com/MetaAchievements/MetaAchievementsExtension/releases/latest) instead — it works out of the box on Chrome, Edge, Brave, Opera, and Firefox with zero extra configuration.
>
> This userscript edition (`userscript` branch) requires **Tampermonkey BETA** or **Violentmonkey** because Tampermonkey Stable does not expose `HttpOnly` cookies (`oc_ac_at`).

## One-Click Install URL
With **Tampermonkey BETA** or **Violentmonkey** installed, open this raw link:

`https://raw.githubusercontent.com/MetaAchievements/MetaAchievementsExtension/userscript/meta-achievements-token-helper.user.js`

## Enabling `HttpOnly` Cookie Access (`GM_cookie`)
Meta marks `oc_ac_at` as `HttpOnly`, so standard Tampermonkey Stable strips it from `GM_cookie.list()`:

- **Tampermonkey BETA**: Supports `HttpOnly` `GM_cookie` reads natively (make sure Config mode = **Advanced** if prompted for cookie access).
- **Violentmonkey**: Open **Settings** → **Advanced** → enable **"Allow `GM_cookie` to access HTTP-only cookies"**.

## Usage
1. Visit `https://meta-achievements.org/settings`.
2. Click the injected **⚡ Grab Token from Meta** button inside the Personal Oculus Access Token section.
3. If `oc_ac_at` is already readable, it verifies and links immediately; if your browser blocks `HttpOnly` reads, the script tells you right away instead of hanging.
4. While waiting on a Meta sign-in tab, you can click **Cancel Sign-In** at any time.
