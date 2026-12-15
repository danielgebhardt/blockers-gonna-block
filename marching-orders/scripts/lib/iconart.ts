/**
 * The app icon, drawn from simple shapes (an ant marching past a crumb on
 * the lawn) and rasterised with a tiny supersampling rasteriser and PNG
 * encoder, so no image files are committed.
 */
import { deflateSync } from 'node:zlib';

export const BG = '#5E9F45';
const INK = '#2E1E15';

type Shape =
  | { k: 'rrect'; x: number; y: number; w: number; h: number; r: number; fill: string }
  | { k: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rot?: number; fill: string }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; fill: string };

// 100 x 100 viewport
const ant = (cx: number, cy: number, s: number, rot: number, body: string, dark: string): Shape[] => {
  const c = Math.cos(rot);
  const sn = Math.sin(rot);
  const P = (x: number, y: number) => [cx + (x * c - y * sn) * s, cy + (x * sn + y * c) * s] as const;
  const out: Shape[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number, w: number) => {
    const [a, b] = P(x1, y1);
    const [d, e] = P(x2, y2);
    out.push({ k: 'line', x1: a, y1: b, x2: d, y2: e, w: w * s, fill: INK });
  };
  // legs: base -> knee -> foot
  for (const side of [-1, 1])
    for (let i = 0; i < 3; i++) {
      const bx = 0.02 + (i - 1) * 0.05;
      const kx = bx + (i - 1) * 0.16;
      line(bx, side * 0.04, kx, side * 0.19, 0.05);
      line(kx, side * 0.19, kx + (i - 1) * 0.1, side * 0.31, 0.05);
    }
  for (const side of [-1, 1]) {
    line(0.32, side * 0.05, 0.44, side * 0.13, 0.04);
    line(0.44, side * 0.13, 0.5, side * 0.21, 0.04);
  }
  const blob = (bx: number, rx: number, ry: number, fill: string) => {
    const [x, y] = P(bx, 0);
    out.push({ k: 'ellipse', cx: x, cy: y, rx: (rx + 0.035) * s, ry: (ry + 0.035) * s, rot, fill: INK });
    out.push({ k: 'ellipse', cx: x, cy: y, rx: rx * s, ry: ry * s, rot, fill });
  };
  blob(-0.24, 0.25, 0.21, body);
  blob(0.05, 0.11, 0.085, dark);
  blob(0.25, 0.11, 0.115, body);
  const [hx, hy] = P(-0.3, -0.1);
  out.push({ k: 'ellipse', cx: hx, cy: hy, rx: 0.09 * s, ry: 0.045 * s, rot: rot - 0.3, fill: '#FF9C96' });
  for (const side of [-1, 1]) {
    const [ex, ey] = P(0.29, side * 0.055);
    out.push({ k: 'ellipse', cx: ex, cy: ey, rx: 0.04 * s, ry: 0.04 * s, fill: '#FFFFFF' });
    const [px, py] = P(0.305, side * 0.055);
    out.push({ k: 'ellipse', cx: px, cy: py, rx: 0.022 * s, ry: 0.022 * s, fill: INK });
  }
  return out;
};

const cube = (x: number, y: number, s: number, base: string, dark: string, light: string): Shape[] => [
  { k: 'rrect', x, y: y + s * 0.06, w: s, h: s * 0.96, r: s * 0.22, fill: dark },
  { k: 'rrect', x, y, w: s, h: s * 0.88, r: s * 0.22, fill: base },
  { k: 'rrect', x: x + s * 0.16, y: y + s * 0.12, w: s * 0.34, h: s * 0.16, r: s * 0.08, fill: light },
];

export const fg: Shape[] = [
  // the trail and a corner of the gingham plate
  { k: 'rrect', x: 8, y: 8, w: 84, h: 84, r: 16, fill: '#D9B47C' },
  { k: 'rrect', x: 20, y: 20, w: 60, h: 60, r: 8, fill: '#F4F8FC' },
  ...cube(26, 26, 15, '#FFD23F', '#C79A12', '#FFF08A'),
  ...cube(42.5, 26, 15, '#E5383B', '#A3191F', '#FF7A73'),
  ...cube(26, 42.5, 15, '#3A86FF', '#1D4FB3', '#86B7FF'),
  ...cube(59, 26, 15, '#4CBF56', '#23812E', '#8BE58F'),
  ...cube(26, 59, 15, '#FF8FC7', '#C9508C', '#FFC4E2'),
  ...ant(60, 62, 52, -Math.PI / 4, '#E5383B', '#A3191F'),
];

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

function inside(s: Shape, x: number, y: number): boolean {
  if (s.k === 'rrect') {
    const hx = s.w / 2;
    const hy = s.h / 2;
    const qx = Math.abs(x - (s.x + hx)) - (hx - s.r);
    const qy = Math.abs(y - (s.y + hy)) - (hy - s.r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - s.r <= 0;
  }
  if (s.k === 'ellipse') {
    const r = s.rot ?? 0;
    const dx = x - s.cx;
    const dy = y - s.cy;
    const u = dx * Math.cos(r) + dy * Math.sin(r);
    const v = -dx * Math.sin(r) + dy * Math.cos(r);
    return (u * u) / (s.rx * s.rx) + (v * v) / (s.ry * s.ry) <= 1;
  }
  const vx = s.x2 - s.x1;
  const vy = s.y2 - s.y1;
  const t = Math.max(0, Math.min(1, ((x - s.x1) * vx + (y - s.y1) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(x - (s.x1 + vx * t), y - (s.y1 + vy * t)) <= s.w / 2;
}

/** Rasterise into RGB; `fill` is how much of the side the 100-unit art spans. */
function raster(size: number, fill: number): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  const bg = hex(BG);
  const cols = fg.map((s) => hex(s.fill));
  const scale = (size * fill) / 100;
  const off = (size - size * fill) / 2;
  const N = 3;
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < N; sy++)
        for (let sx = 0; sx < N; sx++) {
          const x = (px + (sx + 0.5) / N - off) / scale;
          const y = (py + (sy + 0.5) / N - off) / scale;
          let c = bg;
          for (let i = fg.length - 1; i >= 0; i--)
            if (inside(fg[i], x, y)) {
              c = cols[i];
              break;
            }
          acc[0] += c[0];
          acc[1] += c[1];
          acc[2] += c[2];
        }
      const o = (py * size + px) * 3;
      for (let k = 0; k < 3; k++) out[o + k] = Math.round(acc[k] / (N * N));
    }
  return out;
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(rgb: Uint8Array, size: number): Buffer {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    raw.set(rgb.subarray(y * size * 3, (y + 1) * size * 3), y * (size * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

const cache = new Map<string, Buffer>();
/** Opaque square icon; iOS and browsers round the corners themselves. 0.8 keeps a maskable icon in its safe zone. */
export function squareIcon(size: number, fill = 1): Buffer {
  const k = `${size}:${fill}`;
  if (!cache.has(k)) cache.set(k, png(raster(size, fill), size));
  return cache.get(k)!;
}
