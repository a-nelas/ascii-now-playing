# ascii://now-playing

A static page that shows what you're playing on Spotify, drawn entirely in ASCII,
including the album art.

Live:
- https://a-nelas.github.io/ascii-now-playing/ (`main`)
- https://a-nelas.github.io/ascii-now-playing/classic/ (`classic`: border, header, clock, bottom buttons)
- https://a-nelas.github.io/ascii-now-playing/sandbox/ (`sandbox`: previews the page at many
  screen sizes and ratios side by side, plus your own custom sizes)

## How it works

- Pure HTML/CSS/JS ES modules, no build step, hosted on GitHub Pages.
- `.github/workflows/pages.yml` publishes both branches to one site: `main` at the root and
  `classic` under `/classic/` and `sandbox` under `/sandbox/`. A push to any of them rebuilds all. (Pages source in the
  repo settings must be **GitHub Actions**.)
- Login uses Spotify's **Authorization Code + PKCE** flow in the browser, so there is
  no client secret and no backend. Tokens are kept in `localStorage`.
- Polls `GET /v1/me/player` every 3 seconds (Spotify rate-limits over a rolling 30 s window)
  and interpolates the progress bar in between.
- Album art is drawn onto an offscreen canvas and turned into characters by brightness,
  colored with the original pixel colors (press `c` to switch to monochrome).
- Synced lyrics come from [LRCLIB](https://lrclib.net), a free community lyrics database,
  matched on title, artist, album and duration. Video suffixes such as "- Visualizer" or
  "(Official Music Video)" are stripped before matching, so music videos find the song's lyrics.
- Shows album details (track number, release year, explicit), and the title, artists and
  album link to their Spotify pages.
- The small green bar next to NOW PLAYING is decorative: it only says playback is running.
  Spotify no longer gives new apps any audio analysis data.

## Setup

1. Go to https://developer.spotify.com/dashboard, click **Create app** and select **Web API**.
2. Add these **Redirect URIs** (they must match exactly, trailing slash included):
   - `https://a-nelas.github.io/ascii-now-playing/`
   - `https://a-nelas.github.io/ascii-now-playing/classic/`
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
Both URLs share one origin, so logging in on one also logs you in on the other.

## Playback controls

`[ prev ]`, `[ pause ]` / `[ play ]` and `[ next ]` sit on the time row under the progress bar.
Clicking the progress bar seeks, and clicking a synced lyric line jumps to that line. These need Spotify Premium and the `user-modify-playback-state`
permission; logins from before the controls existed show `[ enable controls ]`, which
logs in again to grant it. Buttons Spotify currently disallows (ads, some radio) are dimmed.

## Keys

- `space` pause / resume
- `n` next track
- `p` previous track
- `←` / `→` seek 10 s back / forward
- `c` toggles color / monochrome art
- `r` refreshes now

## Round screens

Add `?round` to the URL (or set `localStorage['anp.round'] = 'on'`) on a round display, such as
the HyperPixel 2.1 Round or a round HDMI panel. Each row is only as wide as the circle at that
height, so nothing gets cut off and the whole display is used:

- the cover sits in the middle, the widest part of the circle, as large as fits
- status, title and artist are centered above it
- the progress bar, buttons and a few lyric lines are centered below it

On small round screens the times next to the buttons are dropped first, then lyric lines, then the
cover. Album and device details aren't shown on round screens. It combines with `?paper`.

Classic draws a dotted ring on the circle's edge instead of its rectangular border, with the
clock and header at the top and its buttons at the bottom, inside the ring.

## E-paper mode

Add `?paper` to the URL (or set `localStorage['anp.paper'] = 'on'`) for black ink on a white
page: no grays or colors, emphasis by bold text, the cover drawn as dark-on-light ASCII, and at
most one redraw per second. It suits e-paper panels (Inkplate, Waveshare) and other mono or
low-gray displays. Most Pi e-paper HATs are not normal monitors, so a browser can't draw to them
directly; they need a script that screenshots the page and pushes the image to the panel.

## Videos and Canvas (not supported)

While a music video or visualizer plays, the page shows its still thumbnail at its real
proportions. The video itself is DRM-protected, so its frames can't be read into ASCII.

Canvas loops (the short videos behind tracks in the mobile app) are not in the public Web
API either. A possible future, **local-only** option:

- a small proxy on your own machine (for example a Node script on `127.0.0.1`) that calls
  Spotify's private Canvas endpoint, which browsers block from a GitHub Pages origin (CORS);
- authenticated with your `sp_dc` cookie from open.spotify.com, which is as sensitive as your
  password, so it should only live in a local environment variable and never be committed;
- the page would ask that proxy for the current track's Canvas MP4 and draw its frames as ASCII.

Those endpoints are undocumented, change without notice, and using them likely breaks Spotify's
terms, so this is not built into the site.
