// Spotify Authorization Code flow with PKCE: runs entirely in the browser, no client secret.
import { SPOTIFY_CLIENT_ID as CLIENT_ID, REDIRECT_URI } from './config.js';

const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state';
const TOKEN_KEY = 'anp.token';
const VERIFIER_KEY = 'anp.verifier';
const STATE_KEY = 'anp.state';

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

const loadToken = () => {
  try { return JSON.parse(localStorage.getItem(TOKEN_KEY)); } catch { return null; }
};
const saveToken = (t) => localStorage.setItem(TOKEN_KEY, JSON.stringify(t));

export const isLoggedIn = () => !!loadToken();
// Tokens from before playback controls existed have no scope recorded: treat as missing.
export const hasScope = (name) => (loadToken()?.scope ?? '').split(' ').includes(name);
export const logout = () => localStorage.removeItem(TOKEN_KEY);

export async function login() {
  const verifier = randomString(64);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randomString(16);
  localStorage.setItem(VERIFIER_KEY, verifier);
  localStorage.setItem(STATE_KEY, state);
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPES,
    state,
  });
  location.assign(`https://accounts.spotify.com/authorize?${params}`);
}

// Call on page load: finishes a login if Spotify just redirected back here.
export async function handleRedirect() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  const error = params.get('error');
  if (!code && !error) return;

  const expectedState = localStorage.getItem(STATE_KEY);
  const verifier = localStorage.getItem(VERIFIER_KEY);
  localStorage.removeItem(STATE_KEY);
  localStorage.removeItem(VERIFIER_KEY);
  history.replaceState(null, '', REDIRECT_URI);

  if (error) throw new Error(`login cancelled (${error})`);
  if (!verifier || params.get('state') !== expectedState) throw new Error('login state mismatch, try again');

  await requestToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  });
}

async function requestToken(fields) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error_description || json.error || `token request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  const prev = loadToken();
  saveToken({
    access: json.access_token,
    // Spotify may rotate the refresh token; keep the old one if it doesn't.
    refresh: json.refresh_token || prev?.refresh,
    scope: json.scope ?? prev?.scope ?? '',
    expires: Date.now() + json.expires_in * 1000,
  });
}

let refreshing = null;
export function refreshToken() {
  refreshing ??= (async () => {
    const t = loadToken();
    if (!t?.refresh) {
      logout();
      throw new Error('not logged in');
    }
    try {
      await requestToken({ grant_type: 'refresh_token', refresh_token: t.refresh });
    } catch (e) {
      // 4xx = refresh token revoked/invalid: start over. Network errors keep the session.
      if (e.status >= 400 && e.status < 500) logout();
      throw e;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export async function getAccessToken() {
  const t = loadToken();
  if (!t) return null;
  if (Date.now() > t.expires - 60_000) await refreshToken();
  return loadToken()?.access ?? null;
}
