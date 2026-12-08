// Image -> ASCII conversion. Each cell is [char, r, g, b].
export const RAMP = ' .,:;-~=+*xo%#@';

const images = new Map();   // url -> { status: 'loading' | 'ok' | 'error', img }
const art = new Map();      // `${url}|${cols}x${rows}` -> { status, cells }
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

function trim(map, max) {
  while (map.size > max) map.delete(map.keys().next().value);
}

function loadImage(url) {
  let entry = images.get(url);
  if (!entry) {
    const img = new Image();
    entry = { status: 'loading', img };
    img.crossOrigin = 'anonymous';   // needed so the canvas isn't tainted
    img.onload = () => { entry.status = 'ok'; };
    img.onerror = () => { entry.status = 'error'; };
    img.src = url;
    images.set(url, entry);
    trim(images, 12);
  }
  return entry;
}

// width / height of the image once it has loaded; 1 until then
export function imageAspect(url) {
  if (!url) return 1;
  const { status, img } = loadImage(url);
  return status === 'ok' && img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
}

// invert: dense characters for dark pixels, for dark ink on a light background (e-paper mode)
export function asciiArt(url, cols, rows, invert = false) {
  const key = `${url}|${cols}x${rows}|${invert ? 'i' : ''}`;
  const cached = art.get(key);
  if (cached) return cached;

  const entry = loadImage(url);
  if (entry.status !== 'ok') return { status: entry.status };

  let result;
  try {
    canvas.width = cols;
    canvas.height = rows;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(entry.img, 0, 0, cols, rows);
    const data = ctx.getImageData(0, 0, cols, rows).data;
    const cells = [];
    for (let y = 0; y < rows; y++) {
      const row = [];
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        let lum = Math.pow((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, 0.9);
        if (invert) lum = 1 - lum;
        const ch = RAMP[Math.min(RAMP.length - 1, Math.round(lum * (RAMP.length - 1)))];
        row.push([ch, r, g, b]);
      }
      cells.push(row);
    }
    result = { status: 'ok', cells };
  } catch {
    result = { status: 'error' };   // canvas tainted by CORS
  }
  art.set(key, result);
  trim(art, 24);
  return result;
}
