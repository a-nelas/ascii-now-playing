import { getAccessToken, refreshToken } from './auth.js';

const API = 'https://api.spotify.com/v1';

// Authorized request; on 401 refreshes the token once and retries. Returns null if logged out.
async function request(method, path) {
  const send = (token) => fetch(API + path, { method, headers: { Authorization: `Bearer ${token}` } });
  let token = await getAccessToken();
  if (!token) return null;
  let res = await send(token);
  if (res.status === 401) {
    await refreshToken();
    token = await getAccessToken();
    if (!token) return null;
    res = await send(token);
  }
  return res;
}

// Returns one of:
//   { status: 'logged_out' }
//   { status: 'rate_limited', retryAfter }
//   { status: 'idle', ... }
//   { status: 'playing', isPlaying, progress, fetchedAt, device, disallows, track: {...} }
export async function fetchPlayback() {
  const res = await request('GET', '/me/player?additional_types=track,episode');
  if (!res) return { status: 'logged_out' };
  if (res.status === 204 || res.status === 202) return { status: 'idle' };
  if (res.status === 429) {
    return { status: 'rate_limited', retryAfter: Number(res.headers.get('Retry-After')) || 30 };
  }
  if (!res.ok) throw new Error(`spotify api error ${res.status}`);
  return normalize(await res.json());
}

/* ---------- playback controls (need Premium + user-modify-playback-state) ---------- */

async function control(method, path) {
  const res = await request(method, path);
  if (!res) throw new Error('not logged in');
  if (res.ok) return;
  const body = await res.json().catch(() => ({}));
  const reason = body?.error?.reason;
  if (res.status === 404) throw new Error('no active spotify device');
  if (res.status === 403) {
    throw new Error(reason === 'PREMIUM_REQUIRED' ? 'controls need spotify premium' : 'spotify did not allow that right now');
  }
  if (res.status === 429) throw new Error('rate limited, try again in a moment');
  throw new Error(body?.error?.message || `spotify api error ${res.status}`);
}

export const pause = () => control('PUT', '/me/player/pause');
export const resume = () => control('PUT', '/me/player/play');
export const next = () => control('POST', '/me/player/next');
export const previous = () => control('POST', '/me/player/previous');
export const seek = (ms) => control('PUT', `/me/player/seek?position_ms=${Math.max(0, Math.round(ms))}`);

function normalize(j) {
  const base = {
    isPlaying: !!j.is_playing,
    progress: j.progress_ms ?? 0,
    fetchedAt: Date.now(),
    shuffle: !!j.shuffle_state,
    repeat: j.repeat_state || 'off',
    device: j.device ? { name: j.device.name, volume: j.device.volume_percent } : null,
    kind: j.currently_playing_type,
    disallows: j.actions?.disallows ?? {},   // e.g. { pausing: true, skipping_next: true }
  };
  const item = j.item;
  if (!item) return { status: 'idle', ...base };

  const episode = item.type === 'episode';
  const images = episode ? (item.images?.length ? item.images : item.show?.images) : item.album?.images;
  return {
    status: 'playing',
    ...base,
    track: {
      id: item.id,
      title: item.name,
      artists: episode ? [item.show?.name ?? 'podcast'] : (item.artists ?? []).map((a) => a.name),
      artistUrls: episode
        ? [item.show?.external_urls?.spotify ?? null]
        : (item.artists ?? []).map((a) => a.external_urls?.spotify ?? null),
      album: episode ? (item.show?.publisher ?? '') : (item.album?.name ?? ''),
      albumUrl: episode ? null : (item.album?.external_urls?.spotify ?? null),
      duration: item.duration_ms ?? 0,
      art: images?.[0]?.url ?? null,
      url: item.external_urls?.spotify ?? null,
      kind: item.type,
      explicit: !!item.explicit,
      trackNumber: item.track_number ?? null,
      discNumber: item.disc_number ?? null,
      totalTracks: item.album?.total_tracks ?? null,
      albumType: item.album?.album_type ?? null,
      release: (episode ? item.release_date : item.album?.release_date) ?? null,
    },
  };
}
