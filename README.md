# ascii://now-playing

A static page that shows what you're playing on Spotify, drawn entirely in ASCII,
including the album art.

Live: https://a-nelas.github.io/ascii-now-playing/

## How it works

- Pure HTML/CSS/JS ES modules, no build step, hosted on GitHub Pages.
- Login uses Spotify's **Authorization Code + PKCE** flow in the browser, so there is
  no client secret and no backend. Tokens are kept in `localStorage`.
- Polls `GET /v1/me/player` every 5 seconds and interpolates the progress bar in between.
- Album art is drawn onto an offscreen canvas and turned into characters by brightness,
  colored with the original pixel colors (press `c` to switch to monochrome).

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

Demo modes (no login needed): `?demo`, `?demo=idle`, `?demo=login`, `?demo=setup`,
`?demo=error`, `?demo=noart`, and `?demo&art=<image url>` to preview any cover.

## Keys

- `c` toggles color / monochrome art
- `r` refreshes now
