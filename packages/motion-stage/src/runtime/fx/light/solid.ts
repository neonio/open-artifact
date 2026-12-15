import { rgbaText, shadeRgb, type Rgb } from '../color.ts';
import type { Paintable } from '../paint.ts';
import { buffer, clampTo, pixels, rgb, scaleFor, seeded, type Brush, type Paint, type Pictures } from './buffer.ts';

const materials = {
  matte: [0.065, 6, 0],
  cloth: [0, 2, 0],
  glaze: [0.9, 90, 0.25],
  metal: [0.7, 24, 1],
  glass: [1, 120, 0.6],
  plastic: [0.55, 40, 0.1],
} as const;
export interface Part {
  shape?: 'round' | 'turned' | 'lying' | 'flat';
  face?: 'side' | 'top';
  edge?: number;
  mat?: keyof typeof materials;
  cast?: number;
  sunk?: boolean;
}
type Build = (part: (draw: Paint, options?: Part) => void) => void;
export interface Lamp {
  x?: number;
  y?: number;
  warm?: string;
  cool?: string;
}
export function lamp(input?: Lamp) {
  return {
    x: clampTo(input?.x, -9, 9, -0.7),
    y: clampTo(input?.y, -9, 9, -0.6),
    warm: rgb(input?.warm ?? '#fff1d6'),
    cool: rgb(input?.cool ?? '#5a5878'),
  };
}
type Light = ReturnType<typeof lamp>;

/** A pair of chamfer scans approximates the distance from each point to the painted boundary. */
function rounded(field: Float32Array, w: number, h: number, shape: Part['shape'], edge: number) {
  let deepest = 0;
  for (const d of [1, -1]) {
    for (let pos = 0; pos < field.length; pos++) {
      const i = d === 1 ? pos : field.length - pos - 1;
      if (!field[i]) continue;
      const x = i % w;
      const a = x - d,
        b = x + d;
      const costs = [
        field[i] ?? Infinity,
        1 + (field[i - w * d] ?? 0),
        1 + (a < 0 || a >= w ? 0 : (field[i - d] ?? 0)),
        Math.SQRT2 + (a < 0 || a >= w ? 0 : (field[i - d - w * d] ?? 0)),
        Math.SQRT2 + (b < 0 || b >= w ? 0 : (field[i + d - w * d] ?? 0)),
      ];
      const value = Math.min(...costs);
      field[i] = value;
      if (d < 0) deepest = Math.max(deepest, value);
    }
  }
  const radius = Math.max(0.1, shape === 'flat' ? Math.min(deepest, edge) : deepest * edge);
  for (let i = 0; i < w * h; i++) {
    const offset = Math.max(0, radius - (field[i] ?? 0));
    field[i] = Math.sqrt(radius * radius - offset * offset);
  }
  return Math.min(16, Math.max(1, Math.round(radius * 0.11)));
}

/** Cross sections of a turned body are circular. Each uninterrupted run is one section. */
function lathe(field: Float32Array, w: number, h: number, standing: boolean) {
  const length = standing ? w : h;
  const delta = standing ? 1 : w;
  for (let i = 0; i < (standing ? h : w); i++) {
    const offset = standing ? i * w : i;
    let a = 0;
    while (a < length) {
      if (!field[offset + a * delta]) {
        a++;
        continue;
      }
      let b = a + 1;
      while (b < length && field[offset + b * delta]) b++;
      for (let j = a; j < b; j++) field[offset + j * delta] = Math.sqrt((j - a + 0.5) * (b - j - 0.5));
      a = b;
    }
  }
  return Math.max(2, Math.min(5, Math.round(Math.max(w, h) / 78)));
}
function smooth(values: Float32Array, w: number, h: number, r: number) {
  const pass = new Float32Array(values.length);
  for (const vertical of [false, true]) {
    const end = vertical ? h : w;
    const stride = vertical ? w : 1;
    const input = vertical ? pass : values;
    const output = vertical ? values : pass;
    for (let line = 0; line < (vertical ? w : h); line++) {
      const start = vertical ? line : line * w;
      let total = 0;
      for (let j = -r; j < end; j++) {
        if (j + r < end) total += input[start + (j + r) * stride] ?? 0;
        if (j - r > 0) total -= input[start + (j - r - 1) * stride] ?? 0;
        if (j >= 0) output[start + j * stride] = total / (2 * r + 1);
      }
    }
  }
}

export function relief(alpha: Uint8ClampedArray, w: number, h: number, spec: Part, scale: number) {
  const field = new Float32Array(w * h);
  for (let i = 0; i < field.length; i++) if ((alpha[4 * i + 3] ?? 0) > 127) field[i] = 1e5;
  const edge = spec.shape === 'flat' ? clampTo(spec.edge, 0, 400, 8) * scale : clampTo(spec.edge, 0.01, 4, 1);
  const radius =
    spec.shape === 'turned' || spec.shape === 'lying' ? lathe(field, w, h, spec.shape === 'turned') : rounded(field, w, h, spec.shape, edge);
  if (spec.shape === 'turned' || spec.shape === 'lying') smooth(field, w, h, 2);
  smooth(field, w, h, radius);
  smooth(field, w, h, Math.max(1, Math.round(radius * 0.7)));
  return field;
}

function lighting(c: Brush, shape: Part, scale: number, light: Light) {
  const { width, height } = c.canvas;
  const ratio = Math.min(1, 320 / Math.max(width, height));
  const small = buffer(width * ratio, height * ratio);
  const { width: w, height: h } = small.canvas;
  small.drawImage(c.canvas, 0, 0, w, h);
  const mask = pixels(small);
  if (!mask) return;
  const field = relief(mask.data, w, h, shape, scale * ratio);
  const profile = shape.mat && Object.hasOwn(materials, shape.mat) ? materials[shape.mat] : materials.matte;
  const [specular, sharpness, metalness] = profile;
  const len = Math.hypot(light.x, light.y, 0.7);
  const lx = light.x / len,
    ly = light.y / len,
    lz = 0.7 / len;
  const halfway = Math.hypot(lx, ly, lz + 1);
  const diffuse = small.createImageData(w, h),
    gloss = small.createImageData(w, h);
  const sign = shape.sunk ? -0.5 : 0.5;
  for (let i = 0; i < w * h; i++) {
    const x = i % w,
      y = Math.floor(i / w);
    const dx = sign * ((field[x ? i - 1 : i] ?? 0) - (field[x === w - 1 ? i : i + 1] ?? 0)) - (shape.face === 'side' ? Math.sign(lx) * 0.9 : 0);
    const dy = sign * ((field[i - w] ?? 0) - (field[i + w] ?? 0)) - (shape.face === 'top' ? 0.75 : 0);
    const z = 1 / Math.hypot(dx, dy, 1);
    const dot = (dx * lx + dy * ly + lz) * z;
    const band = 0.5 + 0.5 * Math.cos((5 * dx - 3 * dy) * z);
    const wrap = clampTo((dot + 0.28) / 1.09, 0, 1, 0);
    const lit = Math.max(0, wrap * wrap * (3 - 2 * wrap) - metalness * band * 0.38);
    const highlight = specular * Math.max(0, (dot + z) / halfway) ** sharpness;
    const spec = Math.min(1, highlight + Math.max(0, dot - 0.73) * 0.51 + metalness * band ** 4 * 0.38 + (1 - z) ** 2 * 0.2);
    const j = i * 4;
    for (let channel = 0; channel < 3; channel++) {
      diffuse.data[j + channel] = 255 * (lit + (light.cool[channel] ?? 0) * (1 - lit));
      gloss.data[j + channel] = 255 * spec * (light.warm[channel] ?? 0);
    }
    diffuse.data[j + 3] = gloss.data[j + 3] = 255;
  }
  const outline = buffer(width, height);
  outline.drawImage(c.canvas, 0, 0);
  c.save();
  c.imageSmoothingQuality = 'high';
  c.globalCompositeOperation = 'multiply';
  small.putImageData(diffuse, 0, 0);
  c.drawImage(small.canvas, 0, 0, width, height);
  c.globalCompositeOperation = 'screen';
  small.putImageData(gloss, 0, 0);
  c.drawImage(small.canvas, 0, 0, width, height);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(outline.canvas, 0, 0);
  c.restore();
}

/** Bound each part separately. A glint a few pixels wide needs finer normals than the whole object. */
function measure(draw: Paint, w: number, h: number, scale: number) {
  const k = 192 / Math.max(w, h);
  const p = buffer(w * k, h * k);
  p.scale(k, k);
  p.translate(w / 2, h / 2);
  draw(p);
  const image = pixels(p);
  if (!image) return { x: 0, y: 0, w: w * scale, h: h * scale };
  let left = w,
    top = h,
    right = 0,
    bottom = 0;
  for (let i = 0; i < image.width * image.height; i++) {
    if (!image.data[4 * i + 3]) continue;
    const x = (i % image.width) / k,
      y = Math.floor(i / image.width) / k;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1 / k);
    bottom = Math.max(bottom, y + 1 / k);
  }
  if (!right || !bottom) return null;
  const x = Math.max(0, Math.floor((left - 2 / k) * scale));
  const y = Math.max(0, Math.floor((top - 2 / k) * scale));
  return { x, y, w: Math.min(right + 2 / k, w) * scale - x, h: Math.min(bottom + 2 / k, h) * scale - y };
}
function cast(c: Brush, face: Brush, shadow: Rgb, offset: number, x: number, y: number, light: Light) {
  const dir = Math.hypot(light.x, light.y) || 1;
  c.save();
  c.globalCompositeOperation = 'source-atop';
  c.shadowColor = rgbaText(shadow, 0.55);
  c.shadowBlur = offset;
  const shift = c.canvas.width + face.canvas.width + offset * 2;
  c.shadowOffsetX = shift - (0.6 * offset * light.x) / dir;
  c.shadowOffsetY = (-0.6 * offset * light.y) / dir;
  c.drawImage(face.canvas, x - shift, y);
  c.restore();
}

export function volume(cache: Pictures, version: () => string) {
  const sizes = new Map<string, number>();
  return function form(c: Paintable, _frame: unknown, name: string, width: number, height: number, source: Lamp, build: Build) {
    const w = clampTo(width, 1, 4000, 100) + 80,
      h = clampTo(height, 1, 4000, 100) + 80;
    const light = lamp(source);
    const m = c.getTransform();
    const scale = scaleFor(Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)), w, h);
    const id = JSON.stringify(['volume', name, w, h, scale, light, version()]);
    const prior = sizes.get(name);
    if (prior && Math.abs(w / prior - 1) > 0.01) {
      console.error(`FX.form "${name}" changes size. Scale the drawing context instead`);
      sizes.set(name, 0);
    } else if (prior == null && sizes.size < 256) sizes.set(name, w);
    const picture = cache.draw(id, name, (observe) => {
      const out = buffer(w * scale, h * scale);
      const shadow = shadeRgb(light.cool, -0.5);
      let index = 0;
      build((draw, part = {}) => {
        const seed = name + '-' + ++index;
        const brush = (g: Brush) => {
          observe(g);
          seeded(seed, () => draw(g));
        };
        const region = measure(brush, w, h, scale);
        if (!region) return;
        const paint = buffer(region.w, region.h);
        paint.save();
        paint.translate((w * scale) / 2 - region.x, (h * scale) / 2 - region.y);
        paint.scale(scale, scale);
        brush(paint);
        paint.restore();
        lighting(paint, part, scale, light);
        const distance = scale * clampTo(part.cast, 0, 200, 14);
        if (!part.sunk && distance) cast(out, paint, shadow, distance, region.x, region.y, light);
        out.drawImage(paint.canvas, region.x, region.y);
      });
      return out.canvas;
    });
    c.drawImage(picture, -w / 2, -h / 2, w, h);
    return picture;
  };
}
