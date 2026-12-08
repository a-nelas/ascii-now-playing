# ascii://now-playing

A static page that shows what you're playing on Spotify, drawn entirely in ASCII,
including the album art.

Live: https://a-nelas.github.io/ascii-now-playing/

## How it works

- Pure HTML/CSS/JS ES modules, no build step, hosted on GitHub Pages.
- Login uses Spotify's **Authorization Code + PKCE** flow in the browser, so there is
  no client secret and no backend. Tokens are kept in `localStorage`.
- Polls `GET /v1/me/player` every 3 seconds (Spotify rate-limits over a rolling 30 s window)
  and interpolates the progress bar in between.
- Album art is drawn onto an offscreen canvas and turned into characters by brightness,
  colored with the original pixel colors (press `c` to switch to monochrome).
- Synced lyrics come from [LRCLIB](https://lrclib.net), a free community lyrics database,
  matched on title, artist, album and duration.
- Shows album details (track number, release year, explicit), and the title, artists and
  album link to their Spotify pages.
- The small green bar next to NOW PLAYING is decorative: it only says playback is running.
  Spotify no longer gives new apps any audio analysis data.

## Setup

1. Go to https://developer.spotify.com/dashboard, click **Create app** and select **Web API**.
2. Add these **Redirect URIs** (they must match exactly, trailing slash included):
   - `https://a-nelas.github.io/ascii-now-playing/`
   - `http://127.0.0.1:8000/` (for local testing; Spotify does not accept `localhost`)
3. Copy the app's **Client ID** into `config.js` (it's public, not a secret) and push.

While the app is in Spotify's development mode, only accounts added under the app's
**User Management** (you, as the owner) can log in.

## Run locally

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Then open http://127.0.0.1:8000/.

Demo modes (no login needed): `?demo` (placeholder lyrics), `?demo=lrclib` (a real song,
fetching real lyrics), `?demo=idle`, `?demo=login`, `?demo=setup`, `?demo=error`,
`?demo=noart`, `?demo=locked` (all controls disallowed), `?demo=nocontrols` (permission
missing), and `?demo&art=<image url>` to preview any cover. Controls work on the demo's
local state.

The `classic` branch has the same features with the bordered layout, clock and bottom buttons.

## Playback controls

`[ pause ]` / `[ play ]` and `[ next ]` sit on the time row under the progress bar.
Clicking the progress bar seeks, and clicking a synced lyric line jumps to that line. These need Spotify Premium and the `user-modify-playback-state`
permission; logins from before the controls existed show `[ enable controls ]`, which
logs in again to grant it. Buttons Spotify currently disallows (ads, some radio) are dimmed.

## Keys

- `space` pause / resume
- `n` next track
- `←` / `→` seek 10 s back / forward
- `c` toggles color / monochrome art
- `r` refreshes now
