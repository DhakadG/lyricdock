# LyricDock sign-in (SSO) rollout: secrets and steps

Never print or paste a secret's value.

## State (2026-10-08)

- **Branch** `web-fixes-apple` merged into `main` and pushed (2026-10-08). The gates have been on since then (section 2).
- **Sign-in belongs to LyricDock, not the apex domain.**
  - It runs at `auth.lyricdock.losthusky.qzz.io` (Worker `lyricdock-auth`).
  - The session cookie `__Secure-ld_sso` is scoped to `lyricdock.losthusky.qzz.io`, so only `app.`, `admin.` and `art.`
    under lyricdock receive it.
  - Sign-in only ever returns to `*.lyricdock.losthusky.qzz.io` pages (tests/sso.test.mjs checks the apex and ntfy are
    refused).
  - The earlier apex Worker `losthusky-auth` (`auth.losthusky.qzz.io`) was deleted on 2026-10-08.
- **Deployed**:
  - `lyricdock-auth`, `lyricdock-app` and `lyricdock-cloud`, always behind the sign-in.
- **ntfy** (`ntfy.losthusky.qzz.io`) is an apex service, so it doesn't use LyricDock's sign-in.
  - Its owner access is the `PUBLISH_TOKEN`: `Bearer` from scripts, or the browser's password prompt with any user name
    and the token as password.

## 1. The secrets

The owner's step-by-step guide (Google console, TURN) is **docs/setup-guide.md**. This table is the state.

| Secret                                     | Goes to               | Source                                                                                                | Status                                                                                      |
| ------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `SSO_PRIVATE_JWK`                          | auth Worker           | `secrets/SSO_PRIVATE_JWK.json`                                                                        | done (matches `auth/sso.js`, kid `mupbl6zw`)                                                |
| `PUBLISH_TOKEN`                            | ntfy Worker + your PC | `secrets/PUBLISH_TOKEN.txt`                                                                           | done (random)                                                                               |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | auth Worker           | `secrets/google-client.json`: the client's downloaded JSON, `.web.client_id` and `.web.client_secret` | **user**, setup-guide part 1                                                                |
| `TURN_KEY_ID`, `TURN_KEY_TOKEN`            | web Worker            | `secrets/TURN_KEY_ID.txt`, `secrets/TURN_KEY_TOKEN.txt`                                               | **user**, setup-guide part 2 (dashboard or `scripts/new-turn-key.ps1`)                      |
| `SYNC_KEY`                                 | cloud Worker          | `secrets/SYNC_KEY.txt` (random 32 bytes, base64)                                                      | done 2026-10-08. Changing it loses every account's synced settings                          |
| `CF_API_TOKEN`                             | cloud Worker          | already set                                                                                           | unchanged (`ADMIN_PASSWORD` is no longer used: `npx wrangler secret delete ADMIN_PASSWORD`) |

Google client facts (for checking the user's setup):

- Project `youtubedata-lyricsdockapp`, consent screen `LyricDock`, **External**, published.
- Authorized domain `losthusky.qzz.io`, home page `https://lyricdock.losthusky.qzz.io/`.
- Web client `LyricDock sign-in` with redirect URI `https://auth.lyricdock.losthusky.qzz.io/callback`.

### Decisions (defaults are fine)

- **Who may sign in** (`auth/wrangler.jsonc` → `ALLOWED_EMAILS`): `""` (default) lets in any Google account with a
  verified email; a comma list lets in only those people.
- **Who may open admin** (`cloud/wrangler.jsonc` → `ADMIN_EMAILS`, decided 2026-10-08): only
  the owner account.
- **Spicy Lyrics in the browser (optional)**: allow origin `https://app.lyricdock.losthusky.qzz.io` for your key in
  the Spicy Lyrics developer dashboard.

## 2. Rollout (once the files exist)

PowerShell, repo root, branch `web-fixes-apple`.

- [x] **Files present** (2026-10-08; first TURN pair was an SFU app by mistake, replaced with a real TURN key):
      `Test-Path secrets/google-client.json, secrets/TURN_KEY_ID.txt, secrets/TURN_KEY_TOKEN.txt, secrets/SSO_PRIVATE_JWK.json, secrets/PUBLISH_TOKEN.txt`
  - Also check the JSON is the right client: `.web.redirect_uris` contains `https://auth.lyricdock.losthusky.qzz.io/callback`
    and `.web.project_id` is `youtubedata-lyricsdockapp`. Print only those two fields, never the secret.
- [x] **Secrets into Cloudflare** (2026-10-08: auth 3, web 2; ntfy PUBLISH_TOKEN + LYRICDOCK_PUBLISH_TOKEN go in with the ntfy deploy). The lines:
  ```powershell
  function put($dir, $name, $file) { Push-Location $dir; try { (Get-Content $file -Raw).Trim() | npx wrangler secret put $name } finally { Pop-Location } }
  $g = (Get-Content secrets/google-client.json -Raw | ConvertFrom-Json).web
  Push-Location auth; try { $g.client_id | npx wrangler secret put GOOGLE_CLIENT_ID; $g.client_secret | npx wrangler secret put GOOGLE_CLIENT_SECRET } finally { Pop-Location }
  put auth SSO_PRIVATE_JWK      ../secrets/SSO_PRIVATE_JWK.json
  put web  TURN_KEY_ID          ../secrets/TURN_KEY_ID.txt
  put web  TURN_KEY_TOKEN       ../secrets/TURN_KEY_TOKEN.txt
  put ntfy PUBLISH_TOKEN        ../secrets/PUBLISH_TOKEN.txt
  [Environment]::SetEnvironmentVariable('LYRICDOCK_PUBLISH_TOKEN', (Get-Content secrets/PUBLISH_TOKEN.txt -Raw).Trim(), 'User')
  ```
  Check with `npx wrangler secret list` in each folder: auth 3 names, web 2, ntfy 1 (names only).
- [x] **Sign-in works on its own** (2026-10-08, owner signed in with Google):
  - `node tests/sso.test.mjs` prints `sso ok` (it makes its own key pair, so it runs anywhere).
  - The user opens https://auth.lyricdock.losthusky.qzz.io/login, signs in, and the auth page shows their name.
  - Errors: `cd auth; npx wrangler tail`.
- [x] **Web gate on** (2026-10-08): `web/wrangler.jsonc` → `"SSO": "on"`, then `./scripts/build-web.ps1 -Deploy`.
  - A private window to https://app.lyricdock.losthusky.qzz.io goes to Google and comes back.
  - `/turn` returns `iceServers` with `turn:` URLs when signed in, 401 when signed out.
  - `/manifest.webmanifest` and `/sw.js` still load signed out.
- [x] **Admin gate on** (2026-10-08): `cloud/wrangler.jsonc` → `"ADMIN_SSO": "on"`, then `cd cloud; npx wrangler deploy`.
  - https://admin.lyricdock.losthusky.qzz.io asks for Google, lets the owner account in and refuses any other
    account.
- [x] **Switches removed** (security audit, after v1.8.8): the gates are always on now. `SSO`, `ADMIN_SSO` and
      `API_SSO` and the admin password login are gone from the code, so none can be turned off by a config change.
- [x] **ntfy owner gate** (2026-10-08): `cd ntfy; npm i; npx wrangler deploy` (Cloudflare Containers; see docs/ntfy.md).
  - `./scripts/ping-update.ps1` says "Update ping sent".
  - A phone and the web app still pair (the `ld*` topics stay open).
  - https://ntfy.losthusky.qzz.io/ asks for a password (the token).
- [ ] **Rollback if anyone is locked out**: set the switch back to `"off"` and redeploy that Worker
      (ntfy: `npx wrangler rollback`).
- [x] **Merge and sync** (2026-10-08, before the gates, so the owner can test sign-in from main):
  ```powershell
  git checkout main; git merge --ff-only web-fixes-apple   # if main moved: git merge web-fixes-apple
  git push origin main; git branch -d web-fixes-apple
  ```
  - The phone app and the Spotify extension get the shared changes with the next `scripts/release.ps1`.
- [ ] **Clean up**:
  - Delete `%TEMP%\lh_sso_priv.json` once the secret is set.
  - Update memory `sso-and-links.md`.

## 3. Sign-in in every app (2026-10-08)

Every LyricDock screen needs a sign-in, not just the web app.

- **Phone app** (`assets/account.js`): a sign-in screen covers the app until signed in.
  - _Sign in with Google_ opens `auth.lyricdock.../login?app=<PKCE challenge>` in the phone's browser (Google refuses
    sign-in inside a WebView). Kiosk mode unpins the dock while the browser is open; `onResume` pins it again.
  - The browser comes back through `intent://signed-in?code=...;scheme=lyricdock;package=com.you.lyricdock`
    (`lyricdock://signed-in` elsewhere): `MainActivity.signedIn` -> `Account.check()` -> `POST /token` with the
    code and the verifier -> a 90-day app token, renewed once a day while the app runs.
  - Already signed in on that browser: no Google page, the browser bounces straight back (about 2 s).
- **Web app**: the Worker gate (SSO on) plus `account.js`, whose `POST /token` with the cookie gives the same token
  and renews the cookie (sliding 14 days). An installed app running from its cache goes to sign-in on a 401.
- **Cover API** (`cloud`, always on; the `API_SSO` switch is gone): `/v1/cover` answers `Authorization: Bearer <app token>` only.
  `/v1/ping` and `/v1/health` stay open, so old builds still show in the dashboard.
- **Favicon**: `auth/brand.js` links every LyricDock site to `app.lyricdock.../icons/` and redirects `/favicon.ico`.
- [x] auth, cloud and web deployed; phone round trip tested on the Galaxy M01 (R9ZN905WPLJ, kiosk).
- [x] Released v1.8.8 (2026-10-08) (`scripts/release.ps1`): phones update to the build with the sign-in screen.
- [x] `API_SSO` on (2026-10-08) (`cloud/wrangler.jsonc`), `cd cloud; npx wrangler deploy`: no token = 401, phone token = 200.
- [x] ntfy owner gate (2026-10-08): other topics and the web UI 401 without the token, `ld*` topics open, ping sent.

## 4. Signing out for real (2027-01)

A token used to stay good until its 90 days were over, whatever the person pressed. Now the auth Worker keeps a record per
account in a Durable Object (`Sessions`): when everything was signed out, which sign-ins ended, which one-time codes were
used.

- Every sign-in has an id (`sid` claim) that its renewals keep. _Sign out_ ends that one; _Sign out everywhere_ (app:
  Settings → Account; browser: the auth page) ends all issued before now.
- `web` and `cloud` ask that record through the binding `SESSIONS` (`script_name: lyricdock-auth`) and remember the answer
  for a minute, so a sign-out reaches every server within a minute. If the record can't be read, people stay signed in.
- **Deploy order: auth first, then cloud and web.** They bind to the class auth creates, so their deploy fails without it.
- Tests: `node tests/signout.test.mjs`.

## Notes

- Rotating the SSO key: add the new public key to `KEYS` in `auth/sso.js`, deploy every Worker that imports it (auth,
  web, cloud), then switch the `SSO_PRIVATE_JWK` secret.
- Sessions last 14 days. When one expires in the installed web app, `rtc.js` sends the page to
  `auth.lyricdock.../login` (on `/turn`'s 401) and back.
- Web review fixes and the Apple-device audit: done; the handover is in git history (`git log -- docs/web-fixes-handover.md`).
