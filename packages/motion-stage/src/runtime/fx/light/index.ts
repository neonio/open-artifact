import { glowAt, type Paintable, type Frame } from '../paint.ts';
import { hash, noise } from '../numbers.ts';
import { shadeRgb, rgbaText, toHex } from '../color.ts';
import { buffer, clampTo, Pictures, rgb } from './buffer.ts';
import { lamp, volume, type Lamp } from './solid.ts';
import { optics } from './focus.ts';

type Texture = 'stone' | 'plaster' | 'cloth' | 'metal' | 'wood';
const patterns: Record<Texture, (x: number, y: number) => number> = {
  stone(x, y) {
    const ridge = 1 - Math.min(1, Math.abs(noise(x / 310, y / 240) + noise(x / 80, y / 70) * 0.44) * 5);
    return noise(x / 37, y / 37) * 0.25 - 0.85 * ridge ** 3;
  },
  metal: (x, y) => noise(x / 660, y / 1.8) * 0.62 + noise(x / 430, y / 340) * 0.38,
  plaster: (x, y) => noise(x / 255, y / 255) * 0.5 + noise(x / 53, y / 53) * 0.3 + noise(x / 8, y / 8) * 0.2,
  cloth: (x, y) => Math.sin(x * 0.91) * Math.cos(y * 0.91) * 0.4 + noise(x / 128, y / 128) * 0.5,
  wood(x, y) {
    const plank = Math.floor(y / 170);
    const bend = noise(x / 535 + plank * 5, y / 89) * 3 + plank;
    return 0.35 * Math.sin(y / 11 + bend * 2.3) + 0.4 * noise(x / 68, y / 2.5 + plank) + 0.51 * noise(plank * 3, 4);
  },
};

function texture(cache: Pictures) {
  return function surface(
    c: Paintable,
    material: Texture,
    x: number,
    y: number,
    w: number,
    h: number,
    color?: string | CanvasGradient | CanvasPattern,
    seed = 1,
  ) {
    if (c.canvas.width <= 1 || ![x, y, w, h].every(Number.isFinite)) return;
    const kind = Object.hasOwn(patterns, material) ? material : 'plaster';
    const m = c.getTransform(),
      scale = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
    const step = scale > 0.25 ? 3 : scale > 0.1 ? 6 : 12;
    const id = kind + '/' + step;
    const tile = cache.draw('texture/' + id, id, () => {
      const a = buffer(1440 / step, 1020 / step);
      const w = a.canvas.width,
        h = a.canvas.height;
      const p = a.createImageData(w, h);
      for (let row = 0; row < h; row++)
        for (let col = 0; col < w; col++) {
          const i = (row * w + col) * 4;
          const v = patterns[kind](col * step, row * step);
          p.data[i] = p.data[i + 1] = p.data[i + 2] = 128 + 70 * v;
          p.data[i + 3] = 255;
        }
      a.putImageData(p, 0, 0);
      const whole = buffer(w * 2, h * 2);
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) {
          whole.setTransform(dx, 0, 0, dy, w, h);
          whole.drawImage(a.canvas, 0, 0);
        }
      return whole.canvas;
    });
    const dx = hash(seed) * 2880;
    const dy = kind === 'wood' ? (Math.abs(seed) % 12) * 170 : hash(seed + 0.5) * 2040;
    c.save();
    if (color) {
      c.fillStyle = typeof color === 'string' && color.includes('var(') ? toHex(rgb(color)) : color;
      c.fillRect(x, y, w, h);
    }
    const pattern = c.createPattern(tile, 'repeat');
    if (pattern) {
      pattern.setTransform(new DOMMatrix([step, 0, 0, step, x - dx, y - dy]));
      c.fillStyle = pattern;
      c.globalCompositeOperation = 'soft-light';
      c.fillRect(x, y, w, h);
      if (kind === 'wood') c.fillRect(x, y, w, h);
    }
    if (kind === 'wood') {
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = rgbaText(shadeRgb(rgb(typeof color === 'string' ? color : '#000'), -0.6), 0.5);
      for (let y0 = 170 - (dy % 170); y0 < Math.min(h, 20000); y0 += 170) c.fillRect(x, y + y0, w, Math.min(h - y0, 2.5));
    }
    c.restore();
  };
}

function rest(c: Paintable, x: number, y: number, width: number, light?: Lamp, height?: number) {
  const source = lamp(light);
  const w = clampTo(width, 1, 8000, 100);
  const shadow = shadeRgb(source.cool, -0.55);
  const tall = clampTo(height, 0, 8000, w);
  const patch = (cx: number, cy: number, rx: number, ry: number, opacity: number) => {
    c.save();
    c.translate(cx, cy);
    c.scale(rx, ry);
    const gradient = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const a of [0, 0.45, 1]) gradient.addColorStop(a, rgbaText(shadow, (1 - a) * opacity));
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = gradient;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  };
  for (let i = 0; i < 7; i++)
    patch(x - source.x * tall * i * 0.16, y + 0.012 * w * i, w * (0.56 + 0.05 * i), w * (0.09 + 0.008 * i), 0.2 - 0.022 * i);
  patch(x, y - 0.005 * w, 0.54 * w, 0.05 * w, 0.7);
}

type Pool = [number, number, number, string, number?];
function relight(c: Paintable, f: Frame, ambient: string, spots: Pool[] = []) {
  const pools = spots.filter((p) => Array.isArray(p) && p.length >= 4).slice(0, 100);
  const lamp = buffer(400, (400 * f.H) / f.W);
  lamp.scale(400 / f.W, 400 / f.W);
  lamp.fillStyle = toHex(rgb(ambient));
  lamp.fillRect(0, 0, f.W, f.H);
  for (const [x, y, r, color, power = 1] of pools) glowAt(lamp, x, y, Math.max(1, r), rgb(color), power, 'screen');
  c.save();
  try {
    c.globalCompositeOperation = 'multiply';
    c.drawImage(lamp.canvas, 0, 0, f.W, f.H);
    for (const [x, y, r, color, power = 1] of pools) glowAt(c, x, y, 0.7 * Math.max(1, r), rgb(color), 0.16 * power, 'screen');
    // The contrast pass uses the canvas's native pixels, independent of the camera.
    c.resetTransform();
    Object.assign(c, { globalAlpha: 0.5, globalCompositeOperation: 'soft-light' });
    c.drawImage(c.canvas, 0, 0);
  } finally {
    c.restore();
  }
}
export function lighting(frame: () => number, version: () => string) {
  const cache = new Pictures(frame);
  return { lens: optics(cache, version), form: volume(cache, version), surface: texture(cache), relight, rest };
}
