// Draws the picture for a shared report link: a 1200 x 630 PNG with the hotel's name on it.
//
// It has no imports beyond the letter shapes in outlines.mjs. The usual libraries for this load code, a
// WebAssembly renderer and a font from other people's servers on every deploy, and can't read the font files
// this site uses. The card is only text on plain paper, so filling the letters ourselves is about a hundred
// lines, runs well inside an edge function's CPU limit, and is tested without a network (tests/share.test.mjs).

import { OUTLINES } from './outlines.mjs';

export const WIDTH = 1200;
export const HEIGHT = 630;

// The light theme's colours (src/styles/global.css). Each pen gets LEVELS steps from paper to full strength.
const PAPER = [245, 245, 247];
const PENS = { ink: [20, 21, 26], soft: [96, 97, 101], red: [200, 56, 63], iris: [91, 91, 214] };
const LEVELS = 64;

const ADVANCE = 0.57; // from one letter to the next, in ems: 0.6 for every letter in this font, less the site's tight spacing

/**
 * Text as the font can draw it, or null when it has letters the font doesn't cover (Japanese, Arabic, Cyrillic).
 * An accent the font lacks is dropped; so is an emoji.
 */
export function drawable(text) {
  let out = '';
  for (const ch of String(text).normalize('NFC')) {
    if (ch === ' ' || OUTLINES[600][ch]) { out += ch; continue; }
    const plain = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h' }[ch] ?? ch.normalize('NFKD').replace(/\p{M}/gu, '');
    if (plain && [...plain].every((c) => OUTLINES[600][c])) out += plain;
    else if (/[\p{L}\p{N}]/u.test(ch)) return null;
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/** Break text into lines of at most `max` letters, between words where it can. */
export function wrap(text, max) {
  const lines = [''];
  for (let word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && last.length + 1 + word.length <= max) { lines[lines.length - 1] = `${last} ${word}`; continue; }
    if (last) lines.push('');
    for (; word.length > max; word = word.slice(max)) lines.splice(-1, 1, word.slice(0, max), '');
    lines[lines.length - 1] = word;
  }
  return lines;
}

/** The largest size at which the name fits: one line, then two, then three, and only then smaller letters. */
export function fit(name, width) {
  const widest = Math.max(...name.split(' ').map((w) => w.length));
  // Letter size, and the most lines at that size. Two lines a little smaller beat a last line with one word on it.
  for (const [size, most] of [[112, 1], [96, 2], [84, 2], [72, 2], [62, 2], [58, 2], [62, 3], [54, 3], [47, 3], [42, 3]]) {
    const max = Math.floor(width / (size * ADVANCE));
    const lines = wrap(name, max);
    if (widest <= max && lines.length <= most) return { size, lines };
  }
  const max = Math.floor(width / (42 * ADVANCE));
  const lines = wrap(name, max);
  return { size: 42, lines: lines.length > 3 ? [...lines.slice(0, 2), `${lines[2].slice(0, max - 1).trim()}…`] : lines };
}

/** A letter's outline as closed rings of points. `q` is a curve, cut here into short straight lines. */
function rings(path, x, y, size) {
  const out = [];
  const scale = size / 1000;
  let px = 0, py = 0, ring;
  const put = (ux, uy) => ring.push(x + ux * scale, y - uy * scale);
  for (const [, move, rest] of path.matchAll(/([mlq])([^mlq]*)/g)) {
    const n = rest.match(/-?\d+/g).map(Number);
    if (move === 'm') out.push(ring = []);
    if (move !== 'q') { px += n[0]; py += n[1]; put(px, py); continue; }
    const cx = px + n[0], cy = py + n[1], ex = cx + n[2], ey = cy + n[3];
    const steps = Math.min(12, 2 + Math.ceil(size / 24));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
      put(a * px + b * cx + c * ex, a * py + b * cy + c * ey);
    }
    px = ex; py = ey;
  }
  return out;
}

/**
 * Fill closed rings of points with one pen, with smooth edges. Each edge is cut wherever it crosses a pixel's
 * side; a piece inside one pixel adds its height to everything on its right. The running total along a row is
 * then exactly how much of each pixel the shape covers.
 */
function fill(px, shape, pen) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const r of shape) for (let i = 0; i < r.length; i += 2) {
    left = Math.min(left, r[i]); right = Math.max(right, r[i]); top = Math.min(top, r[i + 1]); bottom = Math.max(bottom, r[i + 1]);
  }
  if (!(right > left && bottom > top)) return;
  left = Math.floor(left); top = Math.floor(top);
  const w = Math.ceil(right) - left + 2, h = Math.ceil(bottom) - top + 1;
  const cover = new Float32Array(w * h);
  for (const r of shape) for (let i = 0; i < r.length; i += 2) {
    const x0 = r[i] - left, y0 = r[i + 1] - top, dx = r[(i + 2) % r.length] - left - x0, dy = r[(i + 3) % r.length] - top - y0;
    if (dy === 0) continue;
    const cuts = [0, 1];
    for (let y = Math.floor(Math.min(y0, y0 + dy)) + 1; y < Math.max(y0, y0 + dy); y++) cuts.push((y - y0) / dy);
    for (let x = Math.floor(Math.min(x0, x0 + dx)) + 1; x < Math.max(x0, x0 + dx); x++) cuts.push((x - x0) / dx);
    cuts.sort((a, b) => a - b);
    for (let c = 1; c < cuts.length; c++) {
      const mid = (cuts[c - 1] + cuts[c]) / 2, height = dy * (cuts[c] - cuts[c - 1]);
      const x = x0 + dx * mid, col = Math.floor(x), at = Math.floor(y0 + dy * mid) * w + col;
      cover[at] += height * (1 - x + col);
      cover[at + 1] += height * (x - col);
    }
  }
  for (let y = Math.max(0, -top); y < h && top + y < HEIGHT; y++) {
    for (let x = 0, sum = 0; x < w && left + x < WIDTH; x++) {
      sum += cover[y * w + x];
      const level = Math.round(Math.min(1, Math.abs(sum)) * (LEVELS - 1));
      const at = (top + y) * WIDTH + left + x;
      if (left + x >= 0 && level > 0 && level >= px[at] % LEVELS) px[at] = pen * LEVELS + level;
    }
  }
}

/** One line of text with its baseline at y. */
function write(px, text, x, y, size, weight, pen) {
  [...text].forEach((ch, i) => { if (ch !== ' ') fill(px, rings(OUTLINES[weight][ch], x + i * size * ADVANCE, y, size), pen); });
}

/** A stroke of a pen, left to right: it leans up, presses in early and thins out as it lifts off. */
function stroke(px, x, y, length, press, pen) {
  const upper = [], lower = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const at = y - 9 * t + 5 * Math.sin(t * 4.4) - 1.1 * Math.sin(t * 11);
    const half = 0.7 + press * Math.sin(Math.PI * t ** 0.55) ** 0.8;
    upper.push(x + length * t, at - half);
    lower.unshift(x + length * t, at + half);
  }
  fill(px, [[...upper, ...lower]], pen);
}

/** The card for one hotel, as PNG bytes. Null when its name can't be drawn in the site's font. */
export function card({ hotel, city = '', state = '' }) {
  const name = drawable(hotel);
  if (!name) return null;
  const place = [city, state].map((x) => drawable(x)).filter(Boolean).join(', ');
  const [ink, soft, red, iris] = Object.keys(PENS).keys();
  const px = new Uint8Array(WIDTH * HEIGHT);
  const LEFT = 84, width = WIDTH - 2 * LEFT;

  // The mark, as in the site's header.
  write(px, 'hotelgrader', LEFT, 104, 36, 600, ink);
  fill(px, [[LEFT + 231, 75, LEFT + 250, 75, LEFT + 250, 111, LEFT + 231, 111]], iris);

  // What the card is, the name, two strokes of the pen under it, the place. Centred in the space below the mark.
  const { size, lines } = fit(name, width);
  const step = Math.round(size * 1.12), first = Math.round(50 + size * 0.7), under = Math.round(18 + size * 0.24);
  const block = 28 + first + (lines.length - 1) * step + under + (place ? 80 : 24);
  let y = Math.round(140 + (HEIGHT - 140 - 56 - block) / 2) + 28;
  write(px, 'Report card', LEFT, y, 38, 400, soft);
  y += first;
  lines.forEach((line, i) => write(px, line, LEFT - size * 0.04, y + i * step, size, 600, ink));
  y += (lines.length - 1) * step + under;
  const length = Math.min(width, Math.max(300, lines.at(-1).length * size * ADVANCE));
  stroke(px, LEFT, y, length, 3.6, red);
  stroke(px, LEFT + length * 0.05, y + 19, length * 0.4, 2.6, red);
  if (place) write(px, wrap(place, 50)[0], LEFT, y + 78, 34, 400, soft);

  return png(px);
}

// ---- the PNG file ----

const palette = () => Object.values(PENS).flatMap((pen) => Array.from({ length: LEVELS }, (_, i) => PAPER.map((p, c) => Math.round(p + (pen[c] - p) * i / (LEVELS - 1))))).flat();

/** One byte a pixel, each a number in the palette. */
function png(px) {
  const rows = new Uint8Array((WIDTH + 1) * HEIGHT); // each row starts with a filter byte, 0 for none
  for (let y = 0; y < HEIGHT; y++) rows.set(px.subarray(y * WIDTH, (y + 1) * WIDTH), y * (WIDTH + 1) + 1);
  const four = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (type, data) => {
    const body = [...type].map((c) => c.charCodeAt(0)).concat(data);
    let crc = -1;
    for (const b of body) { crc ^= b; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0); }
    return [...four(data.length), ...body, ...four(~crc)];
  };
  return new Uint8Array([
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
    ...chunk('IHDR', [...four(WIDTH), ...four(HEIGHT), 8, 3, 0, 0, 0]),
    ...chunk('PLTE', palette()),
    ...chunk('IDAT', squeeze(rows, WIDTH + 1)),
    ...chunk('IEND', []),
  ]);
}

/**
 * zlib compression, the small part of it a flat picture needs: the standard code table, and repeats of either
 * the byte before or the row above. A card comes out at 30 to 60 KB from 756 KB.
 */
function squeeze(data, row) {
  const out = [0x78, 0x01];
  let hold = 0, held = 0;
  const bits = (value, n) => { hold |= value << held; held += n; while (held >= 8) { out.push(hold & 255); hold >>>= 8; held -= 8; } };
  const code = (value, n) => { for (let i = n - 1; i >= 0; i--) bits((value >> i) & 1, 1); }; // codes go in high bit first
  const symbol = (s) => (s < 144 ? code(0x30 + s, 8) : s < 256 ? code(0x190 + s - 144, 9) : s < 280 ? code(s - 256, 7) : code(0xC0 + s - 280, 8));
  const same = (at, back) => { let n = 0; while (n < 258 && at + n < data.length && data[at + n] === data[at + n - back]) n++; return n; };

  bits(1, 1); bits(1, 2); // one block, standard codes
  for (let at = 0; at < data.length;) {
    const across = at > 0 ? same(at, 1) : 0;
    const down = at >= row && across < 258 ? same(at, row) : 0;
    const n = Math.max(across, down);
    if (n < 4) { symbol(data[at++]); continue; }
    if (n === 258) symbol(285);
    else if (n < 11) symbol(254 + n);
    else { const extra = 29 - Math.clz32(n - 3); symbol(257 + extra * 4 + ((n - 3) >> extra)); bits((n - 3) & ((1 << extra) - 1), extra); }
    if (across >= down) code(0, 5);
    else { const extra = 30 - Math.clz32(row - 1); code(extra * 2 + ((row - 1) >> extra), 5); bits((row - 1) & ((1 << extra) - 1), extra); }
    at += n;
  }
  symbol(256);
  bits(0, 7); // fill the last byte
  // The checksum. Taking the remainder once every 1800 bytes, not every byte, halves the time a card takes.
  let a = 1, b = 0;
  for (let at = 0; at < data.length; a %= 65521, b %= 65521) {
    for (const stop = Math.min(at + 1800, data.length); at < stop; at++) { a += data[at]; b += a; }
  }
  return [...out, b >> 8, b & 255, a >> 8, a & 255];
}
