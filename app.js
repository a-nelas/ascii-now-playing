import { SPOTIFY_CLIENT_ID } from './config.js';
import { login, logout, handleRedirect, isLoggedIn, hasScope } from './auth.js';
import * as spotify from './spotify.js';
import { render, measure, progressNow } from './render.js';

const params = new URLSearchParams(location.search);
const DEMO = params.has('demo') ? params.get('demo') || 'playing' : null;
// ?paper: e-paper mode (black on white, no grays or colors, slow redraws)
const PAPER = params.has('paper') || localStorage.getItem('anp.paper') === 'on';
if (PAPER) document.documentElement.classList.add('paper');
// ?round: round screens; keep everything inside the circle
const ROUND = params.has('round') || localStorage.getItem('anp.round') === 'on';

const state = {
  mode: 'boot',           // boot | setup | login | idle | playing | error
  playback: null,
  error: null,
  color: !PAPER && localStorage.getItem('anp.color') !== 'mono',
  paper: PAPER,
  round: ROUND,
  demo: !!DEMO,
  canControl: false,      // token has user-modify-playback-state (always true in demo)
};

const screen = document.getElementById('screen');
const sr = document.getElementById('sr');

/* ---------- polling ---------- */

let pollTimer = null;
let lastPoll = 0;

async function poll() {
  clearTimeout(pollTimer);
  lastPoll = Date.now();
  // Spotify rate-limits over a rolling 30 s window; 3 s = 10 requests per window.
  let delay = document.hidden ? 30_000 : 3_000;
  try {
    const pb = DEMO ? demoPlayback() : await spotify.fetchPlayback();
    if (pb.status === 'logged_out') {
      setMode('login');
      return;
    }
    if (pb.status === 'rate_limited') {
      delay = pb.retryAfter * 1000;
      state.error = `rate limited, retrying in ${pb.retryAfter}s`;
    } else {
      state.playback = pb;
      state.error = null;
      setMode(pb.status === 'playing' ? 'playing' : 'idle');
    }
  } catch (e) {
    if (!DEMO && !isLoggedIn()) {
      state.error = 'session expired, please log in again';
      setMode('login');
      return;
    }
    state.error = e?.message || String(e);
    if (!state.playback) setMode('error');
    delay = 15_000;
  }
  pollTimer = setTimeout(poll, delay);
}

function setMode(mode) {
  state.mode = mode;
  const pb = state.playback;
  if (mode === 'playing' && pb?.track) {
    const line = `${pb.track.title} - ${pb.track.artists.join(', ')}`;
    document.title = `${pb.isPlaying ? '>' : '||'} ${line}`;
    if (sr.textContent !== line) sr.textContent = `${pb.isPlaying ? 'Now playing' : 'Paused'}: ${line}`;
  } else {
    document.title = 'ascii://now-playing';
  }
  draw();
}

/* ---------- drawing loop ---------- */

let rowEls = [];
let lastRows = [];
let drawTimer = null;

// Only touch rows whose HTML changed: links on static rows stay clickable and focusable
// while other rows animate.
function paint(rows) {
  if (rows.length !== rowEls.length) {
    screen.textContent = '';
    rowEls = rows.map(() => screen.appendChild(document.createElement('div')));
    lastRows = [];
  }
  rows.forEach((html, i) => {
    if (lastRows[i] !== html) rowEls[i].innerHTML = html;
  });
  lastRows = rows;
}

function draw() {
  clearTimeout(drawTimer);
  const pb = state.playback;
  // song ended between polls: ask Spotify what's next right away
  if (state.mode === 'playing' && pb.isPlaying && progressNow(pb) >= pb.track.duration && Date.now() - lastPoll > 1500) {
    poll();
  }
  paint(render(state, performance.now() / 1000));
  // a full frame renders in well under 1 ms, and paint() only touches rows that changed
  // e-paper panels take a second or more per refresh, so redraw once a second at most
  const fps = state.paper ? 1
    : state.mode === 'playing' ? (pb.isPlaying ? 8 : 2) : state.mode === 'setup' ? 1 : 10;
  drawTimer = setTimeout(draw, document.hidden ? 1000 : 1000 / fps);
}

/* ---------- playback controls ---------- */

// Update the screen right away, send the command, then re-poll shortly after so the
// page catches up with what Spotify actually did.
async function command(optimistic, send, demoSend) {
  const pb = state.playback;
  if (state.mode !== 'playing' || !pb?.track || !state.canControl) return;
  optimistic?.(pb);
  setMode('playing');
  try {
    if (DEMO) demoSend();
    else await send();
    state.error = null;
  } catch (e) {
    state.error = e?.message || String(e);
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, DEMO ? 0 : 600);
}

const rebase = (pb) => { pb.progress = progressNow(pb); pb.fetchedAt = Date.now(); };

function togglePlay() {
  const pb = state.playback;
  if (!pb) return;
  const wasPlaying = pb.isPlaying;
  if (wasPlaying ? pb.disallows?.pausing : pb.disallows?.resuming) return;
  command(
    (p) => { rebase(p); p.isPlaying = !wasPlaying; },
    wasPlaying ? spotify.pause : spotify.resume,
    () => demoControl(wasPlaying ? 'pause' : 'resume'),
  );
}

function skipNext() {
  if (state.playback?.disallows?.skipping_next) return;
  command(null, spotify.next, () => demoControl('next'));
}

function skipPrev() {
  if (state.playback?.disallows?.skipping_prev) return;
  command(null, spotify.previous, () => demoControl('next'));
}

function seekTo(ms) {
  const pb = state.playback;
  if (!pb?.track || pb.disallows?.seeking) return;
  const target = Math.max(0, Math.min(pb.track.duration - 1000, ms));
  command(
    (p) => { p.progress = target; p.fetchedAt = Date.now(); },
    () => spotify.seek(target),
    () => demoControl('seek', target),
  );
}

/* ---------- input ---------- */

const actions = {
  toggle: togglePlay,
  next: skipNext,
  prev: skipPrev,
  // a clicked lyric line carries its own timestamp
  seekto: (e, el) => {
    const ms = Number(el?.dataset.ms);
    if (Number.isFinite(ms)) seekTo(ms);
  },
  // the click position along the bar picks the time
  seek: (e, el) => {
    if (e?.clientX == null || !state.playback?.track) return;
    const r = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    seekTo(ratio * state.playback.track.duration);
  },
  login: () => login().catch((e) => { state.error = e.message; draw(); }),
  logout: () => {
    logout();
    clearTimeout(pollTimer);
    state.playback = null;
    state.error = null;
    setMode('login');
  },
  retry: () => poll(),
  color: () => {
    state.color = !state.color;
    localStorage.setItem('anp.color', state.color ? 'color' : 'mono');
    draw();
  },
  demo: () => location.assign('?demo'),
};

// Mouse/touch actions fire on pointerdown, so a row repainting between press and release
// can't swallow them. Keyboard activation (Enter on a focused link) arrives as a click
// with detail 0.
screen.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const a = e.target.closest('a[data-action]');
  if (!a) return;
  e.preventDefault();
  actions[a.dataset.action]?.(e, a);
});
screen.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-action]');
  if (!a) return;
  e.preventDefault();
  if (e.detail === 0) actions[a.dataset.action]?.(e, a);
});

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const playing = state.mode === 'playing';
  if (e.key === 'c' && playing && !state.paper) actions.color();
  if (e.key === 'r' && ['playing', 'idle', 'error'].includes(state.mode)) actions.retry();
  if (!playing || !state.canControl) return;
  if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  if (e.key === 'n') skipNext();
  if (e.key === 'p') skipPrev();
  if (e.key === 'ArrowLeft') seekTo(progressNow(state.playback) - 10_000);
  if (e.key === 'ArrowRight') seekTo(progressNow(state.playback) + 10_000);
});

window.addEventListener('resize', () => { measure(); draw(); });
const pollIfActive = () => {
  if (['playing', 'idle', 'error'].includes(state.mode) && Date.now() - lastPoll > 1000) poll();
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) pollIfActive();
  draw();
});
window.addEventListener('focus', pollIfActive);

/* ---------- demo mode ----------
   ?demo, ?demo=lrclib, ?demo=idle, ?demo=login, ?demo=setup, ?demo=error, ?demo=noart,
   ?demo=locked (every control disallowed), ?demo=nocontrols (permission missing) */

let demoCover = null;
let demoStart = Date.now() - 83_000;   // wall-clock time the demo track "started"
let demoPausedAt = null;               // progress (ms) while paused, else null

const demoProgress = (duration) =>
  demoPausedAt ?? (Date.now() - demoStart) % duration;

// The controls act on local state in demo mode; no Spotify calls.
function demoControl(kind, ms) {
  const duration = state.playback?.track?.duration ?? 1;
  const now = demoProgress(duration);
  if (kind === 'pause') demoPausedAt = now;
  if (kind === 'resume') { demoStart = Date.now() - now; demoPausedAt = null; }
  if (kind === 'next') { demoStart = Date.now(); if (demoPausedAt != null) demoPausedAt = 0; }
  if (kind === 'seek') { demoStart = Date.now() - ms; if (demoPausedAt != null) demoPausedAt = ms; }
}

function makeDemoCover() {
  const c = document.createElement('canvas');
  c.width = c.height = 320;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, 320);
  bg.addColorStop(0, '#2b1055');
  bg.addColorStop(0.6, '#d53369');
  bg.addColorStop(1, '#f9a03f');
  g.fillStyle = bg;
  g.fillRect(0, 0, 320, 320);
  g.fillStyle = '#ffd66b';
  g.beginPath();
  g.arc(160, 175, 80, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#2b1055';
  for (let i = 0; i < 6; i++) g.fillRect(70, 185 + i * 13, 180, 4 + i);
  g.fillStyle = '#120626';
  g.beginPath();
  g.moveTo(0, 320); g.lineTo(0, 260); g.lineTo(90, 215); g.lineTo(170, 270); g.lineTo(250, 225); g.lineTo(320, 255); g.lineTo(320, 320);
  g.fill();
  g.fillStyle = '#ffffff';
  g.font = 'bold 44px sans-serif';
  g.fillText('ASCII', 20, 60);
  return c.toDataURL('image/png');
}

// Placeholder lyrics for the offline demo, one line every 6 s.
const DEMO_LRC = [
  'cursor blinking in the dark', 'thirty-two to one-two-six', 'every glyph a little spark',
  'monospaced and hard to mix', '', 'carriage return, line feed', 'scroll the buffer, clear the screen',
  'all the color that i need', 'lives in characters between', '~', 'null byte, null byte', 'end of string tonight',
  'null byte, null byte', 'printing out of sight', '', 'cursor blinking in the dark', 'thirty-two to one-two-six',
  'every glyph a little spark', 'monospaced and hard to mix', 'end of transmission',
].map((text, i) => {
  const s = 8 + i * 6;
  return `[${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.00] ${text}`;
}).join('\n');

function demoPlayback() {
  if (DEMO === 'idle') return { status: 'idle', device: { name: 'Living room speaker' } };
  if (DEMO === 'error') throw new Error('spotify api error 503');
  demoCover ??= makeDemoCover();
  const base = {
    status: 'playing',
    isPlaying: demoPausedAt == null,
    disallows: DEMO === 'locked' ? { pausing: true, resuming: true, seeking: true, skipping_next: true, skipping_prev: true } : {},
    fetchedAt: Date.now(),
    shuffle: true,
    repeat: 'off',
    device: { name: 'Desktop', volume: 64 },
  };
  if (DEMO === 'lrclib') {
    // a real song, to exercise the live LRCLIB lookup
    const duration = 369_000;
    return {
      ...base,
      progress: demoProgress(duration),
      track: {
        id: 'demo-lrclib', kind: 'track',
        title: 'Get Lucky (feat. Pharrell Williams and Nile Rodgers)',
        artists: ['Daft Punk', 'Pharrell Williams', 'Nile Rodgers'],
        artistUrls: [null, null, null],
        album: 'Random Access Memories', albumUrl: null,
        duration,
        art: 'https://i.scdn.co/image/ab67616d0000b2739b9b36b0e22870b9f542d937',
        url: null,
        trackNumber: 8, totalTracks: 13, albumType: 'album', release: '2013-05-17', explicit: false,
      },
    };
  }
  const duration = 214_000;
  return {
    ...base,
    progress: demoProgress(duration),
    track: {
      id: 'demo', kind: 'track',
      title: 'Midnight Character Set (Extended Terminal Mix)',
      artists: ['The Monospaced', 'Null Byte'],
      artistUrls: ['https://example.com/the-monospaced', 'https://example.com/null-byte'],
      album: 'Printable Range 0x20-0x7E', albumUrl: 'https://example.com/printable-range',
      duration,
      art: DEMO === 'noart' ? 'https://invalid.example/nope.png' : params.get('art') || demoCover,
      url: null,
      trackNumber: 4, totalTracks: 12, discNumber: 1, albumType: 'album', release: '1977-03-01', explicit: true,
      lrc: DEMO_LRC,
    },
  };
}

/* ---------- boot ---------- */

async function boot() {
  measure();
  draw();
  if (DEMO) {
    state.canControl = DEMO !== 'nocontrols';
    if (DEMO === 'login') return setMode('login');
    if (DEMO === 'setup') return setMode('setup');
    return poll();
  }
  if (!SPOTIFY_CLIENT_ID) return setMode('setup');
  try {
    await handleRedirect();
  } catch (e) {
    state.error = e.message;
  }
  // older logins lack the playback-control permission: the page offers "enable controls"
  state.canControl = hasScope('user-modify-playback-state');
  if (isLoggedIn()) poll();
  else setMode('login');
}

boot();
