// Synced lyrics from LRCLIB (https://lrclib.net): free, no key, allows cross-origin reads.
const API = 'https://lrclib.net/api';
const cache = new Map();   // track key -> { status, lines }

const NONE = Object.freeze({ status: 'none', lines: [] });

function trim(map, max) {
  while (map.size > max) map.delete(map.keys().next().value);
}

// Video items carry suffixes like "- Visualizer" or "(Official Music Video)".
const VIDEO = String.raw`(official\s+)?(music\s+|lyrics?\s+|performance\s+|audio\s+)?(video|visuali[sz]er|mv)|official\s+audio`;
const VIDEO_DASH = new RegExp(String.raw`\s+-\s+(${VIDEO})\s*$`, 'i');
const VIDEO_PAREN = new RegExp(String.raw`\s*[([](${VIDEO})[)\]]`, 'gi');

// "Song - Visualizer" / "Album (Visualizer)" -> "Song" / "Album"
const cleanVideo = (t) => (t ?? '').replace(VIDEO_PAREN, '').replace(VIDEO_DASH, '').trim();

// "Song - Remastered 2011" / "Song (feat. X)" -> "Song", for the fuzzy search fallback
const cleanTitle = (t) =>
  cleanVideo(t)
    .replace(/\s+-\s+.*\b(remaster(ed)?|version|edit|mix|live|mono|stereo|demo)\b.*$/i, '')
    .replace(/\s*[([](feat|ft|with)\.?\s[^)\]]*[)\]]/gi, '')
    .trim();

const LRC_TAG = /\[(\d+):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

export function parseLrc(text) {
  const lines = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const times = [...raw.matchAll(LRC_TAG)].map(
      (m) => (Number(m[1]) * 60 + parseFloat(m[2].replace(':', '.'))) * 1000,
    );
    if (!times.length) continue;            // metadata like [ar:...] or junk
    const words = raw.replace(LRC_TAG, '').trim();
    for (const time of times) lines.push({ time, text: words || '~' });
  }
  return lines.sort((a, b) => a.time - b.time);
}

function fromRecord(rec) {
  if (!rec) return { status: 'none', lines: [] };
  if (rec.instrumental) return { status: 'instrumental', lines: [] };
  if (rec.syncedLyrics) {
    const lines = parseLrc(rec.syncedLyrics);
    if (lines.length) return { status: 'synced', lines };
  }
  return { status: rec.plainLyrics ? 'plain' : 'none', lines: [] };
}

async function load(track) {
  const duration = Math.round(track.duration / 1000);
  const artist = track.artists[0] ?? '';
  const exact = await fetch(`${API}/get?${new URLSearchParams({
    track_name: cleanVideo(track.title),
    artist_name: artist,
    album_name: cleanVideo(track.album),
    duration,
  })}`);
  let fallback = null;
  if (exact.ok) {
    const rec = await exact.json();
    if (rec.syncedLyrics || rec.instrumental) return rec;
    fallback = rec;                         // plain lyrics only: try search for a synced copy
  } else if (exact.status !== 404) {
    throw new Error(`lrclib ${exact.status}`);
  }

  const search = await fetch(`${API}/search?${new URLSearchParams({
    track_name: cleanTitle(track.title),
    artist_name: artist,
  })}`);
  if (!search.ok) throw new Error(`lrclib ${search.status}`);
  const best = (await search.json())
    .filter((r) => r.syncedLyrics && Math.abs(r.duration - duration) <= 3)
    .sort((a, b) => Math.abs(a.duration - duration) - Math.abs(b.duration - duration))[0];
  return best ?? fallback;
}

// Returns the cached lyrics state for a track; the first call starts the fetch.
export function getLyrics(track) {
  if (!track || track.kind === 'episode') return NONE;
  const key = track.id ?? `${track.title}|${track.artists[0]}|${track.duration}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = { status: 'loading', lines: [] };
    cache.set(key, entry);
    trim(cache, 30);
    if (track.lrc) {
      Object.assign(entry, fromRecord({ syncedLyrics: track.lrc }));
    } else {
      load(track)
        .then((rec) => Object.assign(entry, fromRecord(rec)))
        .catch(() => {
          Object.assign(entry, { status: 'none', lines: [] });
          setTimeout(() => cache.delete(key), 60_000);   // network trouble: try again later
        });
    }
  }
  return entry;
}

// Index of the line being sung at progressMs, or -1 before the first line.
export function currentIndex(lines, progressMs) {
  let lo = 0, hi = lines.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= progressMs) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}
