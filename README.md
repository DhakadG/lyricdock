# LyricDock

Turn an old Android phone, a tablet or a small Android device into a desk display for Spotify: album art, a moving
background and word-by-word synced lyrics — the [Spicy Lyrics](https://github.com/Spikerko/spicy-lyrics) experience
on a second screen, with play / pause / next / previous / seek / like / volume from the touchscreen.

It works **with** Spotify on your computer (through a small Spicetify extension) or **without any computer at all**
(the phone reads your Spotify account directly). Pick whatever fits — every combination is mapped out below.

- [How it works](#how-it-works)
- [Pick your setup](#pick-your-setup) — every mode and combination
- [What you need](#what-you-need) — devices, accounts and API keys
- [Keys and accounts: how to get them](#keys-and-accounts-how-to-get-them)
- [Setup guides](#setup-guides) — step by step for each mode
- [Using it](#using-it) — controls, settings, presets, updates
- [Settings reference](#settings-reference) — every setting, its default and what it does
- [Troubleshooting](#troubleshooting)
- [Privacy and security](#privacy-and-security)
- [Uninstalling](#uninstalling)
- [Development](#development)

---

## How it works

```
                 ┌─────────────────────────── Desktop mode ────────────────────────────┐
 Spotify desktop │  LyricDock extension (Spicetify)                                     │
 + Spicetify     │   · reads the playing track, position, liked state, audio quality   │
                 │   · reads lyrics Spicy Lyrics already fetched, else Spotify / LRCLIB │
                 └────────────┬─────────────────────────────────────────────────────────┘
                              │  direct Wi-Fi / LAN (WebRTC data channel, ~7 ms)
                              │  (setup handshake via an encrypted mailbox on LyricDock's ntfy)
                              ▼
                     ┌─────────────────┐        Spotify Web API (your own Client ID)
                     │  LyricDock app  │◄────── Standalone mode: follows whatever device
                     │  (Android)      │        your account is playing on, anywhere
                     └─────────────────┘        + Spicy Lyrics, NetEase, Kugou… / LRCLIB
```

- **Desktop mode** — Spotify on your Windows PC with [Spicetify](https://spicetify.app) runs the LyricDock
  extension. It streams the track, position and lyrics straight to the phone over your local network. Best lyrics
  coverage (it reuses what Spicy Lyrics already loaded), instant sync, no extra API keys.
- **Standalone mode** — no PC, no Spicetify. The phone signs in to **your Spotify account** through the Spotify Web
  API (your own free developer "app", a 5-minute setup) and follows playback on any device: your phone's Spotify, a
  speaker, the web player, a car. Lyrics come from Spicy Lyrics, NetEase, QQ Music, Kugou and LRCLIB.
- **Auto** (the default) — desktop mode while Spotify plays on the PC, standalone otherwise. Switches by itself.

---

## Pick your setup

### The modes

| Mode                                 | What drives the display                  | Needs a PC? | Needs Spicetify? | Keys needed                                     | Works away from home? |
| ------------------------------------ | ---------------------------------------- | ----------- | ---------------- | ----------------------------------------------- | --------------------- |
| **Desktop · wireless** (recommended) | Spotify on your PC                       | yes         | yes              | none                                            | no (same network)     |
| **Desktop · wired (USB tethering)**  | Spotify on your PC, over a USB cable     | yes         | yes              | none                                            | no                    |
| **Standalone**                       | your Spotify account, any device         | **no**      | **no**           | Spotify Client ID (+ optional Spicy key)        | **yes** (internet)    |
| **Auto** (desktop + standalone)      | PC while it plays, account otherwise     | optional    | optional         | as above                                        | partly                |
| **Desktop · away from home**         | Spotify on your PC, phone elsewhere      | yes         | yes              | a TURN server ([setup](#h-away-from-home-turn)) | **yes**               |
| **Developer · adb**                  | Spotify on your PC, via adb port forward | yes         | yes              | none                                            | no                    |

### Every combination

The display app is the same everywhere; these are independent choices you can mix:

| Choice                        | Options                                                                                      | Where to set it                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Playback source               | **Auto** · Desktop only · Spotify account only                                               | Phone: Settings → Music                              |
| Connection to the PC          | **Wireless** (Wi-Fi/LAN) · Wired (USB tethering) · adb (developers)                          | automatic; see [guides](#setup-guides)               |
| How the app runs              | **Normal app** · **Kiosk** (dedicated dock: full screen, boots into it, silent updates)      | Install method; leave kiosk in Settings → Screen     |
| Pairing with the PC           | **Pairing code** (once) · **Automatic via your Spotify account** · several phones per PC     | Spotify: LyricDock button → Devices                  |
| Signalling (connection setup) | **LyricDock's own ntfy** (always) · plus your own ntfy server or the Helper's local relay    | Phone: Settings → Connection → Fine-tuning           |
| Lyrics source                 | Desktop Spicy cache → Spotify → LRCLIB · Spicy Lyrics, LRCLIB, NetEase, QQ Music, Kugou      | automatic; the order is in Settings → Lyrics sources |
| Device                        | Phone · tablet · Android TV box · custom Android build (e.g. Raspberry Pi + LineageOS)       | see [What you need](#what-you-need)                  |
| Look                          | 7 layouts × 7 backgrounds (incl. Spotify Canvas and music video) × all settings, or a preset | Settings (phone) or the LyricDock panel in Spotify   |

Common recipes:

- **"Just a lyrics screen next to my PC"** → Desktop · wireless, normal app, pairing code. Nothing but Spicetify.
- **"A dedicated dock that is always on"** → Desktop · wireless (or Auto), **kiosk**, on a charger.
- **"I don't use Spicetify / I listen on my phone or a speaker"** → Standalone, with a Spotify Client ID and a
  Spicy Lyrics key if you want one.
- **"Both"** → Auto: the PC when it plays, your account otherwise. Pair once and sign in once.
- **"My Wi-Fi blocks devices from talking to each other"** → Desktop · wired (USB tethering) or Standalone.
- **"A screen in two rooms"** → pair both phones with the same Spotify; each keeps its own settings.
- **"Nothing should leave my network"** → turn on the Helper's local relay and point the phones at it.

---

## What you need

### Devices

|                        | Minimum                                               | Notes                                                                                                                                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Display device         | **Android 8.0+** (API 26), Android System WebView 99+ | Tested on a Samsung Galaxy M01 (Android 12, 3 GB, not rooted). Tablets work. Android TV boxes work but need a touchscreen or mouse for the controls. Custom builds (e.g. a Raspberry Pi 4/5 with [LineageOS](https://konstakang.com/devices/rpi4/) and a touchscreen) work if they have Google's WebView and WebGL. |
| Dynamic background     | WebGL                                                 | Without WebGL the app falls back to a blurred cover.                                                                                                                                                                                                                                                                |
| PC (desktop mode)      | Windows 10/11 with Spotify desktop                    | The extension itself is cross-platform Spicetify, but the installer scripts are Windows PowerShell.                                                                                                                                                                                                                 |
| Network (desktop mode) | PC and phone on the **same network**                  | Wi-Fi with "AP/client isolation" off, or a USB cable (tethering).                                                                                                                                                                                                                                                   |

### Accounts and keys

| What                                         | Needed for                                                                                         | Cost            | Where                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Spotify account                              | everything                                                                                         | Free or Premium | —                                                                                                                      |
| **Spotify Premium**                          | play / pause / skip / seek / volume **in standalone mode**, and for owning a Spotify developer app | paid            | —                                                                                                                      |
| [Spicetify](https://spicetify.app)           | desktop mode                                                                                       | free            | [spicetify.app/docs/getting-started](https://spicetify.app/docs/getting-started)                                       |
| **Spotify Client ID**                        | standalone mode, and automatic pairing by account                                                  | free            | [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) — [how](#spotify-client-id-standalone-mode) |
| **Spicy Lyrics publishable key** (`sl_pk_…`) | optional: your own limit at Spicy Lyrics instead of the shared one                                 | free            | [developers.spicylyrics.org](https://developers.spicylyrics.org) — [how](#spicy-lyrics-api-key-optional)               |
| Spicy Lyrics extension                       | best lyrics in desktop mode (optional)                                                             | free            | Spicetify Marketplace → "Spicy Lyrics"                                                                                 |

**Not needed, never use:** a Spotify _client secret_ (LyricDock uses PKCE, no secret exists in it), a Spicy Lyrics
_secret_ key (`sl_sk_…`), your Spotify password anywhere except Spotify's own sign-in page.

---

## Keys and accounts: how to get them

### Spotify Client ID (standalone mode)

Your own Spotify "app" lets the phone read your playback from Spotify's Web API. It takes about 5 minutes:

1. Go to **[developer.spotify.com/dashboard](https://developer.spotify.com/dashboard)** and log in with your Spotify
   account (the owner of a developer app needs **Premium**). Accept the developer terms if asked.
2. Click **Create app**.
   - **App name:** anything, e.g. `LyricDock`. **App description:** anything.
   - **Redirect URI:** `http://127.0.0.1:8976/callback` — exactly this, then click **Add**.
   - **Which API/SDKs are you planning to use?** tick **Web API**.
   - Accept the terms → **Save**.
3. Open the app → **Settings** → copy the **Client ID** (32 characters, letters a–f and digits).
   Ignore the client secret — LyricDock doesn't use one.
4. **Other people's accounts:** new apps are in _Development mode_, limited to **5 users**. To let someone else sign
   in, add their Spotify e-mail under **User Management** in the app's settings. You don't need to add yourself.
5. On the phone: **Settings (⚙) → Music → Spotify Client ID** → paste → **Spotify account → Sign in** →
   log in on Spotify's page → **Agree**. The status shows _Signed in · <device>_ when something plays.

### Spicy Lyrics API key (optional)

Signed-in screens already get Spicy Lyrics through LyricDock's server. With a key of your own the phone asks Spicy Lyrics
directly, with its own limit:

1. Go to **[developers.spicylyrics.org](https://developers.spicylyrics.org)** and sign in.
2. Create an application (name/URL: anything, e.g. `LyricDock` and this repo's URL).
3. Open it → **Client access (no backend)** → create a **publishable key** (starts with `sl_pk_`).
4. Under the key's allowed origins, enable **No origin header** (the phone app calls the API natively, without a
   browser origin).
5. On the phone: **Settings → Lyrics sources → Spicy Lyrics API key** → paste.
   **Never** paste a secret key (`sl_sk_…`) — those are for servers only.

Lyrics are cached on the phone for 7 days. The provider (and, for community syncs, the uploader and maker) is always
shown under the lyrics, as the API terms require.

### Spicetify (desktop mode)

Follow **[spicetify.app/docs/getting-started](https://spicetify.app/docs/getting-started)** — on Windows it is one
PowerShell line:

```powershell
iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex
```

Optional but recommended: install **Spicy Lyrics** from the Spicetify Marketplace. LyricDock reuses the lyrics Spicy
Lyrics has already loaded (no extra requests), which gives the best word-synced coverage.

---

## Setup guides

### A. Desktop · wireless (recommended)

**1. PC — install the extension** (PowerShell, not as administrator):

```powershell
iwr -useb https://raw.githubusercontent.com/DhakadG/lyricdock/main/updater/install.ps1 | iex
```

macOS (or Linux) — Terminal, not with `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/DhakadG/lyricdock/main/updater/install.sh | bash
```

It checks Spicetify, closes Spotify, installs the auto-updating LyricDock loader, registers the
`lyricdock-updater://` link (used by the Update button; Windows only) and re-applies Spicetify. Spotify restarts with a
**LyricDock button** (screen icon) in the top bar. Re-run the same line any time to repair — for example after a
Spotify update wiped Spicetify.

**2. Phone — install the app** (pick one):

- **Normal app:** on the phone, open
  [github.com/DhakadG/lyricdock/releases/latest](https://github.com/DhakadG/lyricdock/releases/latest), download
  `lyricdock-vX.Y.Z.apk`, open it and allow installing from your browser when Android asks. Open **LyricDock**.
- **Dedicated dock (kiosk):** see [E. Kiosk](#e-kiosk-dedicated-dock).

**3. Pair (once).** The phone shows a code like `K7QX-9MP-2F2` (on the waiting screen, and in Settings → Connection).
In Spotify click the **LyricDock** button → **Pair phone** → type the code → **Pair**. Play something: the phone
follows within a second. The dot on the top-bar button is green when connected. From now on it reconnects by itself.

_Automatic pairing instead:_ if the phone is signed in to the same Spotify account ([Client ID](#spotify-client-id-standalone-mode)),
Spotify finds it without the code — both screens show the same 6 digits: tap **Allow** on the phone and **Same digits** in Spotify.

### B. Desktop · wired (USB tethering)

For networks that block device-to-device traffic, or if you prefer a cable. No adb involved:

1. Do **A** (extension, app, pairing).
2. Connect the phone to the PC with a USB **data** cable.
3. Phone: **Settings → Connections → Mobile Hotspot and Tethering → USB tethering** (wording varies by brand).
4. The PC and phone now share a private network over the cable; LyricDock's direct connection uses it like Wi-Fi.

5. Auto uses whichever network works. To force the cable: **Settings → Connection → Fine-tuning → Connection path → Prefer USB
   cable**. This only works when the PC's own network goes through the phone (the PC has no other network, or Windows
   prefers the tethered adapter): Spotify's WebRTC offers only the PC's main network interface. Settings → Connection
   → Link shows which path is in use (_USB cable (192.168.x.x)_ or _direct Wi-Fi_) and the round-trip time.

> The phone still needs internet (Wi-Fi or mobile data) for the few-hundred-byte connection setup; the music data then
> flows over the cable.

### C. Standalone (no PC, no Spicetify)

1. Install the app (A.2 or E).
2. Create a [Spotify Client ID](#spotify-client-id-standalone-mode) and sign in on the phone.
3. Lyrics need nothing more: word-synced ones come through your LyricDock sign-in. Your own
   [Spicy Lyrics API key](#spicy-lyrics-api-key-optional) is optional.
4. Settings → Music → **Playback source: Spotify account** (or leave **Auto**).
5. Play Spotify anywhere (phone, speaker, web player). The display follows within a second or two; its controls
   control that device (Premium).

### D. Auto (desktop + standalone)

Do **A** and **C**. Leave **Source: Auto**. While Spotify plays on the PC, the display follows the PC (instant,
Spicy's lyrics); when the PC is off or idle it follows your account. A short notice tells you when it switches.

### E. Kiosk (dedicated dock)

Kiosk mode makes LyricDock the phone's only app: full screen, no lock screen or status bar, starts on boot, stays on
while charging, and updates install silently. Android only allows this on a phone **without accounts**, so it suits a
spare / factory-reset phone.

1. On the phone: remove all accounts (**Settings → Accounts and backup → Manage accounts**) or factory-reset it and
   skip signing in.
2. Turn on USB debugging: **Settings → About phone → Software information → tap _Build number_ 7 times**, then
   **Settings → Developer options → USB debugging**.
3. Connect it to the PC with a USB data cable and run (PowerShell):

   ```powershell
   iwr -useb https://raw.githubusercontent.com/DhakadG/lyricdock/main/updater/setup-phone.ps1 | iex
   ```

   It downloads Google's Android platform-tools (adb) into a **temporary** folder, waits for you to tap _Allow_ on
   the phone's USB-debugging prompt, installs the latest app, turns kiosk mode on, starts the app, and **deletes adb
   again**. adb is only used for these few minutes.

4. USB debugging can now be switched off. Then pair (A.3) and/or sign in (C).

To leave kiosk mode later: phone **Settings → Screen → Kiosk mode → Leave** (tap twice).

### F. Custom device (tablet, TV box, Raspberry Pi…)

Anything that runs Android 8+ with Google's Android System WebView:

- Install the APK (sideload via browser, `adb install`, or a file manager).
- For a wall/desk build, use kiosk (E) so it boots straight into LyricDock.
- Raspberry Pi 4/5: flash an Android build such as [KonstaKANG's LineageOS](https://konstakang.com/devices/rpi4/)
  with GApps/WebView, attach a touchscreen, then install as above. Choose **Settings → Presets → Smooth** preset
  if frames drop.
- No touchscreen (TV box): the display works; use a mouse or the Spotify app to control playback, and the LyricDock
  panel in Spotify (desktop mode) to change settings.

### G. Away from home (TURN)

<a id="h-away-from-home-turn"></a>Desktop mode normally needs the phone and PC on the same network. To use it from
elsewhere (phone on mobile data, PC at home), both ends need a TURN relay you control:

1. Get TURN credentials: a free [Metered.ca](https://www.metered.ca/tools/openrelay/) or
   [Cloudflare Calls TURN](https://developers.cloudflare.com/calls/turn/) account, or run
   [coturn](https://github.com/coturn/coturn) on a VPS.
2. Phone: **Settings → Connection → Fine-tuning → STUN / TURN servers** → `turn:your.host:3478|username|password` (several
   separated by commas). Spotify takes the same setting from the phone the next time they connect at home.
3. Music data then flows through that relay (encrypted by WebRTC, DTLS).

### H. Several phones on one PC

In Spotify: LyricDock → **Devices** → **Find devices**, then **Connect** next to each phone and tap **Allow** on it (or type a phone's pairing code under _Other ways to connect_). All of
them follow the same Spotify; each keeps its **own settings** (click _Edit settings_ next to a phone), and presets are
shared. Commands (play, skip, like) from any phone control Spotify.

### I. Signalling: an extra relay

The one-time connection setup goes through LyricDock's own [ntfy](https://ntfy.sh) server (encrypted). You can add a
second relay on the phone under **Settings → Connection → Fine-tuning → Signalling server**:

- **LyricDock Helper on my PC:** Helper → Settings → **Local signalling relay** on; type the address it shows
  (e.g. `192.168.1.20`) into the phone. Allow the Windows firewall prompt for private networks. Pairing then also works
  without the internet.
- **My own ntfy server:** any self-hosted [ntfy](https://docs.ntfy.sh/install/) over **https** (Spotify only allows
  secure addresses).

### J. Developer · adb (development only)

Users never need this. For developing, a USB/wireless-adb path exists alongside WebRTC: `scripts/link.ps1` points
Spotify's `localhost:8975` at the phone via `adb forward` (Chromium blocks `ws://` from Spotify's https page to LAN
addresses, which is why the product uses WebRTC). See [Development](#development).

---

## LyricDock Helper (optional, Windows)

A small tray app (download `LyricDock-Helper-vX.Y.Z.exe` from [Releases](https://github.com/DhakadG/lyricdock/releases/latest)):
shows whether the Spotify extension is installed and enabled, installs or repairs it, walks you through the one-time
kiosk setup (step-by-step wizard), can run a **local signalling relay** (pairing without the internet), notifies you
of new versions, has a Help page, starts with Windows if you like, and has an optional Developer page (adb link, live
phone screen). Nothing needs it day to day.

## Using it

- **Tap anywhere** to show the controls: previous · play/pause · next, volume, and the ⚙ settings button. Tap the
  progress bar to seek, tap a lyric line to jump to it, tap the heart to like/unlike.
- **Settings on the phone:** ⚙. Every row has an **ⓘ** — tap it to read what the setting does.
- **Settings from the PC:** Spotify → LyricDock button. The same settings (hover the **ⓘ** for help), applied to the
  phone instantly, or saved and applied when it next connects.
- **Presets:** built-in **Default** (the shipped config: the `def` values in [`settings.js`](android/app/src/main/assets/settings.js)),
  **Smooth (slow phones)** and **Full Spicy**; save your own from either panel (stored in Spotify on the PC, so a new
  phone picks them up). **Reset all** returns to Default.
- **Gestures:** swipe left/right to skip (on the cover it follows your finger), double-tap to like, long-press the progress bar to scrub, swipe with four fingers to change layout. Settings → Controls → **All gestures** lists them all.
- **Lists:** the controls have buttons for the **queue**, **recently played**, **search**, your **library** (playlists,
  Liked Songs, albums, artists) and **friends' listening activity** (desktop mode). Tap a playlist, album or artist to
  **browse** it (Play / Shuffle at the top, Back to return); tap a song to play it in that list. Every song row has
  **add to queue** and **like** buttons; swipe a row right to queue it, left to like it. In the queue, queued songs
  have **move to top** and **remove** (swipe right / left).
- **Android Auto:** LyricDock on the car's screen, also with the phone locked: the line being sung in the player, the whole
  song as a list (tap a line to jump to it), what's up next, your Spotify playlists, likes and lyrics settings. It follows
  the player on the phone (Settings → Music → Music from other apps) or your Spotify account. Google allows no moving text
  while driving, so the lines change instead of animating. Not from the Play Store, so allow it once: Android Auto
  settings → tap _Version and permission info_ 10 times → ⋮ → _Developer settings_ → _Unknown sources_, then _Customize
  launcher_.
- **Hardware:** the phone's **volume buttons** change Spotify's volume; a **media notification** (and lock-screen
  controls) shows the song with previous / play-pause / next; **brightness** can be fixed or follow a day/night
  schedule.
- **From Spotify:** right-click a playlist / album / artist → **Show on LyricDock** (the phone opens it), or a song →
  **Play with lyrics on LyricDock**. Shortcuts: **Ctrl+Alt+L** the LyricDock panel, **Ctrl+Alt+W** wake the phone,
  **Ctrl+Alt+Y** next layout.
- **Player card layout:** an always-visible player (progress, shuffle, repeat, volume) beside the lyrics.
- **Spotify Canvas background:** Settings → Background → _Spotify Canvas_ plays the song's looping video (desktop
  mode) over the blurred cover; songs without one show the cover, which can slowly drift.
- **Music video background:** Settings → Background → _Music video (YouTube)_ plays the song's video muted behind the
  lyrics, in sync. Optional: your own [YouTube Data API key](https://console.cloud.google.com/apis/library/youtube.googleapis.com)
  for more reliable matches (Google Cloud Console → enable _YouTube Data API v3_ → Credentials → API key).
- **Flip clock:** when the music stops, a flip clock takes over: one dark card per digit with raised puff-print numerals on paper-grain cards (designed in Figma, baked to `android/app/src/main/assets/fc-*.webp` by `scripts/flip-assets.ps1`), six flip animations (classic, bounce, slow fold, cascade, roll, fade), optional seconds (tap the clock), 12/24 h, dim, size, cards on/off, and optional synthesised flip sounds and vibration. Double-tap to go back.
- **Lyrics scrolling:** drag the lyrics to read ahead or back (flick to scroll fast); they glide back to the sung line a few seconds after you let go.
- **Font:** Inter Extra Bold by default, the closest free match to Apple Music's San Francisco (which Apple licenses only for its own devices).
- **Screen:** clock screen when paused, night mode (dim + warm + black), burn-in protection, battery indicator,
  keep-awake modes.
- **Settings preview:** phone ⚙ → **Preview** moves the sheet aside so the player shows every change live; Spotify's
  panel has a live preview card at the top.
- **Settings tools:** search box at the top of the settings (phone and Spotify), **Reset** per section, and
  **export / import** (a JSON file in Spotify's panel; copy/paste text on the phone).
- **Versions:** Spotify's panel → _Update channel and version_: **Beta** gets pre-releases first; pick an older version
  to **roll back** (updates pause until you choose Latest). The phone has a **Beta** channel too (Settings → Updates)
  and shows **What's new** after it updates. Android cannot install an older app version over a newer one.
- **Updates:** automatic. The Spotify extension checks every 30 minutes (Spotify's panel also has **Check for
  updates**; the popup's **Update** switches in a second). The phone checks at start and every 6 hours
  (Settings → Updates → **Check now**); kiosk phones install silently, normal installs ask once.

---

## Settings reference

Everything is in the phone's ⚙ menu (and most of it in Spotify's LyricDock panel). Defaults below are the shipped
config (the `def` values in [`settings.js`](android/app/src/main/assets/settings.js)).

**Built-in presets**

| Preset               | Changes from Default                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Default              | — (the shipped config)                                                                                                      |
| Smooth (slow phones) | glow off, letter mode off, line blur off, background at 0.35× with 4 blur passes at 30 fps, no music motion, 14 lines drawn |
| Full Spicy           | glow 1.3×, lift 1.2×, letter mode, line blur, background 0.75× with 8 passes at 60 fps, music motion, colour 1.8×           |

<!-- settings:start (node scripts/settings-table.cjs) -->

**Music**

| Setting                       | Default         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playback source               | Auto            | Desktop: follow Spotify on the computer through the LyricDock extension (best lyrics, instant). Spotify account: follow whatever device your account plays on, straight from Spotify's Web API (needs the Client ID below). Auto: desktop while it plays, account otherwise. Apps on my PC: Apple Music, YouTube Music in a browser or any other player on the Windows PC running the LyricDock Helper (its relay on). Any app on this phone: YouTube Music, Apple Music, Spotify or anything else playing on this phone, the moment it changes song (needs Notification access below). Options: Auto / Desktop (Spicetify) / Spotify account / Apps on my PC (Helper) / Any app on this phone / Listen (name it by sound). |
| Spotify account               | —               | Signs in on this screen (you type your password into Spotify's own page). Also lets Spotify on your computer find this screen without a code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Spotify Client ID             | (empty)         | developer.spotify.com/dashboard → Create app → Web API, add the redirect URI above → copy the Client ID. Development mode allows 5 users (added by email under User Management); the app owner needs Premium.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Music from other apps         | —               | Android only shows other apps' playing songs to apps with Notification access. LyricDock reads the song, artist, cover and position - never your notifications. Greyed out? Android 13+ blocks it for apps installed outside the Play Store: Settings → Apps → LyricDock → ⋮ → Allow restricted settings, then try again.                                                                                                                                                                                                                                                                                                                                                                                                   |
| Android Auto                  | —               | LyricDock on your car's screen: the line being sung in the player, the whole song in the Lyrics tab (tap a line to jump to it), what's up next, your playlists, and lyrics settings. Google allows no moving text while driving, so the lines change instead of animating. The app isn't from the Play Store, so Android Auto hides it until you allow that once: Android Auto settings → tap Version and permission info 10 times → ⋮ → Developer settings → Unknown sources. Then add it under Customize launcher.                                                                                                                                                                                                        |
| Name the song playing near me | —               | Names the song with Shazam after a few seconds of music and starts the lyrics at the line being sung, then keeps listening: it checks the timing every few seconds, pauses with the music and names each next song, until Stop. Only fingerprints of the sound (about 2 KB each) leave this device, never the recording; the Android app sends them straight to Shazam, the web app through LyricDock's server. Shazam's own apps' service, used without an agreement: it may stop working without notice.                                                                                                                                                                                                                  |
| Microphone for Listen         | The phone's own | The phone's own microphone keeps Bluetooth earbuds playing: using a Bluetooth headset's microphone switches them to call mode, which stops the music in them (from this phone, or from a computer they're also connected to) - so LyricDock never uses it. Wired / USB headset: its microphone, when one is plugged in. Options: The phone's own / Wired / USB headset.                                                                                                                                                                                                                                                                                                                                                     |
| Listen through                | The microphone  | A tab or the screen: the browser asks which to share - tick "Share tab audio" (or system audio). Nothing is recorded, only fingerprinted. Options: The microphone / A tab or the screen (its sound).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**Lyrics sources**

| Setting              | Default | What it does                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lyrics sources       | —       | Drag to reorder: higher sources win. Switch one off to never use it.                                                                                                                                                                                                                                                                                    |
| Spicy Lyrics API key | (empty) | Get one at developers.spicylyrics.org → your application → Client access (no backend) → publishable key (sl_pk_…), with "No origin header" allowed. Never paste a secret key (sl_sk_…). Optional: LyricDock signed in gets word-synced lyrics through LyricDock's own server, on the phone and the web app. A key of your own is used instead when set. |

**Layout**

| Setting               | Default                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Layout                | Default                  | Default: cover + title beside the lyrics. Player card: an always-visible player (progress, shuffle, repeat, volume) beside the lyrics, like an Apple Music mini player. Lyrics only: full-width lyrics. Cinema: huge centred lyrics with a small badge. Now Bar: lyrics with a floating pill at the bottom. Cover + clock: the cover and song on one side, a big flip clock (hours and minutes) on the other. Flip clock: the flip clock full screen all the time (tap for seconds, double-tap to go back to the layout before). Options: Default / Player card / Lyrics only / Cinema / Now Bar / Cover + clock / Flip clock. |
| Cover side            | Cover left, lyrics right | Swap which side the album art and the lyrics sit on (landscape). In portrait the cover is always on top. Options: Cover left, lyrics right / Lyrics left, cover right.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Progress bar position | Under the cover          | Under the cover: a slim bar with the times right below the album art (Default and Cover + clock; the other layouts have no cover and use the bottom edge). It frees the bottom of the screen, thickens under your finger and you can drag it to scrub. Bottom / Top edge: a thin bar along the screen edge (tap it while the controls show to seek, or press and hold to scrub). Off: none. Options: Under the cover / Bottom edge / Top edge / Off.                                                                                                                                                                           |
| Times on the edge bar | Off                      | Shows 1:23 / 3:45 above the ends of the edge bar. The bar under the cover always shows its times.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

**Now playing**

| Setting                            | Default                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accent colour from cover           | On                               | Tints the progress bar, buttons and settings with a colour picked from the album art. Off: plain white.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Album and year                     | On                               | Shows the album name and release year under the artist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Scroll long titles                 | On                               | Song titles and artist lists that do not fit scroll slowly back and forth instead of being cut off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Spinning cover (Now Bar)           | On                               | The round cover in the Now Bar turns like a record while playing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Animated covers                    | On                               | Albums that have an animated cover in Apple Music play it in place of the still cover (looped, silent, sized to this screen). Found through LyricDock cloud and kept on the phone, so a replayed album uses no data. Albums without one keep the still cover.                                                                                                                                                                                                                                                                                                                                                            |
| Animated cover shape               | Auto (tall in portrait)          | Some albums also have a tall (3:4) animated cover. Auto uses it in portrait, where the extra height fills the screen, and the square one in landscape. The cover only turns tall while that video plays; albums without one stay square. Options: Auto (tall in portrait) / Always square / Tall when available.                                                                                                                                                                                                                                                                                                         |
| Like button (heart)                | On                               | Green heart = in your Liked Songs. Tapping it saves or removes the song in Spotify.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Heart only on liked songs          | On                               | Keeps the cover clean: the heart shows only on songs in your Liked Songs. On other songs it appears while the controls are up (tap the screen), and double-tap still likes.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Like button position               | Badge on the cover               | Where the heart sits: a small badge in the corner of the album art, or beside the song title. Options: Badge on the cover / Next to the title.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Audio quality                      | On                               | Shows Spotify's current streaming quality (Low … Very high, Lossless) as a small tag.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Lossless indicator                 | Waveform beside the song length  | Only Lossless streams show anything. Waveform: four little accent bars right of the song length under the cover (they breathe while the song plays); in layouts without that bar they sit in the battery / time corner. Status corner: the same bars in a small glass circle next to the battery and time. Glow: the cover's shadow turns into a soft halo of its own colour. Light: a tiny glowing dot in the cover's top-right corner, like an amplifier's power light. Options: Waveform beside the song length / Waveform in the status corner / Accent glow around the cover / Light in the cover corner / Nothing. |
| Up next chip                       | On                               | Near the end of a song, a small chip shows what plays next.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Show it for the last               | 15 s                             | How long before the end of the song the chip appears.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Lyrics source tag                  | Off                              | A quiet "Lyrics · Apple Music" line naming where the lyrics came from (Spicy Lyrics, Apple Music, Spotify, LRCLIB). The credits under the lyrics always name it as well.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Lyrics source tag position         | In the corner, with the controls | The lyrics source sits in the bottom-right corner (top-right in Cinema and Now Bar) - never in the song details or on the cover. With the controls: it appears when you tap the screen. Always: it stays there, dimmed. Options: In the corner, with the controls / In the corner, always (dimmed).                                                                                                                                                                                                                                                                                                                      |
| Animated cover quality             | Fit the screen                   | Fit the screen: the smallest file that still looks sharp here (about 2-5 MB per album on a phone). Data saver: a size smaller. Sharp / Best: bigger files for big or 4K screens. Options: Data saver / Fit the screen / Sharp / Best available.                                                                                                                                                                                                                                                                                                                                                                          |
| Load the next animated cover early | On                               | While a song plays, the next song's animated cover is looked up (and downloaded, if it would be saved anyway), so it starts the moment the song changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Mark animated covers               | On                               | A tiny mark in the corner of the cover while it is animated. Still covers never show it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

**Lyrics**

| Setting                   | Default                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Font                      | Inter (Apple-style, default) | Typeface for lyrics and titles. Inter is the closest free match to Apple's San Francisco (Apple Music's lyrics font, which Apple only licenses for its own devices). Anything but System downloads once from Google Fonts and is then cached; scripts a font lacks (Devanagari, Gurmukhi…) fall back to the system font.                                                                                                                                                                                               |
| Text size                 | 100 %                        | Lyrics size. Layouts scale from this (Cinema is bigger).                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Text weight               | Extra bold                   | Thickness of the lyrics font. Options: Medium / Semibold / Bold / Extra bold / Black.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Text alignment            | Left                         | Duet lines sung by the second singer still go to the other side. Options: Left / Centre.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Line spacing              | 1.5                          | Space between lyric lines.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Sung line colour          | White                        | Colour the word fill sweeps in. Accent uses the colour picked from the album art. Options: White / Accent from cover.                                                                                                                                                                                                                                                                                                                                                                                                  |
| Other lines brightness    | 50 %                         | How visible the lines that aren't being sung are. Spicy Lyrics uses 0.5.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Colour per singer (duets) | On                           | In duets, the second singer's lines (sung on the other side) are tinted with the accent colour so the voices are easy to tell apart.                                                                                                                                                                                                                                                                                                                                                                                   |
| Romanization              | Smart (keep Hindi)           | Smart: Hindi stays in Devanagari, Punjabi (Gurmukhi/Shahmukhi), Urdu and other scripts become Latin letters. Always: everything in Latin letters. Original: no romanization. Hindi script / Punjabi script: lyrics in any Indian script (Punjabi, Hindi, Bengali, Gujarati, Tamil, Telugu...) written in Devanagari or Gurmukhi, letter for letter - lyrics written in Latin letters stay as they are. Options: Smart (keep Hindi) / Always / Original script / Hindi script (Devanagari) / Punjabi script (Gurmukhi). |
| Sync offset               | 0ms                          | For lyrics that run early or late everywhere. A speaker or headphones that play behind (Bluetooth: often +150 to +300 ms) get their own delay below, kept for that output only.                                                                                                                                                                                                                                                                                                                                        |
| Delay per output          | —                            | A delay of its own for each speaker or headphones. LyricDock remembers it and uses it whenever the music plays there. Set it by tapping along.                                                                                                                                                                                                                                                                                                                                                                         |
| Countdown before singing  | On                           | In the intro, the last 3 seconds before the first line count down 3 · 2 · 1 above the dots.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Interlude dots            | On                           | Three breathing dots fill instrumental gaps and pop just before singing resumes.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Dots after a gap of       | 4 s                          | Minimum silence between lines before the dots appear.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Show credits              | On                           | Songwriters are optional; the lyrics provider (and community sync credits) are always shown, as the providers require.                                                                                                                                                                                                                                                                                                                                                                                                 |
| Hide explicit words       | Off                          | Masks common swear words in the lyrics (f***): English, and the strongest ones in Hindi, Spanish, Portuguese, French, German and Italian. Only changes what is shown.                                                                                                                                                                                                                                                                                                                                                  |

**Animations**

| Setting                        | Default        | What it does                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lyrics scroll                  | Smooth         | How the lyrics glide to the next line. Springy overshoots a little. Cascade (Better Lyrics' scroll): each line follows on its own, the ones further ahead a little later, like a ripple. Fluid cascade: the same ripple on real springs - every line keeps its own momentum, so a fast passage flows instead of queueing, and settles without a bounce. Options: Smooth / Springy / Snappy / Cascade / Fluid cascade. |
| Return to the sung line after  | 3 s            | Drag the lyrics up or down to read ahead or look back (flick to scroll fast). This long after you let go, they glide back to the line being sung.                                                                                                                                                                                                                                                                     |
| Scroll plain lyrics            | On             | Some songs only have plain text, with no word or line times. The page then moves down at an even pace, so the part being sung is roughly on screen. Scroll by hand and it waits a few seconds before it goes on.                                                                                                                                                                                                      |
| Glow on sung words             | On             | Words glow softly as they are sung (Spicy Lyrics). The most expensive effect: turn it off on slow phones for smoother motion.                                                                                                                                                                                                                                                                                         |
| Glow strength                  | 100 %          | Size and brightness of the glow.                                                                                                                                                                                                                                                                                                                                                                                      |
| Lift sung words                | On             | Each word rises and grows slightly as it is sung, then settles.                                                                                                                                                                                                                                                                                                                                                       |
| Lift amount                    | 100 %          | How far words rise and grow.                                                                                                                                                                                                                                                                                                                                                                                          |
| Letter-by-letter on long notes | On             | When a word is held for a long time ("foreverrr"), each letter lights up in turn with extra lift and glow - Spicy Lyrics' emphasis.                                                                                                                                                                                                                                                                                   |
| Long note length               | 1000 ms        | How long a word must be held to get the letter-by-letter treatment.                                                                                                                                                                                                                                                                                                                                                   |
| Blur distant lines             | Off            | Lines two or more away from the current one are softly blurred, drawing the eye to the sung line. Off (default) keeps every line crisp and translucent, like Spotify's own lyrics.                                                                                                                                                                                                                                    |
| Blur strength                  | 1.2px          | Blur of lines two away; three and more get twice this.                                                                                                                                                                                                                                                                                                                                                                |
| Song change                    | Slide          | How the screen changes to the next song. Next moves left, previous moves right. Options: Slide / Fade / Zoom / Flip / Blur / Card stack / None.                                                                                                                                                                                                                                                                       |
| Play and pause                 | Pulse + shrink | Feedback when playback pauses or resumes. Shrink makes the cover smaller while paused. Options: Pulse + shrink / Pulse / Shrink art / Ripple / None.                                                                                                                                                                                                                                                                  |
| Animation speed                | 1×             | Speeds up or slows down every UI animation.                                                                                                                                                                                                                                                                                                                                                                           |
| Active line position           | 35 %           | 0.2 = near the top (more upcoming lines visible), 0.6 = below the middle (more past lines).                                                                                                                                                                                                                                                                                                                           |
| Scroll ahead                   | 250 ms         | The list starts moving to the next line this long before it is sung, so your eyes are already there.                                                                                                                                                                                                                                                                                                                  |

**Background**

| Setting                         | Default | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background                      | Dynamic | Dynamic: the cover slowly warped and blurred (Spicy Lyrics' look, uses the GPU). Artist image: the same effect with the artist's photo. Spotify Canvas: the short looping video some songs have in Spotify (desktop mode) - great in portrait; songs without one show the blurred cover. Animated cover: the album's animated cover from Apple Music where it has one (tall in portrait, square in landscape). Animated cover, blurred: the same video blurred like Blurred art (reuses the cover's file, no extra data). Music video: the song's video from YouTube, muted, synced to the song and shown whole (blurred bands fill the rest of the screen). Blurred art: a blurred cover. Colour gradient: slow gradient from the cover's colours. Black: nothing (OLED, lowest power). |
| Dim the background              | 20 %    | Darkens the background so white lyrics stay readable on bright covers or artist photos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Background speed                | 35 %    | How fast the dynamic background drifts. 0 freezes it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Move with the music             | On      | Speeds the background up while vocals are busy (read from the lyric timing) and slows it in instrumental parts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Background warp                 | 100 %   | How much the image is swirled. 0 = just a blurred, slowly moving cover.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Background vibrance             | 120 %   | How colourful the background is, for every kind (dynamic cover, artist photo, blurred art, Canvas, animated cover, video). Lower = calmer, closer to grey; 1 = the picture's own colours; higher = more vivid. Dim (above) sets how dark it is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Cover crossfade                 | 1000 ms | How long the background takes to blend into the next song's cover.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Drift the still cover           | On      | The blurred cover slowly pans and zooms instead of standing still (Ken Burns effect). Cheap: one layer moved by the GPU.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Darken behind the lyrics        | Off     | A soft dark wash behind the lyrics keeps them readable over bright covers and artist photos (it fades out at the edges with the lyrics).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| YouTube Data API key (optional) | (empty) | Music video background: the song's video plays muted behind the lyrics, synced to the song. To use your own search quota: console.cloud.google.com → create a project → enable "YouTube Data API v3" → Credentials → Create credentials → API key (restrict it to YouTube Data API v3). Without a key, LyricDock asks a public Piped instance, which can be slow or down.                                                                                                                                                                                                                                                                                                                                                                                                                |

**Controls**

| Setting                            | Default | What it does                                                                                                                                                                                                                                                               |
| ---------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hide controls after                | 4s      | Tap anywhere to show play/pause, next, previous, volume and the settings button. They fade out after this many seconds.                                                                                                                                                    |
| Quick bar                          | On      | Tap the screen: next to the gear you get swap cover side, romanization, next layout and a Quick settings sheet holding the few settings that matter in the layout you are in (for the clock layouts: card colour, seconds, 12 / 24 h, arrangement, flip animation, sound). |
| Shuffle and repeat buttons         | On      | Adds shuffle and repeat (off / all / one) next to previous and next.                                                                                                                                                                                                       |
| Queue, history and friends buttons | On      | Buttons that open the queue, recently played, your library and your friends' listening activity.                                                                                                                                                                           |
| Volume slider                      | On      | Show a volume slider in the controls. It changes Spotify's volume (not the phone's).                                                                                                                                                                                       |
| Volume buttons control Spotify     | On      | The phone's volume buttons change Spotify's volume (5% per press) instead of the phone's.                                                                                                                                                                                  |
| Swipe the cover to skip            | On      | Drag the cover (or the song card in layouts without a big cover) left for the next song, right for the previous one. Drag further to go up to 3 songs; a tab at the screen edge shows where you will land. Swiping anywhere else does nothing.                             |
| Double-tap to like                 | On      | Double-tap anywhere (not on a button) to add the song to Liked Songs or remove it.                                                                                                                                                                                         |
| Tap a line to jump to it           | On      | Tap any synced line to seek Spotify to it.                                                                                                                                                                                                                                 |
| Seek slightly before a tapped line | On      | Spotify fades the audio in for about 300 ms after a seek, so landing exactly on a line swallows its first syllable. This seeks 300 ms early.                                                                                                                               |
| All gestures                       | —       | The ones switched off above are left out.                                                                                                                                                                                                                                  |

**Screen**

| Setting                    | Default                | What it does                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orientation                | Auto-rotate (all 4)    | Auto follows how the phone is standing, including upside down. Landscape / Portrait still flip with the sensor; Fixed never moves. The quick bar's rotate button turns the screen a quarter turn per tap and fixes it there. Options: Auto-rotate (all 4) / Landscape / Portrait / Fixed: landscape / Fixed: portrait / Fixed: landscape, flipped / Fixed: portrait, upside down. |
| Keep the screen on         | Always                 | Always: never sleeps (the kiosk default). Only while playing: the screen turns off after music has been paused for the time below. Follow Android: the normal screen timeout. Options: Always / Only while playing / Follow Android.                                                                                                                                              |
| Turn off after pausing for | 10 min                 | How long the screen stays on after music stops.                                                                                                                                                                                                                                                                                                                                   |
| Burn-in protection         | On                     | AMOLED screens can keep a ghost of things that never move. This shifts the layout by a few pixels every few minutes: invisible, but it spreads the wear.                                                                                                                                                                                                                          |
| Full screen                | —                      | Hides the browser bars until you press Esc, F or the button again (or swipe on a phone). Also the quick bar's button. iPhone: Add to Home Screen instead.                                                                                                                                                                                                                         |
| Kiosk mode                 | —                      | Kiosk mode was turned on by setup-phone.ps1. Leaving it gives the phone back its normal home screen, status bar and lock screen.                                                                                                                                                                                                                                                  |
| Brightness                 | Follow Android         | Fixed: always the level below. Day / night: the day level, and the night level between the night hours (Night starts / ends at). Only LyricDock's window changes, not the system setting. Options: Follow Android / Fixed / Day / night schedule.                                                                                                                                 |
| Day brightness             | 80 %                   | Screen brightness while LyricDock is open (Fixed), or during the day (schedule).                                                                                                                                                                                                                                                                                                  |
| Night brightness           | 15 %                   | Screen brightness between the night hours.                                                                                                                                                                                                                                                                                                                                        |
| Night mode                 | Off                    | Between the hours below: dims everything, switches to a black background and warms the colours.                                                                                                                                                                                                                                                                                   |
| Night starts at            | 22:00                  | When the night starts: for night mode, the day and night brightness, and automatic clock colours.                                                                                                                                                                                                                                                                                 |
| Night ends at              | 7:00                   | When the night ends. The same hour as the start means never.                                                                                                                                                                                                                                                                                                                      |
| Night dimming              | 50 %                   | How much darker everything gets at night.                                                                                                                                                                                                                                                                                                                                         |
| Night warmth               | 40 %                   | Amber tint at night (less blue light).                                                                                                                                                                                                                                                                                                                                            |
| Time in the corner         | Off                    | The time next to the battery (12 or 24 hour, see Clock -> Time format). Handy in Lyrics only and Cinema, which show no clock. Options: Off / Small text / Glass pill / Big and light.                                                                                                                                                                                             |
| Battery indicator          | Off                    | Shows the phone's battery level and whether it is charging, in a corner (handy for a kiosk dock).                                                                                                                                                                                                                                                                                 |
| Battery style              | Icon with the % inside | How the battery is drawn. It turns green while charging and red below 20 %. Options: Icon with the % inside / Icon with the % beside it / Ring with the % inside / Thin bar / % only.                                                                                                                                                                                             |
| Battery and time corner    | Top right              | Where the battery and the time sit. Top right steps aside while the controls are showing. Options: Top right / Top left / Bottom right / Bottom left.                                                                                                                                                                                                                             |
| Notch and edge spacing     | Auto                   | The camera notch is always kept clear, whichever way the phone is turned. Auto also reads the rounded corners and pulls the edge progress bar in where they would cut it. Manual lets you add side padding and set the corner inset yourself. Options: Auto / Manual.                                                                                                             |
| Notch side padding         | 36px                   | Space on the side with the camera notch (top in portrait, left or right in landscape). Lower it if your notch is small and you want the room; a line shows where content stops while you change it.                                                                                                                                                                               |
| Side padding               | 0px                    | Space on the left and right edges that have no notch. 0 uses the whole screen.                                                                                                                                                                                                                                                                                                    |
| Progress bar corner inset  | 20px                   | How rounded the screen corners are: the progress bar is lifted and shortened to stay inside them.                                                                                                                                                                                                                                                                                 |

**Clock**

| Setting                       | Default                            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Clock screen                  | When paused                        | A full-screen clock after a while without music. It goes away by itself when music plays; double-tap it to go back sooner. Options: Off / When paused / When nothing is playing.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Show the clock after          | 3 min                              | Minutes without music before the clock appears.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Paused song under the clock   | On                                 | Shows "Paused · song" in small text below the clock.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Clock style                   | Flip cards                         | Flip cards: big raised numerals on cards that flip like a mechanical clock. Tap to show or hide seconds, double-tap to go back. Simple: a thin time with the date. Options: Flip cards / Simple (time and date).                                                                                                                                                                                                                                                                                                                                                                                 |
| Clock colours                 | Dark cards, light numerals         | Dark: off-white puff-print numerals on black paper cards. Light: black numerals on off-white paper cards. Automatic: dark during the night hours (Settings → Screen → Night), light the rest of the day. Press and hold the clock to swap colours any time; the cards flip over to the new colour. Options: Dark cards, light numerals / Light cards, dark numerals / Automatic (light by day, dark at night).                                                                                                                                                                                   |
| Time format                   | 12-hour (AM / PM)                  | 12-hour shows AM or PM in the corner of the hours card. Also the time of day in the status corner. Options: 12-hour (AM / PM) / 24-hour.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Show seconds on the clock     | Off                                | A third card for seconds. Tapping the clock toggles it too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Clock arrangement             | Follow the screen                  | Follow the screen: cards side by side in landscape, stacked in portrait. Options: Follow the screen / Side by side / Stacked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Dim the clock                 | 0 %                                | Darkens the clock (for a bedroom at night).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Flip sound                    | Off                                | Made on the phone (no audio files) and timed to each flap: every card clacks as it lands, so several changing at once rattle like a departure board. Airport board: a sharp plastic clack with the next flap rattling. Mechanical: the rush of the falling flap, then the clack. Silent during night mode. Options: Off / Airport board (clack) / Mechanical (air + clack) / Click / Whoosh (air) / Soft tap.                                                                                                                                                                                    |
| Flip sound volume             | 40 %                               | Loudness of the flip sound (relative to the phone's media volume).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Flip sound with seconds on    | Only when the minute changes       | A tick every second gets tiring: by default only the minute flip makes a sound. Options: Only when the minute changes / Every flip.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Vibrate on flip               | Off                                | A tick of the vibration motor as the flap lands (on entering and leaving, as each card settles). Options: Off / Light / Firm.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Coming in and going out       | Airport board (roll from 0 / to 0) | Airport board: coming in, every card starts on 0 and rolls forward flap by flap to the time; going out, every card rolls on to 0, like a departure board changing. Flip from blank: the cards flip from and to blank. None: no animation. Options: Airport board (roll from 0 / to 0) / Flip from blank / None.                                                                                                                                                                                                                                                                                  |
| Flip animation                | Classic (smooth)                   | Classic: the top half falls, the new bottom half lands, smooth. Gravity: the flap falls like a real one - fastest at the bottom - and bounces off the stack a little. Snappy: quick and crisp. Bouncy: the flap overshoots and settles. Slow fold: slower, with a light sheen. Cascade: every digit flips a beat after the one before. Roll: the digit rolls down a drum. Fade: a quiet crossfade. The airport-board entry uses the same flap (Classic for Roll and Fade). Options: Classic (smooth) / Gravity (natural fall) / Snappy / Bouncy / Slow fold / Cascade (per digit) / Roll / Fade. |
| Show the clock cards          | On                                 | Off: only the numerals (on black, or on paper with light cards); the flip still moves them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Clock size                    | 96 %                               | How much of the screen the cards fill (1 = edge to edge). Also sizes the clock in the Cover + clock layout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Gap between digits            | 3 %                                | Space between the two cards of the hours, the minutes and the seconds (as a share of a card's width).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Gap between hours and minutes | 14 %                               | Space between the hours, minutes and seconds groups (as a share of a card's width).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

**Notifications**

| Setting                                 | Default         | What it does                                                                                                                                                            |
| --------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Media notification                      | On              | Shows the song with previous / play-pause / next and a seek bar in the notification shade and on the lock screen (normal, non-kiosk use).                               |
| Lyrics on the lock screen               | On              | The lock screen and notification player show the line being sung, line by line. Between lines they show the song and artist.                                            |
| Where the lyric line shows              | As the big text | As the big text: the line on top, the song and artist under it. Under the song name: the line takes the artist's place. Options: As the big text / Under the song name. |
| Show over the lock screen while playing | Off             | While music plays, LyricDock itself shows over the lock screen with full word-synced lyrics - no unlocking. The lock screen comes back when playback stops.             |
| Widget colours from the cover           | On              | Home-screen widgets tint the sung line with the colour picked from the album art. Off: white. Add widgets from your home screen: long-press -> Widgets -> LyricDock.    |
| Status notices                          | On              | Small toasts at the bottom for things worth knowing: network lost/back, Spicy API limits, switching between computer and account, pairing, updates.                     |

**Performance**

| Setting                | Default       | What it does                                                                                                                                                                                                                                                              |
| ---------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Glass blur             | On            | The controls, the settings button and the settings sheet blur what is behind them. Behind the moving dynamic background that blur is redone every frame, which slower phones feel (the controls opening stutters). Off: the same panels as tinted glass without the blur. |
| Background frame rate  | Match display | Cap for the dynamic background. Match display runs at the screen's own refresh rate (60, 90, 120, 144 Hz…); a phone never goes above its screen. The background moves slowly, so 30 fps is hard to tell apart and saves power.                                            |
| Background resolution  | 50 %          | Size the dynamic background is drawn at. Under this much blur 0.5 looks the same as 1 and is what lets a budget phone hold 60 fps.                                                                                                                                        |
| Background blur passes | 6             | Softness of the dynamic background. More passes = smoother, more GPU work.                                                                                                                                                                                                |
| Lines kept drawn       | 20            | Lines further than this from the current one are not drawn at all (long songs stay light). Raise it if you use a tiny text size.                                                                                                                                          |

**Miniplayer**

| Setting                 | Default | What it does                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Miniplayer              | —       | A small always-on-top window with the cover, the line being sung and the controls. Also: press M.                                                                                                                                                                                                                                                                           |
| Miniplayer layout       | Auto    | Big cover: the cover on the left with play / pause, previous and next on it (hover), the timeline under it and the song above the lyrics. Song bar: a small cover, title and like button along the top. Auto picks the big cover when the window is wide enough. Applies the next time the miniplayer opens. Options: Auto / Big cover beside the lyrics / Song bar on top. |
| Miniplayer progress bar | On      | The timeline under the cover (big cover layout) or in the bottom bar.                                                                                                                                                                                                                                                                                                       |
| Miniplayer cover change | Shuffle | How the cover changes with the song. Shuffle: the old cover is dealt away like a card while the new one comes up from behind. Options: Shuffle / Fade / None.                                                                                                                                                                                                               |
| Miniplayer title change | Spring  | How the song title and artist change. Spring: the words pop up one after another. Options: Spring / Fade / None.                                                                                                                                                                                                                                                            |

**Account**

| Setting                          | Default                            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LyricDock account                | —                                  | LyricDock needs a sign-in with Google on every screen. Signing out here shows the sign-in screen again on this screen only.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Sync with your LyricDock account | Settings, keys and Spotify sign-in | Settings, keys and Spotify sign-in: your look, lyrics and clock settings, the Spicy Lyrics and YouTube keys, the Spotify Client ID and your Spotify sign-in follow you to every phone and browser you sign in on. Screen, performance, storage and connection settings always stay on this device. Only keys and Spotify sign-in: each screen keeps its own look. Stored encrypted in LyricDock's cloud, readable only with your sign-in. Options: Settings, keys and Spotify sign-in / Only keys and Spotify sign-in / Off (this screen only). |

**Connection**

| Setting                              | Default             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                               | —                   |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Setup guide                          | —                   | The first-run screen: sign in with Spotify or connect Spotify on your computer.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Local network access                 | —                   | Browsers keep websites away from your home network unless you allow it. LyricDock needs it to connect to Spotify on your computer. If you blocked it, allow "Local network" in the site settings (the icon left of the address).                                                                                                                                                                                                                                                                                                        |
| Pairing code                         | —                   | The code is the key to this screen's connection. Make a new one if someone else may have seen it (it was shown on screen, or this phone ran a LyricDock older than v1.8.9 on a shared Wi-Fi).                                                                                                                                                                                                                                                                                                                                           |
| Connection path                      | Auto (fastest)      | How the phone reaches Spotify on your computer. Auto uses whatever works best. Prefer USB cable only offers the USB-tethering network. It works when the computer's internet goes through the phone (USB tethering on, and the computer has no other network or prefers the tethered one): Spotify only offers its main network interface. Takes effect on the next connection. Options: Auto (fastest) / Prefer USB cable / Wi-Fi only.                                                                                                |
| Signalling server                    | LyricDock (default) | Where the phone and Spotify swap their one-time connection details (encrypted with the pairing code; the server never sees your music or lyrics). LyricDock's own server is always used. My own ntfy server: any self-hosted ntfy (https address), used as well. LyricDock Helper: the helper app runs a tiny relay on your PC, so pairing also works without the internet - type your PC's IP address below. Spotify takes this setting from the phone. Options: LyricDock (default) / My own ntfy server / LyricDock Helper on my PC. |
| Server address                       | (empty)             | My own ntfy server: its https:// address (Spotify only allows https). LyricDock Helper: the IPv4 address of the PC running the helper (shown on its Dashboard).                                                                                                                                                                                                                                                                                                                                                                         |
| STUN / TURN servers (away from home) | (empty)             | Only for using LyricDock on a different network from your computer (e.g. phone on mobile data). Add a TURN relay you control as url\|username\|password; several separated by commas. Options: a Metered.ca or Cloudflare TURN account, or coturn on a VPS. Leave empty at home.                                                                                                                                                                                                                                                        |

**Updates**

| Setting              | Default | What it does                                                                                                                                                                                                                                                |
| -------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LyricDock app        | —       | Check for a new version now and install it if there is one.                                                                                                                                                                                                 |
| Update automatically | On      | Checks GitHub Releases shortly after start and every 6 hours. In kiosk mode updates install silently; otherwise Android asks once. An important fix can still install while this is off.                                                                    |
| Update channel       | Stable  | Beta installs pre-releases as soon as they are published (they may have rough edges). Android cannot install an older version over a newer one, so going back from beta to stable waits for the next stable release. Options: Stable / Beta (pre-releases). |
| Changelog            | —       | Release notes for this and earlier versions, from GitHub.                                                                                                                                                                                                   |
| Reopen by itself     | —       | Android does not let an app open itself from the background, so after an update (or a crash) the dock could stay closed. Allowing LyricDock to "display over other apps" lets it come straight back. Opens Android's switch for it.                         |
| Install as an app    | —       | Puts LyricDock on your Home Screen (iPhone, iPad), in the Dock (Mac) or in its own window (Chrome, Edge) with its own icon, opening full screen without browser bars. Shows the steps for the browser you are in.                                           |

**Storage**

| Setting                | Default              | What it does                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep animated covers   | From the second play | From the second play: an album you only hear once just streams; one you come back to is saved, and after that plays without using data. From the first play: saves everything (the video appears once fully downloaded). Never: always streams. Options: From the second play / From the first play / Never (always stream). |
| Space for saved covers | 300 MB               | When full, the covers played longest ago are removed first.                                                                                                                                                                                                                                                                  |
| Animated covers        | —                    | Animated covers saved on this device. Cleared covers stream again next time.                                                                                                                                                                                                                                                 |
| Lyrics                 | —                    | Lyrics of the last 500 songs, so a replay (or no internet) shows them instantly.                                                                                                                                                                                                                                             |
| Images & web cache     | —                    | Still covers, artist pictures and other downloads the app keeps (the WebView cache). They download again when needed.                                                                                                                                                                                                        |
| Everything             | —                    | Clears all of the above. Your settings stay.                                                                                                                                                                                                                                                                                 |

**Presets**

| Setting         | Default | What it does                                                                                                                                                                            |
| --------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Presets         | —       | Built-in: Default (the shipped config), Smooth (for slow phones) and Full Spicy (every effect up). Your own presets are stored in Spotify on the computer.                              |
| Export / import | —       | Export copies all settings (without API keys) as text you can paste into another phone. Import applies settings pasted here. Spotify's LyricDock panel can export and import files too. |

**Developer**

| Setting          | Default | What it does                                                                                                                                                                                        |
| ---------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Show block names | Off     | Draws a dashed outline and a name on each block: Cover, Now playing, Timeline, Lyrics pane, Control pill, Tags, Status cluster... The names are the ones in the design file and docs/layout-map.md. |
| Connection log   | —       | The last connection events on this phone (connected, lost, reconnected), newest first.                                                                                                              |

<!-- settings:end -->

## Troubleshooting

| Problem                                                               | Fix                                                                                                                                                                                                     |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone says **Waiting for Spotify…** / red dot on the LyricDock button | Same network? Guest Wi-Fi and "AP isolation" block devices from reaching each other — use your main Wi-Fi, USB tethering (B) or standalone (C). Re-enter the pairing code if the phone was reinstalled. |
| **No LyricDock button in Spotify** after a Spotify update             | Spotify updates wipe Spicetify. Re-run the installer line (A.1); it runs `spicetify backup apply` when needed.                                                                                          |
| **"Could not set device owner"** / kiosk refused                      | The phone still has an account signed in (Google, Samsung, …). Remove all accounts or factory-reset, then run `setup-phone.ps1` again.                                                                  |
| **Standalone: sign-in fails / 403**                                   | Redirect URI must be exactly `http://127.0.0.1:8976/callback`; Web API ticked; the account must be the app owner or listed under User Management (Development mode).                                    |
| Standalone: controls don't work                                       | Playback control through the Web API needs **Premium**.                                                                                                                                                 |
| Lyrics missing or only line-synced                                    | Desktop: install Spicy Lyrics in Spotify. Any screen: check Settings → Lyrics sources and that you are signed in to LyricDock. Some songs simply have no synced lyrics.                                 |
| Notice **"Spicy Lyrics API is rate-limiting"**                        | Temporary; LyricDock uses other sources meanwhile.                                                                                                                                                      |
| Lyrics early/late (e.g. Bluetooth speaker)                            | Settings → Lyrics → **Sync offset** (try +150 to +300 ms).                                                                                                                                              |
| Queue / friends / recently played show an error                       | Update Spotify's LyricDock (Check for updates). Friends activity needs desktop mode; the Web API has no friends feed.                                                                                   |
| Several phones: one keeps disconnecting                               | Each phone needs its own pairing; check Spotify → LyricDock → Devices and the Connection log.                                                                                                           |
| Choppy animation                                                      | **Smooth** preset, or turn off glow; Performance → background resolution 35 %.                                                                                                                          |
| Phone didn't update                                                   | Settings → Updates → **Check now**. Versions 1.1.0–1.1.3 in kiosk mode could not self-update: reinstall once with `setup-phone.ps1` or the APK.                                                         |

---

## Privacy and security

- **Desktop ↔ phone** traffic goes directly over your local network (WebRTC). Setting up that connection needs one
  small offer/answer exchange; it goes through LyricDock's own ntfy server (plus your own ntfy server or the Helper's
  local relay if you add one), **encrypted with AES-GCM** using a key derived from your pairing code — the relay only
  sees ciphertext. Automatic pairing uses an ECDH key exchange with a commitment (so nobody in the middle can force the
  digits to match) plus your confirmation of the same 6 digits on both screens. Settings → Connection → Pairing code
  makes a new code if yours may have been seen.
- **Extension updates are signed.** The loader in Spotify only runs a LyricDock build whose signature matches the
  release key built into it.
- **Standalone mode** talks to Spotify's Web API with your own Client ID (PKCE, no secret).
- **Keys and sign-ins** (Client ID, Spicy Lyrics key, Spotify sign-in) are kept on the phone and, encrypted, in your
  LyricDock account, so your other screens start set up. Settings → Account → **Sync with your LyricDock account** limits
  this or turns it off. Presets never include keys.
- **Lyrics** come from Spicy Lyrics, Spotify, LRCLIB, NetEase, QQ Music and Kugou. Spicy Lyrics and the last three are asked
  through LyricDock's server (signed-in screens only), which passes on the song, not who asked. They are cached locally and
  never redistributed, and the provider is always credited.
- The installer only writes to Spicetify's folder and one per-user registry key (`lyricdock-updater://`).

---

## Uninstalling

- **Spotify:** `spicetify config extensions lyricdock.js-` then `spicetify apply`. Optionally delete the registry key
  `HKCU\Software\Classes\lyricdock-updater`.
- **Phone (kiosk):** Settings → Screen → Kiosk mode → **Leave**, then uninstall LyricDock like any app.
- **Phone (normal):** uninstall like any app.
- **Spotify developer app:** delete it in the [dashboard](https://developer.spotify.com/dashboard) if you no longer use standalone mode.

---

## Development

Needs JDK 17+, the Android SDK (platform 34 + build-tools; `$env:ANDROID_HOME` or `.tools/sdk`) and adb — adb is used
here for development only.

| Task                                                                                                 | Command                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Build + install on the USB phone (Gradle-free)                                                       | `./scripts/deploy.ps1` (`scripts/build-apk.ps1` builds only)                                                                               |
| Run this checkout's extension in Spotify (no auto-update)                                            | `./scripts/install-extension.ps1 -Dev`                                                                                                     |
| Extra wired path for development (adb forward, USB/wireless adb)                                     | `./scripts/link.ps1` / `./scripts/autostart.ps1`                                                                                           |
| Windows helper app (Tauri 2, same UI as Ethernet Guardian)                                           | `cd helper/src-tauri; cargo build --release`                                                                                               |
| Drive the phone's WebView (after `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`) | `node scripts/cdp.mjs eval "<js>"` / `shot out.png`                                                                                        |
| Browser preview with a fake bridge (760×360)                                                         | `./scripts/preview.ps1`                                                                                                                    |
| Romanizer tests                                                                                      | `node tests/roman.test.js`                                                                                                                 |
| Release (bump version, build APK, tag, push, GitHub release)                                         | `./scripts/release.ps1 -Version X.Y.Z` (add `-Beta` for a pre-release)                                                                     |
| Sign with your own release key instead of the debug key                                              | set `LYRICDOCK_KEYSTORE`, `LYRICDOCK_KS_PASS`, `LYRICDOCK_KEY_ALIAS` before building (switching keys needs a reinstall on existing phones) |
| CI                                                                                                   | `.github/workflows/build.yml` checks the JavaScript and builds the APK on every push                                                       |

Layout: `extension/` (Spicetify loader + bridge), `android/` (app: Java shell + `assets/` web UI — `style.css`,
`settings.js` holds the settings schema and defaults), `updater/` (installer, phone setup),
`helper/` (Windows helper app) and `scripts/` (tooling). `docs/ROADMAP.md` lists 200 rated features and their status. See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## License

AGPL-3.0 — it includes code ported from Spicy Lyrics (AGPL-3.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
Lyrics belong to their rights holders; LyricDock always shows the provider and credits and does not redistribute them.
