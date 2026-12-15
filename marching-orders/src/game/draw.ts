/** Everything is drawn with canvas paths: no image files. */
import { CRUMBS, type Crumb } from '../core/palette';

export type Ctx = CanvasRenderingContext2D;

export const INK = '#2E1E15';
const HIDDEN: Crumb = { key: '?', name: 'mystery', base: '#9C9184', dark: '#5F574E', light: '#C9C0B4' };

export const crumb = (c: number, hidden = false): Crumb => (hidden ? HIDDEN : CRUMBS[c]);

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
let symbols = false;
/** Draw a shape on every crumb and ant, so colours don't rely on hue alone. */
export const setSymbols = (on: boolean) => (symbols = on);

/** One shape per crumb colour, centred on (x, y), about 2r across. */
export function glyph(ctx: Ctx, c: Crumb, x: number, y: number, r: number, fill: string) {
  const i = CRUMBS.indexOf(c);
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = fill;
  ctx.strokeStyle = fill;
  ctx.lineWidth = Math.max(1.5, r * 0.45);
  ctx.lineCap = 'round';
  ctx.beginPath();
  const poly = (n: number, rot: number, rr = r) => {
    for (let k = 0; k < n; k++) {
      const a = rot + (k / n) * Math.PI * 2;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
  };
  switch (i) {
    case 0: ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2); ctx.fill(); break; // red: dot
    case 1: poly(3, -Math.PI / 2, r * 1.05); ctx.fill(); break; // orange: triangle
    case 2: // yellow: star
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k / 10) * Math.PI * 2;
        const rr = k % 2 ? r * 0.45 : r * 1.1;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      break;
    case 3: poly(4, 0, r * 1.05); ctx.fill(); break; // green: diamond
    case 4: ctx.rect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6); ctx.fill(); break; // blue: square
    case 5: ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke(); break; // purple: plus
    case 6: ctx.arc(0, 0, r * 0.75, 0, Math.PI * 2); ctx.stroke(); break; // pink: ring
    case 7: ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.stroke(); break; // cream: bar
    case 8: ctx.moveTo(-r * 0.8, -r * 0.8); ctx.lineTo(r * 0.8, r * 0.8); ctx.moveTo(r * 0.8, -r * 0.8); ctx.lineTo(-r * 0.8, r * 0.8); ctx.stroke(); break; // brown: cross
    case 9: poly(6, 0, r); ctx.fill(); break; // charcoal: hexagon
  }
  ctx.restore();
}

export const textOn = (c: Crumb) => (lum(c.base) > 0.62 ? INK : '#FFFFFF');

export function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A crumb: a little sugar cube with a highlight and a darker base. */
export function drawCrumb(ctx: Ctx, x: number, y: number, s: number, c: Crumb, scale = 1) {
  const pad = s * 0.06;
  const w = (s - pad * 2) * scale;
  const cx = x + s / 2;
  const cy = y + s / 2;
  const x0 = cx - w / 2;
  const y0 = cy - w / 2;
  const r = w * 0.22;
  ctx.fillStyle = c.dark;
  rrect(ctx, x0, y0 + w * 0.06, w, w * 0.96, r);
  ctx.fill();
  ctx.fillStyle = c.base;
  rrect(ctx, x0, y0, w, w * 0.88, r);
  ctx.fill();
  ctx.fillStyle = c.light;
  ctx.globalAlpha *= 0.85;
  rrect(ctx, x0 + w * 0.16, y0 + w * 0.12, w * 0.34, w * 0.16, w * 0.08);
  ctx.fill();
  ctx.globalAlpha /= 0.85;
  if (symbols && w >= 9) glyph(ctx, c, cx, y0 + w * 0.48, w * 0.2, c.dark);
}

/**
 * An ant seen from above, pointing along `angle`, `len` pixels long.
 * `phase` drives the legs (tripod gait). The number is drawn upright.
 */
export function drawAnt(
  ctx: Ctx,
  x: number,
  y: number,
  angle: number,
  len: number,
  c: Crumb,
  phase: number,
  label?: string,
  opts: { glow?: string; squash?: number } = {},
) {
  const L = len;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (opts.squash) ctx.scale(1 + opts.squash, 1 - opts.squash);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // shadow
  ctx.fillStyle = 'rgba(30,20,10,0.22)';
  ctx.beginPath();
  ctx.ellipse(-0.04 * L, 0.07 * L, 0.5 * L, 0.2 * L, 0, 0, Math.PI * 2);
  ctx.fill();
  // legs
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.4, 0.05 * L);
  const swing = Math.sin(phase) * 0.35;
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) {
      const sgn = (i % 2 === 0 ? 1 : -1) * side;
      const a = (i - 1) * 0.75 + swing * sgn;
      const bx = 0.02 * L + (i - 1) * 0.05 * L;
      const kx = bx + Math.sin(a) * 0.2 * L;
      const ky = side * (0.18 * L);
      const fx = kx + Math.sin(a) * 0.1 * L + (i - 1) * 0.06 * L;
      const fy = side * 0.3 * L;
      ctx.beginPath();
      ctx.moveTo(bx, side * 0.04 * L);
      ctx.lineTo(kx, ky);
      ctx.lineTo(fx, fy);
      ctx.stroke();
    }
  }
  // antennae
  ctx.lineWidth = Math.max(1.2, 0.04 * L);
  const wig = Math.sin(phase * 0.7) * 0.05 * L;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0.32 * L, side * 0.05 * L);
    ctx.quadraticCurveTo(0.45 * L, side * 0.12 * L + wig, 0.5 * L, side * 0.2 * L);
    ctx.stroke();
  }
  const blob = (bx: number, rx: number, ry: number, fill: string) => {
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.ellipse(bx, 0, rx + Math.max(1.2, 0.035 * L), ry + Math.max(1.2, 0.035 * L), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(bx, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  if (opts.glow) {
    ctx.fillStyle = opts.glow;
    ctx.beginPath();
    ctx.ellipse(-0.05 * L, 0, 0.62 * L, 0.42 * L, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  blob(-0.24 * L, 0.25 * L, 0.21 * L, c.base); // abdomen
  blob(0.05 * L, 0.11 * L, 0.085 * L, c.dark); // thorax
  blob(0.25 * L, 0.11 * L, 0.115 * L, c.base); // head
  // shine
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath();
  ctx.ellipse(-0.3 * L, -0.1 * L, 0.09 * L, 0.045 * L, -0.3, 0, Math.PI * 2);
  ctx.fill();
  // eyes
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(0.29 * L, side * 0.055 * L, 0.04 * L, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(0.305 * L, side * 0.055 * L, 0.022 * L, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if (label) {
    const ax = x + Math.cos(angle) * -0.24 * L;
    const ay = y + Math.sin(angle) * -0.24 * L;
    const fs = Math.max(11, Math.round(0.27 * L));
    ctx.font = `800 ${fs}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2.5, fs * 0.22);
    ctx.strokeStyle = textOn(c) === INK ? 'rgba(255,255,255,0.7)' : 'rgba(46,30,21,0.75)';
    ctx.strokeText(label, ax, ay + 0.5);
    ctx.fillStyle = textOn(c);
    ctx.fillText(label, ax, ay + 0.5);
  }
  if (symbols && CRUMBS.includes(c)) {
    // a badge on the head, which stays clear of the number
    const hx = x + Math.cos(angle) * 0.25 * L;
    const hy = y + Math.sin(angle) * 0.25 * L;
    const r = Math.max(6, 0.15 * L);
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(hx, hy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    glyph(ctx, c, hx, hy, r * 0.55, c.dark);
  }
}

/** Seeded random numbers for scenery that must not flicker between frames. */
export function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** A tiny daisy for the lawn. */
export function daisy(ctx: Ctx, x: number, y: number, r: number) {
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.75, r * 0.45, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#FFD23F';
  ctx.beginPath();
  ctx.arc(x, y, r * 0.6, 0, Math.PI * 2);
  ctx.fill();
}

/** Draw a level's picture into a small canvas (album cards, dialogs). */
export function thumbnail(canvas: HTMLCanvasElement, art: string[], px = 132) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = px * dpr;
  canvas.height = px * dpr;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const h = art.length;
  const w = Math.max(...art.map((r) => r.length));
  const s = (px * 0.86) / Math.max(w, h);
  const ox = (px - s * w) / 2;
  const oy = (px - s * h) / 2;
  art.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const i = CRUMBS.findIndex((c) => c.key === ch);
      if (i >= 0) drawCrumb(ctx, ox + x * s, oy + y * s, s, CRUMBS[i]);
    }),
  );
}
