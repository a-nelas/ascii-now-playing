// Draws the whole page as a grid of characters and serializes it to HTML for one <pre>.
import { asciiArt, imageAspect } from './ascii.js';
import { getLyrics, currentIndex } from './lyrics.js';
import { REDIRECT_URI } from './config.js';

const TAU = Math.PI * 2;
const LABEL_RAMP = ':-=+*#%@';

/* ---------- styles: cached so runs of identical style can be merged ---------- */

const styles = new Map();
function style(key, open, close) {
  let s = styles.get(key);
  if (!s) styles.set(key, (s = { key, open, close }));
  return s;
}
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cls = (c) => style(`c:${c}`, `<span class="${c}">`, '</span>');
const rgb = (r, g, b) => {
  const q = (v) => Math.min(255, (v & 0xf0) + 8).toString(16).padStart(2, '0');
  const hex = `#${q(r)}${q(g)}${q(b)}`;
  return style(hex, `<span style="color:${hex}">`, '</span>');
};
const action = (name, c = 'btn') => style(`a:${name}:${c}`, `<a href="#" data-action="${name}" class="${c}">`, '</a>');
const link = (url, c = 'link') =>
  style(`h:${c}:${url}`, `<a href="${escText(url)}" target="_blank" rel="noopener" class="${c}">`, '</a>');

const DIM = cls('dim'), HI = cls('hi'), ACC = cls('acc'), ERR = cls('err');

/* ---------- text width helpers (CJK / emoji take two cells) ---------- */

const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1F300}-\u{1F64F}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;
const charWidth = (c) => (WIDE.test(c) ? 2 : 1);
const strWidth = (s) => { let w = 0; for (const c of s) w += charWidth(c); return w; };
const clean = (s) => String(s ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F̀-ͯ​-‏️]/g, '');

function clip(s, w) {
  s = clean(s);
  if (strWidth(s) <= w) return s;
  if (w <= 3) return '.'.repeat(Math.max(0, w));
  let out = '', ow = 0;
  for (const c of s) {
    const cw = charWidth(c);
    if (ow + cw > w - 3) break;
    out += c; ow += cw;
  }
  return out + '...';
}

function wrap(s, w, maxLines) {
  const words = clean(s).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (let word of words) {
    while (strWidth(word) > w) {             // hard-break very long words
      if (line) { lines.push(line); line = ''; }
      let part = '', pw = 0, rest = '';
      for (const c of word) {
        if (rest || pw + charWidth(c) > w) rest += c;
        else { part += c; pw += charWidth(c); }
      }
      lines.push(part);
      word = rest;
    }
    if (!word) continue;
    const next = line ? `${line} ${word}` : word;
    if (strWidth(next) <= w) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    // the next word didn't fit, so joining the rest always overflows and clip() adds "..."
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = clip(`${kept[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`, w);
    return kept;
  }
  return lines.length ? lines : [''];
}

/* ---------- the character grid ---------- */

class Screen {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.chars = new Array(w * h).fill(' ');
    this.styles = new Array(w * h).fill(null);
  }
  put(x, y, c, s = null) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = y * this.w + x;
    this.chars[i] = c;
    this.styles[i] = s;
  }
  text(x, y, str, s = null) {
    for (const c of str) {
      const cw = charWidth(c);
      if (x + cw > this.w) break;
      this.put(x, y, c, s);
      if (cw === 2) this.put(x + 1, y, '', s);  // second half of a wide char
      x += cw;
    }
    return x;
  }
  // segments: [[text, style], ...]
  segs(x, y, segments) {
    for (const [t, s] of segments) x = this.text(x, y, t, s);
    return x;
  }
  // One HTML string per row, so the page can repaint only the rows that changed.
  toRows() {
    const rows = [];
    for (let y = 0; y < this.h; y++) {
      let out = '';
      let cur = null;
      for (let x = 0; x < this.w; x++) {
        const i = y * this.w + x;
        const s = this.styles[i];
        if (s !== cur) {
          if (cur) out += cur.close;
          if (s) out += s.open;
          cur = s;
        }
        const c = this.chars[i];
        out += c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c;
      }
      if (cur) out += cur.close;
      rows.push(out);
    }
    return rows;
  }
}

const segWidth = (segments) => segments.reduce((w, [t]) => w + strWidth(t), 0);

// Draws a list of lines (each an array of segments) in a column, optionally centered.
function drawLines(scr, x, y, w, lines, center = false) {
  lines.forEach((segments, i) => {
    const dx = center ? Math.max(0, Math.floor((w - segWidth(segments)) / 2)) : 0;
    scr.segs(x + dx, y + i, segments);
  });
}

/* ---------- metrics ---------- */

let metrics = null;
export function measure() {
  const el = document.createElement('pre');
  el.id = 'measure';
  el.className = 'term';
  el.textContent = Array(10).fill('M'.repeat(100)).join('\n');
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();
  el.remove();
  metrics = { cw: r.width / 100, lh: r.height / 10 };
  return metrics;
}

/* ---------- pieces ---------- */

const fmtTime = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

const hash = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// A spinning vinyl record. Grooves are noise keyed to the rotated angle, so they visibly turn.
function drawRecord(scr, cx, cy, R, t, spinning) {
  const aspect = metrics.lh / metrics.cw;   // how many columns one row is "worth"
  const Rx = R * aspect;
  const rot = spinning ? t * 2.2 : 0.4;
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -Math.ceil(Rx); dx <= Math.ceil(Rx); dx++) {
      const nx = dx / Rx, ny = dy / R;
      const d = Math.hypot(nx, ny);
      if (d > 1) continue;
      const theta = Math.atan2(ny, nx);
      const rel = (((theta - rot) % TAU) + TAU) % TAU;
      let ch, s;
      if (d < 0.07) { ch = ' '; }                      // spindle hole
      else if (d < 0.27) {
        // label: a sweep that is brightest at its leading edge and fades out behind it
        const k = rel / TAU;                           // 0 = just ahead of the edge, 1 = right behind it
        ch = LABEL_RAMP[Math.min(LABEL_RAMP.length - 1, Math.floor(k * LABEL_RAMP.length))];
        s = rgb(Math.round(18 + 12 * k), Math.round(90 + 125 * k), Math.round(44 + 52 * k));
      } else if (d < 0.34) { ch = 'o'; s = rgb(24, 120, 60); }   // label rim
      else if (d < 0.41) { ch = ' '; }                 // gap between label and grooves
      else if (d > 0.95) { ch = 'o'; s = DIM; }
      else {
        const glare = Math.abs(Math.cos(theta + Math.PI / 4)) > 0.96;
        const ring = Math.floor(d * 22);
        const sector = Math.floor((rel / TAU) * 36);
        const n = hash(ring * 97 + sector);
        ch = glare ? (n > 0.4 ? ':' : '.') : n > 0.66 ? ':' : n > 0.2 ? '.' : ' ';
        s = glare ? HI : DIM;
      }
      scr.put(cx + dx, cy + dy, ch, s);
    }
  }
}

let paper = false;   // e-paper mode: art is drawn as dark ink on a light page

function drawArt(scr, x, y, cols, rows, url, color, t) {
  const res = url ? asciiArt(url, cols, rows, paper) : { status: 'error' };
  if (res.status === 'ok') {
    res.cells.forEach((row, yy) => row.forEach(([ch, r, g, b], xx) => {
      scr.put(x + xx, y + yy, ch, color ? rgb(r, g, b) : null);
    }));
    return;
  }
  // loading or failed: a box with a spinning record inside
  for (let xx = 1; xx < cols - 1; xx++) { scr.put(x + xx, y, '-', DIM); scr.put(x + xx, y + rows - 1, '-', DIM); }
  for (let yy = 1; yy < rows - 1; yy++) { scr.put(x, y + yy, '|', DIM); scr.put(x + cols - 1, y + yy, '|', DIM); }
  for (const [px, py] of [[x, y], [x + cols - 1, y], [x, y + rows - 1], [x + cols - 1, y + rows - 1]]) scr.put(px, py, '+', DIM);
  const R = Math.max(2, Math.floor((rows - 4) / 2));
  drawRecord(scr, x + Math.floor(cols / 2), y + Math.floor(rows / 2), R, t, true);
  if (res.status === 'loading' && rows > 6) scr.text(x + 2, y + rows - 2, 'loading art...', DIM);
}

// Classic look: a box-drawing border, header top-left, clock top-right, buttons in the bottom edge.
function frame(scr, footerLeft, footerRight) {
  const { w, h } = scr;
  for (let x = 1; x < w - 1; x++) { scr.put(x, 0, '-', DIM); scr.put(x, h - 1, '-', DIM); }
  for (let y = 1; y < h - 1; y++) { scr.put(0, y, '|', DIM); scr.put(w - 1, y, '|', DIM); }
  for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) scr.put(x, y, '+', DIM);

  scr.segs(2, 0, [['[ ', DIM], ['ascii://', DIM], ['now-playing', ACC], [' ]', DIM]]);
  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  if (w > 36) scr.segs(w - clock.length - 6, 0, [['[ ', DIM], [clock, HI], [' ]', DIM]]);

  // footer items: [[label, style], ...] -> "[ label ]"
  let x = 2;
  for (const [label, s] of footerLeft) {
    x = scr.segs(x, h - 1, [['[ ', DIM], [label, s], [' ]', DIM]]) + 1;
  }
  let rx = w - 2;
  for (const [label, s] of [...footerRight].reverse()) {
    const start = rx - strWidth(label) - 4;
    if (start <= x) break;
    scr.segs(start, h - 1, [['[ ', DIM], [label, s], [' ]', DIM]]);
    rx = start - 1;
  }
}

// Small one-line "something is playing" indicator. Decorative: not driven by the audio.
function eqBar(n, t, playing) {
  let s = '';
  for (let x = 0; x < n; x++) {
    if (!playing) { s += '.'; continue; }
    const v = Math.sin(x * 1.7 + t * 7.3) + Math.sin(x * 0.9 - t * 4.1) + (hash(x * 13 + Math.floor(t * 6)) - 0.5);
    s += v > 0.9 ? '|' : v > -0.3 ? ':' : '.';
  }
  return s;
}

// "A, B, C" where each name links to its Spotify page, clipped to w columns.
function linkedList(names, urls, w) {
  const segs = [];
  let used = 0;
  names.forEach((name, i) => {
    const sep = i ? ', ' : '';
    const room = w - used - sep.length;
    if (room < 4) return;
    const text = clip(name, room);
    if (sep) segs.push([sep, DIM]);
    segs.push([text, urls?.[i] ? link(urls[i], 'sub') : null]);
    used += sep.length + strWidth(text);
  });
  return segs;
}

function albumMeta(track) {
  return [
    track.trackNumber && track.totalTracks ? `track ${track.trackNumber}/${track.totalTracks}` : '',
    track.discNumber > 1 ? `disc ${track.discNumber}` : '',
    track.albumType && track.albumType !== 'album' ? track.albumType : '',
    track.release ? track.release.slice(0, 4) : '',
    track.explicit ? 'explicit' : '',
  ].filter(Boolean).join(' . ');
}

// Always returns exactly n rows so the layout doesn't jump between tracks or states.
function lyricLines(lyr, progress, w, n, canSeek) {
  const rows = [];
  if (lyr.status === 'synced') {
    const { lines } = lyr;
    const i = currentIndex(lines, progress);
    // clicking a line seeks to it when controls are available
    const textStyle = (k) => (canSeek ? lyricLink(lines[k].time, k === i) : k === i ? HI : DIM);
    // context above the current line: whole lines (wrapped) that fit in a small row budget
    let budget = n >= 7 ? 3 : n >= 4 ? 2 : n >= 3 ? 1 : 0;
    const above = [];
    for (let k = i - 1; k >= 0 && budget > 0; k--) {
      const wrapped = wrap(lines[k].text, w - 2, 2);
      if (wrapped.length > budget) break;
      above.unshift(...wrapped.map((text) => [['  ', null], [text, textStyle(k)]]));
      budget -= wrapped.length;
    }
    rows.push(...above);
    // current and upcoming lines wrap instead of being cut off
    for (let k = Math.max(0, i); k < lines.length && rows.length < n; k++) {
      const current = k === i;
      wrap(lines[k].text, w - 2, current ? 3 : 2).forEach((text, j) => {
        if (rows.length >= n) return;
        rows.push([current ? [j ? '  ' : '> ', ACC] : ['  ', null], [text, textStyle(k)]]);
      });
    }
  } else {
    const msg = {
      loading: 'loading lyrics...',
      instrumental: '~ instrumental ~',
      plain: 'no synced lyrics',
    }[lyr.status] ?? 'no lyrics found';
    rows.push([['  ', null], [msg, DIM]]);
  }
  while (rows.length < n) rows.push([]);
  return rows;
}

/* ---------- screens ---------- */

function screenSetup(scr, box) {
  const lines = [
    [['SETUP NEEDED', ACC]],
    [],
    [['no spotify client id configured yet.', null]],
    [],
    [['1. ', DIM], ['open the spotify developer dashboard', link('https://developer.spotify.com/dashboard')]],
    [['2. ', DIM], ['create an app, choose "Web API"', null]],
    [['3. ', DIM], ['add this redirect uri:', null]],
    [['   ', null], [clip(REDIRECT_URI, box.w - 3), HI]],
    [['4. ', DIM], ['put the client id in config.js', null]],
    [],
    [['or try the ', DIM], ['[ demo ]', action('demo')]],
  ];
  const w = Math.min(box.w, 60);
  drawLines(scr, box.x + Math.floor((box.w - w) / 2), box.y + Math.max(0, Math.floor((box.h - lines.length) / 2)), w, lines);
}

function screenWithRecord(scr, box, t, spinning, lines) {
  const R = Math.max(0, Math.min(Math.floor((box.h - lines.length - 3) / 2), Math.floor(box.w / (metrics.lh / metrics.cw) / 2) - 1, 12));
  const recordH = R >= 3 ? R * 2 + 1 : 0;
  const total = recordH + (recordH ? 2 : 0) + lines.length;
  const y0 = box.y + Math.max(0, Math.floor((box.h - total) / 2));
  if (recordH) drawRecord(scr, box.x + Math.floor(box.w / 2), y0 + R, R, t, spinning);
  drawLines(scr, box.x, y0 + recordH + (recordH ? 2 : 0), box.w, lines, true);
}

function screenLogin(scr, box, t, error) {
  const lines = [
    [['n o w   p l a y i n g', HI]],
    [['what am i listening to, in plain text', DIM]],
    [],
    [['[ LOGIN WITH SPOTIFY ]', action('login')]],
  ];
  if (error) lines.push([], [[clip(error, box.w), ERR]]);
  screenWithRecord(scr, box, t, true, lines);
}

function screenIdle(scr, box, t, pb) {
  const lines = [
    [[pb?.kind === 'ad' ? 'an ad is playing' : 'nothing playing', HI]],
    [['press play on spotify, this page checks every few seconds', DIM]],
  ];
  if (pb?.device?.name) lines.push([], [['device: ', DIM], [clip(pb.device.name, box.w - 8), null]]);
  screenWithRecord(scr, box, t, false, lines);
}

function screenError(scr, box, t, error) {
  screenWithRecord(scr, box, t, false, [
    [['something went wrong', ERR]],
    [[clip(error || 'unknown error', box.w), DIM]],
    [],
    [['[ retry ]', action('retry')], ['   ', null], ['[ logout ]', action('logout')]],
  ]);
}

export const progressNow = (pb) =>
  pb.isPlaying ? Math.min(pb.track.duration, pb.progress + (Date.now() - pb.fetchedAt)) : pb.progress;

// "1:58    [ prev ]  [ pause ]  [ next ]    3:21": buttons centered between the times.
// Disallowed buttons are dim and not clickable.
function timeLine(pb, w, cur, tot, canControl) {
  let buttons;
  if (!canControl) {
    buttons = [['[ enable controls ]', action('login')]];
  } else {
    const d = pb.disallows ?? {};
    const toggleOff = pb.isPlaying ? d.pausing : d.resuming;
    buttons = [
      ['[ prev ]', d.skipping_prev ? DIM : action('prev')],
      ['  ', null],
      [pb.isPlaying ? '[ pause ]' : '[ play ]', toggleOff ? DIM : action('toggle')],
      ['  ', null],
      ['[ next ]', d.skipping_next ? DIM : action('next')],
    ];
  }
  const bw = segWidth(buttons);
  const left = Math.max(1, Math.floor((w - bw) / 2) - cur.length);
  const right = Math.max(1, w - cur.length - left - bw - tot.length);
  return [[cur, HI], [' '.repeat(left), null], ...buttons, [' '.repeat(right), null], [tot, DIM]];
}

// A synced lyric line that seeks to its timestamp when clicked.
const lyricLink = (ms, current) =>
  style(`l:${ms}:${current}`, `<a href="#" data-action="seekto" data-ms="${ms}" class="lyr${current ? ' cur' : ''}">`, '</a>');

function trackLines(pb, w, t, lyricRows, canControl) {
  const { track } = pb;
  const progress = progressNow(pb);
  const ratio = track.duration ? progress / track.duration : 0;
  const inner = Math.max(1, w - 2);
  const filled = Math.min(inner - 1, Math.floor(ratio * inner));
  const bar = '='.repeat(filled) + '>' + '-'.repeat(Math.max(0, inner - filled - 1));
  const cur = fmtTime(progress), tot = fmtTime(track.duration);
  const titleStyle = track.url ? link(track.url) : HI;

  const lines = [
    pb.isPlaying
      ? [['>> NOW PLAYING  ', ACC], [eqBar(8, t, true), ACC]]
      : [['|| PAUSED  ', DIM], [eqBar(8, t, false), DIM]],
    [],
    ...wrap(track.title, w, 3).map((l) => [[l, titleStyle]]),
    [],
    [['by    ', DIM], ...linkedList(track.artists, track.artistUrls, w - 6)],
  ];
  if (track.album) lines.push([['from  ', DIM], ...linkedList([track.album], [track.albumUrl], w - 6)]);
  const meta = albumMeta(track);
  if (meta) lines.push([['      ', null], [clip(meta, w - 6), DIM]]);
  lines.push(
    [],
    // the bar itself is the seek target: app.js maps the click position to a time
    [['[', DIM], [bar, canControl && !pb.disallows?.seeking
      ? action('seek', pb.isPlaying ? 'seek acc' : 'seek dim')
      : (pb.isPlaying ? ACC : DIM)], [']', DIM]],
    timeLine(pb, w, cur, tot, canControl),
  );
  const canSeek = canControl && !pb.disallows?.seeking;
  if (lyricRows) lines.push([], ...lyricLines(getLyrics(track), progress, w, lyricRows, canSeek));
  if (pb.device?.name) {
    const extra = [pb.device.volume != null ? `vol ${pb.device.volume}%` : '', pb.shuffle ? 'shuffle' : '', pb.repeat !== 'off' ? `repeat ${pb.repeat}` : '']
      .filter(Boolean).join(' . ');
    lines.push([], [['on    ', DIM], [clip(pb.device.name + (extra ? ` . ${extra}` : ''), w - 6), DIM]]);
  }
  return lines;
}

function screenPlaying(scr, box, t, pb, color, canControl) {
  // columns per row for this image: cell shape x the image's own proportions
  // (video items can come with a 16:9 thumbnail instead of square art)
  const aspect = (metrics.lh / metrics.cw) * imageAspect(pb.track.art);
  const sideBySide = box.w >= 76 && box.h >= 14;
  if (sideBySide) {
    // art takes the full height; the text panel takes whatever width is left
    const gap = 4;
    const minText = 44;
    const artRows = Math.max(4, Math.min(box.h, Math.floor((box.w - minText - gap) / aspect)));
    const artCols = Math.round(artRows * aspect);
    const textW = Math.min(100, box.w - artCols - gap);
    // lyrics fill the rows the rest of the panel doesn't use
    const lyricRows = Math.max(2, Math.min(12, box.h - trackLines(pb, textW, t, 0, canControl).length - 1));
    const lines = trackLines(pb, textW, t, lyricRows, canControl);
    const x0 = box.x + Math.max(0, Math.floor((box.w - artCols - gap - textW) / 2));
    drawArt(scr, x0, box.y + Math.floor((box.h - artRows) / 2), artCols, artRows, pb.track.art, color, t);
    drawLines(scr, x0 + artCols + gap, box.y + Math.max(0, Math.floor((box.h - lines.length) / 2)), textW, lines);
  } else {
    const textW = Math.min(box.w, 100);
    const lines = trackLines(pb, textW, t, 3, canControl);
    let artRows = Math.min(box.h - lines.length - 1, Math.floor(box.w / aspect));
    if (artRows < 6) artRows = 0;
    const artCols = Math.min(box.w, Math.round(artRows * aspect));
    const total = (artRows ? artRows + 1 : 0) + lines.length;
    const y0 = box.y + Math.max(0, Math.floor((box.h - total) / 2));
    if (artRows) drawArt(scr, box.x + Math.floor((box.w - artCols) / 2), y0, artCols, artRows, pb.track.art, color, t);
    drawLines(scr, box.x + Math.floor((box.w - textW) / 2), y0 + (artRows ? artRows + 1 : 0), textW, lines);
  }
}

/* ---------- entry ---------- */

// Round screens (?round): everything goes in the largest square that fits inside the circle,
// measured in pixels because character cells are taller than they are wide.
function roundBox(W, H) {
  const d = Math.min(W * metrics.cw, H * metrics.lh);   // circle diameter in px
  const side = (d / Math.SQRT2) * 0.96;                  // inscribed square, a little margin
  const w = Math.min(W, Math.floor(side / metrics.cw));
  const h = Math.min(H, Math.floor(side / metrics.lh));
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - h) / 2), w, h };
}

export function render(state, t) {
  paper = !!state.paper;
  if (!metrics) measure();
  const W = Math.max(40, Math.floor((window.innerWidth - 1) / metrics.cw));
  const H = Math.max(20, Math.floor((window.innerHeight - 1) / metrics.lh));
  const scr = new Screen(W, H);
  // round screens: no rectangular border (its corners would be cut off), content inside the circle
  const box = state.round ? roundBox(W, H) : { x: 3, y: 2, w: W - 6, h: H - 4 };

  if (state.round) {
    if (state.error && (state.mode === 'playing' || state.mode === 'idle')) {
      scr.text(box.x, Math.min(H - 1, box.y + box.h), clip(state.error, box.w), ERR);
    }
  } else {
    const loggedIn = ['playing', 'idle', 'error'].includes(state.mode);
    const footLeft = [];
    const footRight = [];
    if (state.mode === 'playing') footLeft.push([state.color ? 'c: color' : 'c: mono', action('color', 'link')]);
    if (state.demo) footLeft.push(['demo mode', ACC]);
    if (state.error && state.mode !== 'error' && state.mode !== 'login') footLeft.push([clip(state.error, Math.max(8, W - 40)), ERR]);
    if (loggedIn && !state.demo) footRight.push(['logout', action('logout', 'link')]);
    frame(scr, footLeft, footRight);
  }

  switch (state.mode) {
    case 'setup': screenSetup(scr, box); break;
    case 'login': screenLogin(scr, box, t, state.error); break;
    case 'idle': screenIdle(scr, box, t, state.playback); break;
    case 'error': screenError(scr, box, t, state.error); break;
    case 'playing': screenPlaying(scr, box, t, state.playback, state.color, state.canControl); break;
    default: screenWithRecord(scr, box, t, true, [[['loading...', DIM]]]);
  }
  return scr.toRows();
}
