import { SPOTIFY_CLIENT_ID } from './config.js';
import { login, logout, handleRedirect, isLoggedIn } from './auth.js';
import { fetchPlayback } from './spotify.js';
import { render, measure, progressNow } from './render.js';

const params = new URLSearchParams(location.search);
const DEMO = params.has('demo') ? params.get('demo') || 'playing' : null;

const state = {
  mode: 'boot',           // boot | setup | login | idle | playing | error
  playback: null,
  error: null,
  color: localStorage.getItem('anp.color') !== 'mono',
  demo: !!DEMO,
};

const screen = document.getElementById('screen');
const sr = document.getElementById('sr');

/* ---------- polling ---------- */

let pollTimer = null;
let lastPoll = 0;

async function poll() {
  clearTimeout(pollTimer);
  lastPoll = Date.now();
  let delay = document.hidden ? 30_000 : 5_000;
  try {
    const pb = DEMO ? demoPlayback() : await fetchPlayback();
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
  const fps = state.mode === 'playing' ? (pb.isPlaying ? 6 : 1) : state.mode === 'setup' ? 1 : 10;
  drawTimer = setTimeout(draw, document.hidden ? 1000 : 1000 / fps);
}

/* ---------- input ---------- */

const actions = {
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

screen.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-action]');
  if (!a) return;
  e.preventDefault();
  actions[a.dataset.action]?.();
});

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'c' && state.mode === 'playing') actions.color();
  if (e.key === 'r' && ['playing', 'idle', 'error'].includes(state.mode)) actions.retry();
});

window.addEventListener('resize', () => { measure(); draw(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && ['playing', 'idle', 'error'].includes(state.mode)) poll();
  draw();
});

/* ---------- demo mode (?demo, ?demo=idle, ?demo=login, ?demo=setup, ?demo=error, ?demo=noart) ---------- */

let demoCover = null;
const demoStart = Date.now() - 83_000;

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

function demoPlayback() {
  if (DEMO === 'idle') return { status: 'idle', device: { name: 'Living room speaker' } };
  if (DEMO === 'error') throw new Error('spotify api error 503');
  demoCover ??= makeDemoCover();
  const duration = 214_000;
  return {
    status: 'playing',
    isPlaying: true,
    progress: (Date.now() - demoStart) % duration,
    fetchedAt: Date.now(),
    shuffle: true,
    repeat: 'off',
    device: { name: 'Desktop', volume: 64 },
    track: {
      title: 'Midnight Character Set (Extended Terminal Mix)',
      artists: ['The Monospaced', 'Null Byte'],
      album: 'Printable Range 0x20-0x7E',
      duration,
      art: DEMO === 'noart' ? 'https://invalid.example/nope.png' : params.get('art') || demoCover,
      url: null,
    },
  };
}

/* ---------- boot ---------- */

async function boot() {
  measure();
  draw();
  if (DEMO) {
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
  if (isLoggedIn()) poll();
  else setMode('login');
}

boot();
