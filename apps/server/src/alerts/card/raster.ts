// SPDX-License-Identifier: AGPL-3.0-or-later

import { deflateSync, inflateSync } from 'node:zlib';
import { ALPHA, FACES } from './glyphs.ts';

/**
 * Just enough of a 2D canvas for the alert card, in plain TypeScript: anti-aliased
 * polylines and dots, a fading area, dashed rules, the Ulgen mark and text from the
 * pre-drawn glyphs, written out as PNG with node:zlib. No native module, no font files:
 * the server image stays as it is, and a card takes a few milliseconds.
 */

export type Rgb = readonly [number, number, number];
export type FaceName = keyof typeof FACES;

type Glyph = readonly [adv: number, x: number, y: number, w: number, h: number, offset: number];

let alpha: Buffer | undefined;
const masks = (): Buffer => (alpha ??= inflateSync(Buffer.from(ALPHA, 'base64')));

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export class Canvas {
  readonly width: number;
  readonly height: number;
  private readonly px: Uint8Array;

  constructor(width: number, height: number, background: Rgb) {
    this.width = width;
    this.height = height;
    this.px = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) this.px.set(background, i * 3);
  }

  /** Blends `color` into one pixel with coverage `a` (0..1). */
  blend(x: number, y: number, color: Rgb, a: number): void {
    if (a <= 0 || x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 3;
    const p = this.px;
    p[i] = p[i]! + (color[0] - p[i]!) * a;
    p[i + 1] = p[i + 1]! + (color[1] - p[i + 1]!) * a;
    p[i + 2] = p[i + 2]! + (color[2] - p[i + 2]!) * a;
  }

  rect(x: number, y: number, w: number, h: number, color: Rgb, a = 1): void {
    for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(this.height, Math.ceil(y + h)); yy++)
      for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(this.width, Math.ceil(x + w)); xx++) this.blend(xx, yy, color, a);
  }

  /** A 1 px horizontal rule at a fractional height, dashed if `dash` is given. */
  hline(x0: number, x1: number, y: number, color: Rgb, a: number, dash?: readonly [on: number, off: number]): void {
    const row = Math.floor(y);
    const f = y - row;
    for (let x = Math.round(x0); x < Math.round(x1); x++) {
      if (dash && (x - Math.round(x0)) % (dash[0] + dash[1]) >= dash[0]) continue;
      this.blend(x, row, color, a * (1 - f));
      this.blend(x, row + 1, color, a * f);
    }
  }

  /** A polyline `width` px wide: coverage is the max over segments, so joints don't double up. */
  polyline(points: readonly (readonly [number, number])[], width: number, color: Rgb, a = 1): void {
    if (points.length < 2) return;
    const half = width / 2;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const bx0 = Math.max(0, Math.floor(Math.min(...xs) - width - 1));
    const by0 = Math.max(0, Math.floor(Math.min(...ys) - width - 1));
    const bx1 = Math.min(this.width - 1, Math.ceil(Math.max(...xs) + width + 1));
    const by1 = Math.min(this.height - 1, Math.ceil(Math.max(...ys) + width + 1));
    const bw = bx1 - bx0 + 1;
    const cover = new Float32Array(bw * (by1 - by0 + 1));
    for (let s = 0; s < points.length - 1; s++) {
      const [ax, ay] = points[s]!;
      const [cx, cy] = points[s + 1]!;
      const dx = cx - ax;
      const dy = cy - ay;
      const len2 = dx * dx + dy * dy || 1;
      const x0 = Math.max(bx0, Math.floor(Math.min(ax, cx) - width - 1));
      const x1 = Math.min(bx1, Math.ceil(Math.max(ax, cx) + width + 1));
      const y0 = Math.max(by0, Math.floor(Math.min(ay, cy) - width - 1));
      const y1 = Math.min(by1, Math.ceil(Math.max(ay, cy) + width + 1));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const py = y + 0.5;
          const t = clamp01(((px - ax) * dx + (py - ay) * dy) / len2);
          const ex = px - (ax + t * dx);
          const ey = py - (ay + t * dy);
          const c = clamp01(half + 0.5 - Math.sqrt(ex * ex + ey * ey));
          const k = (y - by0) * bw + (x - bx0);
          if (c > cover[k]!) cover[k] = c;
        }
    }
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) this.blend(x, y, color, a * cover[(y - by0) * bw + (x - bx0)]!);
  }

  /** The area under a polyline down to `bottom`, from `top` alpha at the line to none. */
  area(points: readonly (readonly [number, number])[], bottom: number, color: Rgb, top: number): void {
    for (let s = 0; s < points.length - 1; s++) {
      const [ax, ay] = points[s]!;
      const [cx, cy] = points[s + 1]!;
      for (let x = Math.ceil(ax); x < Math.ceil(cx); x++) {
        const t = cx === ax ? 0 : (x + 0.5 - ax) / (cx - ax);
        const ly = ay + (cy - ay) * t;
        const span = bottom - ly;
        if (span <= 0) continue;
        const first = Math.floor(ly);
        for (let y = first; y < bottom; y++) {
          const edge = y === first ? 1 - (ly - first) : 1;
          this.blend(x, y, color, top * (1 - (y - ly) / span) * edge);
        }
      }
    }
  }

  /** A filled disc, anti-aliased. */
  disc(cx: number, cy: number, r: number, color: Rgb, a = 1): void {
    for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++)
      for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        this.blend(x, y, color, a * clamp01(r + 0.5 - d));
      }
  }

  /** The Ulgen mark (two offset half discs, the 32-unit logo) at `size` px, 4×4 supersampled. */
  mark(x: number, y: number, size: number, color: Rgb): void {
    const s = size / 32;
    const inside = (u: number, v: number): boolean =>
      (v <= 14.3 && (u - 17.6) ** 2 + (v - 14.3) ** 2 <= 144) || (v >= 17.7 && (u - 14.4) ** 2 + (v - 17.7) ** 2 <= 144);
    for (let py = Math.floor(y); py < Math.ceil(y + size); py++)
      for (let px = Math.floor(x); px < Math.ceil(x + size); px++) {
        let hit = 0;
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if (inside((px + (i + 0.5) / 4 - x) / s, (py + (j + 0.5) / 4 - y) / s)) hit++;
        this.blend(px, py, color, hit / 16);
      }
  }

  /** Width of `text` in a face, kerning and extra letter spacing included. */
  measure(face: FaceName, text: string, tracking = 0): number {
    const f = FACES[face];
    let w = 0;
    let prev = '';
    for (const ch of text) {
      const g = glyph(face, ch);
      w += g[0] + tracking + (prev ? kern(f.kern, prev + ch) : 0);
      prev = ch;
    }
    return text ? w - tracking : 0;
  }

  /** Draws `text` with its baseline at `y`; returns the pen's end. */
  text(face: FaceName, text: string, x: number, y: number, color: Rgb, opts: { tracking?: number; align?: 'left' | 'right'; alpha?: number } = {}): number {
    const f = FACES[face];
    const tracking = opts.tracking ?? 0;
    let pen = opts.align === 'right' ? x - this.measure(face, text, tracking) : x;
    const a = opts.alpha ?? 1;
    const data = masks();
    let prev = '';
    for (const ch of text) {
      if (prev) pen += kern(f.kern, prev + ch);
      const [adv, gx, gy, w, h, off] = glyph(face, ch);
      const ox = Math.round(pen + gx);
      const oy = Math.round(y + gy);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.blend(ox + i, oy + j, color, (a * data[off + j * w + i]!) / 255);
      pen += adv + tracking;
      prev = ch;
    }
    return pen - tracking;
  }

  /** `text` cut with an ellipsis to fit `max` px. */
  fit(face: FaceName, text: string, max: number): string {
    if (this.measure(face, text) <= max) return text;
    let t = text;
    while (t.length > 1 && this.measure(face, `${t}…`) > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }

  /** The canvas as a PNG (RGB, 8 bit, the Sub filter on every row). */
  png(): Buffer {
    const { width: w, height: h, px } = this;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
      const o = y * (w * 3 + 1);
      raw[o] = 1;
      for (let i = 0; i < w * 3; i++) raw[o + 1 + i] = (px[y * w * 3 + i]! - (i >= 3 ? px[y * w * 3 + i - 3]! : 0)) & 0xff;
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // truecolour
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
  }
}

function glyph(face: FaceName, ch: string): Glyph {
  const glyphs = FACES[face].glyphs as Readonly<Record<string, Glyph>>;
  return glyphs[ch] ?? glyphs['?'] ?? glyphs[' ']!;
}

const kern = (pairs: object, pair: string): number => (pairs as Readonly<Record<string, number>>)[pair] ?? 0;

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
