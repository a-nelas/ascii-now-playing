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
  if (box.r) return screenWithRecordRound(scr, box, t, spinning, lines);   // a circle, not a box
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

function screenIdle(scr, box, t, pb, error) {
  const lines = [
    [[pb?.kind === 'ad' ? 'an ad is playing' : 'nothing playing', HI]],
    [['press play on spotify, this page checks every few seconds', DIM]],
  ];
  if (pb?.device?.name) lines.push([], [['device: ', DIM], [clip(pb.device.name, box.w - 8), null]]);
  if (error) lines.push([], [[clip(error, box.w), ERR]]);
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
function controlButtons(pb, canControl) {
  if (!canControl) return [['[ enable controls ]', action('login')]];
  const d = pb.disallows ?? {};
  const toggleOff = pb.isPlaying ? d.pausing : d.resuming;
  return [
    ['[ prev ]', d.skipping_prev ? DIM : action('prev')],
    ['  ', null],
    [pb.isPlaying ? '[ pause ]' : '[ play ]', toggleOff ? DIM : action('toggle')],
    ['  ', null],
    ['[ next ]', d.skipping_next ? DIM : action('next')],
  ];
}

// "[=====>-----]": the bar itself is the seek target (app.js maps the click position to a time)
function progressBar(pb, w, progress, canControl) {
  const ratio = pb.track.duration ? progress / pb.track.duration : 0;
  const inner = Math.max(1, w - 2);
  const filled = Math.min(inner - 1, Math.floor(ratio * inner));
  const bar = '='.repeat(filled) + '>' + '-'.repeat(Math.max(0, inner - filled - 1));
  return [['[', DIM], [bar, canControl && !pb.disallows?.seeking
    ? action('seek', pb.isPlaying ? 'seek acc' : 'seek dim')
    : (pb.isPlaying ? ACC : DIM)], [']', DIM]];
}

function timeLine(pb, w, cur, tot, canControl) {
  const buttons = controlButtons(pb, canControl);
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
    progressBar(pb, w, progress, canControl),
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

/* ---------- round screens (?round) ---------- */

// The visible circle, in pixels (cells are taller than they are wide, so the maths is done in px).
// top/bottom limit which rows content may use (classic reserves rows for its ring).
function circle(W, H, inset = 0) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const r = (Math.min(vw, vh) / 2) * 0.97 - inset;
  // w: the widest row, for code that clips before knowing which row a line lands on
  return { W, cx: vw / 2, cy: vh / 2, r, top: 0, bottom: H - 1, w: Math.min(W, Math.floor((2 * r) / metrics.cw)) };
}

// The cells of row y that lie wholly inside the circle: { x, w }.
function span(C, y) {
  if (y < C.top || y > C.bottom) return { x: 0, w: 0 };
  const dy = Math.max(Math.abs(y * metrics.lh - C.cy), Math.abs((y + 1) * metrics.lh - C.cy));
  if (dy >= C.r) return { x: 0, w: 0 };
  const half = Math.sqrt(C.r * C.r - dy * dy);
  const x = Math.max(0, Math.ceil((C.cx - half) / metrics.cw));
  const end = Math.min(C.W, Math.floor((C.cx + half) / metrics.cw));
  return { x, w: Math.max(0, end - x) };
}

// Cut a segment list down to w columns.
function clipSegs(segments, w) {
  const out = [];
  let used = 0;
  for (const [t, s] of segments) {
    const tw = strWidth(t);
    if (used + tw <= w) { out.push([t, s]); used += tw; continue; }
    if (w - used > 0) out.push([clip(t, w - used), s]);
    break;
  }
  return out;
}

function putCentered(scr, C, y, segments) {
  const { x, w } = span(C, y);
  if (w <= 0) return;
  const segs = clipSegs(segments, w);
  scr.segs(x + Math.floor((w - segWidth(segs)) / 2), y, segs);
}

// The row the circle's centre falls on, as a fraction.
const centerRow = (C) => C.cy / metrics.lh - 0.5;

// Now playing on a round screen: the art in the middle (the widest part of the circle),
// status/title/artist above it, bar/buttons/lyrics below. Every row is centered and only as wide
// as the circle is at that height. The art shrinks until everything fits.
function screenPlayingRound(scr, C, t, pb, color, canControl, error) {
  const { track } = pb;
  const progress = progressNow(pb);
  const aspect = (metrics.lh / metrics.cw) * imageAspect(track.art);
  const canSeek = canControl && !pb.disallows?.seeking;
  const status = pb.isPlaying
    ? [['>> NOW PLAYING  ', ACC], [eqBar(8, t, true), ACC]]
    : [['|| PAUSED  ', DIM], [eqBar(8, t, false), DIM]];
  const buttons = controlButtons(pb, canControl);

  // slots: what goes on each row, top to bottom; 'art' takes artRows rows
  const slotsFor = (titleRows, artRows, lyricRows) => [
    'status', 'gap', ...Array(titleRows).fill('title'), 'artist', 'gap',
    ...(artRows ? ['art', 'gap'] : []),
    'bar', 'time', 'gap', ...Array(lyricRows).fill('lyric'), ...(error ? ['error'] : []),
  ];
  const need = { status: segWidth(status), title: 12, artist: 10, bar: 12, time: segWidth(buttons), lyric: 16, error: 12, gap: 0 };

  // returns the row of each slot, or null when something doesn't fit
  function place(titleRows, artRows, lyricRows) {
    const slots = slotsFor(titleRows, artRows, lyricRows);
    const total = slots.length + (artRows ? artRows - 1 : 0);
    const y0 = Math.round(centerRow(C) - (total - 1) / 2);
    if (y0 < C.top || y0 + total - 1 > C.bottom) return null;
    const rows = [];
    let y = y0;
    for (const s of slots) {
      if (s === 'art') {
        const cols = Math.round(artRows * aspect);
        const ax = Math.round(C.cx / metrics.cw - cols / 2);
        for (const yy of [y, y + artRows - 1]) {
          const sp = span(C, yy);
          if (ax < sp.x || ax + cols > sp.x + sp.w) return null;
        }
        rows.push({ s, y, x: ax, cols, rows: artRows });
        y += artRows;
        continue;
      }
      if (span(C, y).w < need[s]) return null;
      rows.push({ s, y });
      y++;
    }
    return rows;
  }

  // the title takes a second row only when it doesn't fit on one
  const titleRowsAt = (rows) => {
    const r = rows.find((p) => p.s === 'title');
    return strWidth(clean(track.title)) > span(C, r.y).w ? 2 : 1;
  };
  // a title too long for one row gets two, even if that costs the art a row
  const tryPlace = (artRows, lyricRows) => {
    const one = place(1, artRows, lyricRows);
    if (one && titleRowsAt(one) === 1) return { rows: one, artRows, lyricRows };
    const two = place(2, artRows, lyricRows);
    if (two) return { rows: two, artRows, lyricRows };
    return one && artRows === 0 ? { rows: one, artRows, lyricRows } : null;   // last resort: clipped title
  };
  // biggest art first (art smaller than 6 rows isn't worth drawing); keep 3 lyric rows if possible
  const artSizes = [];
  for (let a = C.bottom - C.top; a >= 6; a--) artSizes.push(a);
  artSizes.push(0);
  let best = null;
  for (const lyricRows of [3, 2, 1]) {
    for (const a of artSizes) if ((best = tryPlace(a, lyricRows))) break;
    if (best) break;
  }
  // a fourth lyric row when the same art still fits with it
  if (best?.lyricRows === 3) best = tryPlace(best.artRows, 4) ?? best;
  // tiny screen: no art, rows from the top, everything clipped
  const layout = best?.rows ?? slotsFor(1, 0, 1).map((s, i) => ({ s, y: C.top + i }));

  // draw
  const titleStyle = track.url ? link(track.url) : HI;
  const titleYs = layout.filter((p) => p.s === 'title').map((p) => p.y);
  const titleW = Math.min(...titleYs.map((y) => span(C, y).w));
  const titleLines = wrap(track.title, titleW, titleYs.length);
  const lyricYs = layout.filter((p) => p.s === 'lyric').map((p) => p.y);
  const lyricRowsOut = roundLyrics(getLyrics(track), progress, lyricYs.map((y) => span(C, y).w), canSeek);
  let ti = 0, li = 0;
  for (const p of layout) {
    const { w } = span(C, p.y);
    switch (p.s) {
      case 'status': putCentered(scr, C, p.y, status); break;
      case 'title': putCentered(scr, C, p.y, [[titleLines[ti++] ?? '', titleStyle]]); break;
      case 'artist': putCentered(scr, C, p.y, linkedList(track.artists, track.artistUrls, w)); break;
      case 'art': drawArt(scr, p.x, p.y, p.cols, p.rows, track.art, color, t); break;
      case 'bar': putCentered(scr, C, p.y, progressBar(pb, Math.min(w - 2, 72), progress, canControl)); break;
      case 'time': {
        const cur = fmtTime(progress), tot = fmtTime(track.duration);
        const tw = Math.min(w - 2, 72);
        // too narrow for the times as well: buttons only
        putCentered(scr, C, p.y, tw >= segWidth(buttons) + cur.length + tot.length + 4
          ? timeLine(pb, tw, cur, tot, canControl) : buttons);
        break;
      }
      case 'lyric': putCentered(scr, C, p.y, lyricRowsOut[li++] ?? []); break;
      case 'error': putCentered(scr, C, p.y, [[clip(error, w), ERR]]); break;
    }
  }
}

// Lyrics for round screens: previous line (dim), the current line (wrapped, up to 2 rows), then
// what comes next. widths[i] is how wide row i is. Returns one segment list per row.
function roundLyrics(lyr, progress, widths, canSeek) {
  const n = widths.length;
  const rows = [];
  if (lyr.status !== 'synced') {
    const msg = { loading: 'loading lyrics...', instrumental: '~ instrumental ~', plain: 'no synced lyrics' }[lyr.status]
      ?? 'no lyrics found';
    return [[[msg, DIM]]];
  }
  const { lines } = lyr;
  const i = currentIndex(lines, progress);
  const textStyle = (k) => (canSeek ? lyricLink(lines[k].time, k === i) : k === i ? HI : DIM);
  if (n >= 3 && i > 0) rows.push([[lines[i - 1].text, textStyle(i - 1)]]);
  for (let k = Math.max(0, i); k < lines.length && rows.length < n; k++) {
    const w = widths[rows.length];
    const parts = k === i ? wrap(lines[k].text, w, Math.min(2, n - rows.length)) : [clip(lines[k].text, w)];
    for (const text of parts) if (rows.length < n) rows.push([[text, textStyle(k)]]);
  }
  return rows;
}

// Record + centered lines (login, idle, error, loading) on a round screen. Plain single-text
// lines wrap to their row; the record shrinks until everything fits inside the circle.
function screenWithRecordRound(scr, C, t, spinning, lines) {
  const plain = (l) => l.length === 1 && !l[0][1]?.open?.startsWith('<a');
  for (let R = 12; R >= 0; R--) {
    const recordH = R >= 3 ? R * 2 + 1 : 0;
    if (R && !recordH) continue;
    // lay the lines out top-down, wrapping as we go; retry if the wrap count changes the centering
    let extra = 0;
    for (let pass = 0; pass < 3; pass++) {
      const total = recordH + (recordH ? 2 : 0) + lines.length + extra;
      const y0 = Math.max(C.top, Math.round(centerRow(C) - (total - 1) / 2));
      const out = [];
      let y = y0 + recordH + (recordH ? 2 : 0);
      let ok = y0 + total - 1 <= C.bottom;
      for (const l of lines) {
        const { w } = span(C, y);
        if (plain(l) && strWidth(clean(l[0][0])) > w && w >= 8) {
          for (const text of wrap(l[0][0], w, 2)) out.push([y++, [[text, l[0][1]]]]);
        } else {
          if (segWidth(l) > w) ok = false;
          out.push([y++, l]);
        }
      }
      const got = out.length - lines.length;
      if (got !== extra) { extra = got; continue; }
      if (recordH) {
        const cyPx = (y0 + R + 0.5) * metrics.lh;
        if (Math.abs(cyPx - C.cy) + R * metrics.lh > C.r) ok = false;
      }
      if (ok || R === 0) {
        if (recordH) drawRecord(scr, Math.floor(C.cx / metrics.cw), y0 + R, R, t, spinning);
        for (const [yy, l] of out) putCentered(scr, C, yy, l);
        return;
      }
      break;
    }
  }
}

// Classic on a round screen: a dotted ring on the circle's edge, the clock and header at the top
// inside it, footer buttons at the bottom. Returns the circle the content goes in.
function ringFrame(scr, W, H, footerLeft, footerRight) {
  const outer = circle(W, H);
  const spans = Array.from({ length: H }, (_, y) => span(outer, y));
  const rows = spans.map((s, y) => (s.w > 0 ? y : -1)).filter((y) => y >= 0);
  const top = rows[0], bottom = rows[rows.length - 1];
  const mid = centerRow(outer);
  for (const y of rows) {
    const s = spans[y];
    const n = spans[y < mid ? y - 1 : y + 1] ?? { x: 0, w: 0 };   // the neighbour nearer the edge
    if (n.w <= 0) { for (let x = s.x; x < s.x + s.w; x++) scr.put(x, y, '.', DIM); continue; }
    // the edge cells, plus a run joining them to the neighbour's edge so the ring has no gaps
    for (let x = s.x; x < Math.max(s.x + 1, n.x); x++) scr.put(x, y, '.', DIM);
    for (let x = Math.min(s.x + s.w - 1, n.x + n.w); x < s.x + s.w; x++) scr.put(x, y, '.', DIM);
  }

  const inner = circle(W, H, metrics.cw * 2);
  const fits = (y, w) => span(inner, y).w >= w;
  const now = new Date();
  const clock = [['[ ', DIM], [`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, HI], [' ]', DIM]];
  const header = [['ascii://', DIM], ['now-playing', ACC]];
  let y = top + 1;
  while (y < mid && !fits(y, segWidth(clock))) y++;
  putCentered(scr, inner, y, clock);
  y++;
  while (y < mid && !fits(y, segWidth(header))) y++;
  putCentered(scr, inner, y, header);
  const contentTop = y + 2;

  // footer: "[ a ] [ b ]" on the lowest row it fits; if none does, logout alone
  const item = ([label, st]) => [['[ ', DIM], [label, st], [' ]', DIM]];
  const join = (items) => items.flatMap((it, i) => [...(i ? [[' ', null]] : []), ...item(it)]);
  let footY = bottom - 1, foot = null;
  for (const items of [[...footerLeft, ...footerRight], footerRight]) {
    const segs = join(items);
    for (let fy = bottom - 1; fy >= bottom - 3 && !foot; fy--) {
      if (segWidth(segs) <= span(inner, fy).w) { foot = segs; footY = fy; }
    }
    if (foot) break;
  }
  if (foot?.length) putCentered(scr, inner, footY, foot);
  inner.top = contentTop;
  inner.bottom = (foot?.length ? footY : bottom) - 2;
  return inner;
}

/* ---------- entry ---------- */

// Round screens: the setup list goes in the largest square that fits inside the circle.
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
  const loggedIn = ['playing', 'idle', 'error'].includes(state.mode);
  const footLeft = [];
  const footRight = [];
  if (state.mode === 'playing') footLeft.push([state.color ? 'c: color' : 'c: mono', action('color', 'link')]);
  if (state.demo) footLeft.push(['demo mode', ACC]);
  // a failed poll while a track is showing goes in the footer
  if (state.error && state.mode !== 'error' && state.mode !== 'login') footLeft.push([clip(state.error, Math.max(8, W - 40)), ERR]);
  if (loggedIn && !state.demo) footRight.push(['logout', action('logout', 'link')]);

  if (state.round) {
    // a round border instead of the rectangle (its corners would be cut off); content inside it.
    // A poll error goes under the content instead of in the (narrow) footer.
    const pollError = state.error && (state.mode === 'playing' || state.mode === 'idle') ? state.error : null;
    const C = ringFrame(scr, W, H, footLeft.filter(([, st]) => st !== ERR), footRight);
    switch (state.mode) {
      case 'setup': screenSetup(scr, roundBox(W, H)); break;
      case 'login': screenLogin(scr, C, t, state.error); break;
      case 'idle': screenIdle(scr, C, t, state.playback, pollError); break;
      case 'error': screenError(scr, C, t, state.error); break;
      case 'playing': screenPlayingRound(scr, C, t, state.playback, state.color, state.canControl, pollError); break;
      default: screenWithRecord(scr, C, t, true, [[['loading...', DIM]]]);
    }
    return scr.toRows();
  }

  const box = { x: 3, y: 2, w: W - 6, h: H - 4 };
  frame(scr, footLeft, footRight);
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
