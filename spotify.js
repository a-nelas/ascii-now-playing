import { getAccessToken, refreshToken } from './auth.js';

const ENDPOINT = 'https://api.spotify.com/v1/me/player?additional_types=track,episode';

const call = (token) => fetch(ENDPOINT, { headers: { Authorization: `Bearer ${token}` } });

// Returns one of:
//   { status: 'logged_out' }
//   { status: 'rate_limited', retryAfter }
//   { status: 'idle', ... }
//   { status: 'playing', isPlaying, progress, fetchedAt, device, track: {...} }
export async function fetchPlayback() {
  let token = await getAccessToken();
  if (!token) return { status: 'logged_out' };

  let res = await call(token);
  if (res.status === 401) {
    await refreshToken();
    token = await getAccessToken();
    if (!token) return { status: 'logged_out' };
    res = await call(token);
  }
  if (res.status === 204 || res.status === 202) return { status: 'idle' };
  if (res.status === 429) {
    return { status: 'rate_limited', retryAfter: Number(res.headers.get('Retry-After')) || 30 };
  }
  if (!res.ok) throw new Error(`spotify api error ${res.status}`);
  return normalize(await res.json());
}

function normalize(j) {
  const base = {
    isPlaying: !!j.is_playing,
    progress: j.progress_ms ?? 0,
    fetchedAt: Date.now(),
    shuffle: !!j.shuffle_state,
    repeat: j.repeat_state || 'off',
    device: j.device ? { name: j.device.name, volume: j.device.volume_percent } : null,
    kind: j.currently_playing_type,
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
