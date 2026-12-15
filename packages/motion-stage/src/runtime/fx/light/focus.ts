import { buffer, clampTo, pixels, scaleFor, type Brush, type Paint, type Pictures } from './buffer.ts';
import type { Frame } from '../paint.ts';

/** A circular aperture. Prefix sums over rows turn each chord of the disc into one subtraction.
 * Work in premultiplied, approximately linear light so a bright point keeps its color on a dark field. */
export function aperture(data: Uint8ClampedArray, w: number, h: number, radius: number, hot: number) {
  const pitch = (w + 1) * 4;
  const rows = new Float32Array(h * pitch);
  for (let y = 0; y < h; y++) {
    let p = y * pitch;
    for (let x = 0; x < w; x++, p += 4) {
      const i = (y * w + x) * 4;
      const r = data[i] ?? 0,
        g = data[i + 1] ?? 0,
        b = data[i + 2] ?? 0,
        a = data[i + 3] ?? 0;
      const bright = Math.max(0, (r * 0.24 + g * 0.67 + b * 0.09) / 255 - 0.72) / 0.28;
      const gain = a * (1 + hot * bright ** 2);
      rows[p + 4] = (rows[p] ?? 0) + gain * r * r;
      rows[p + 5] = (rows[p + 1] ?? 0) + gain * g * g;
      rows[p + 6] = (rows[p + 2] ?? 0) + gain * b * b;
      rows[p + 7] = (rows[p + 3] ?? 0) + a;
    }
  }
  const r = Math.max(0.5, radius);
  const step = Math.floor(r);
  const half = Array.from({ length: step * 2 + 1 }, (_, i) => Math.floor(Math.sqrt(r * r - (i - step) ** 2) + 0.25));
  for (let y = 0; y < h; y++) {
    const top = Math.max(-y, -step),
      bottom = Math.min(step, h - 1 - y);
    for (let x = 0; x < w; x++) {
      let red = 0,
        green = 0,
        blue = 0,
        alpha = 0,
        area = 0;
      for (let dy = top; dy <= bottom; dy++) {
        const dx = half[dy + step] ?? 0;
        const left = Math.max(0, x - dx),
          right = Math.min(w, x + dx + 1);
        const a = (y + dy) * pitch + left * 4,
          b = (y + dy) * pitch + right * 4;
        red += (rows[b] ?? 0) - (rows[a] ?? 0);
        green += (rows[b + 1] ?? 0) - (rows[a + 1] ?? 0);
        blue += (rows[b + 2] ?? 0) - (rows[a + 2] ?? 0);
        alpha += (rows[b + 3] ?? 0) - (rows[a + 3] ?? 0);
        area += right - left;
      }
      const i = (y * w + x) * 4;
      data[i] = Math.sqrt(red / (alpha || 1));
      data[i + 1] = Math.sqrt(green / (alpha || 1));
      data[i + 2] = Math.sqrt(blue / (alpha || 1));
      data[i + 3] = alpha / area;
    }
  }
}

export interface Focus {
  depth?: number;
  focus?: number;
  hot?: number;
}
const sampleScale = (w: number, h: number, px: number, blur: number) =>
  Math.min(0.5, Math.max(px, 2 / blur), 6 / blur, Math.sqrt(1048576 / (w * h)));
function soften(w: number, h: number, blur: number, px: number, hot: number, paint: Paint) {
  const s = sampleScale(w, h, px, blur);
  const tmp = buffer(w * s, h * s);
  const { width, height } = tmp.canvas;
  tmp.save();
  tmp.scale(width / w, height / h);
  paint(tmp);
  tmp.restore();
  const rgba = pixels(tmp);
  const out = buffer(width * 2, height * 2);
  out.imageSmoothingQuality = 'high';
  if (rgba) {
    aperture(rgba.data, width, height, s * blur, hot);
    tmp.putImageData(rgba, 0, 0);
  } else out.filter = `blur(${s * blur}px)`;
  out.drawImage(tmp.canvas, 0, 0, width * 2, height * 2);
  return out;
}

function mask(layer: Brush, h: number, focus: number, depth: number) {
  const { width, height } = layer.canvas;
  const gradient = layer.createLinearGradient(0, 0, 0, height);
  for (let i = 0; i <= 64; i++) {
    const y = (i * h) / 64;
    const near = y > focus;
    const d = Math.abs(y - focus) / depth / (near ? 1.6 : 1);
    const alpha = clampTo((d - 0.25) / 0.75, 0, 1, 1);
    gradient.addColorStop(i / 64, `rgba(0,0,0,${alpha})`);
  }
  layer.globalCompositeOperation = 'destination-in';
  layer.fillStyle = gradient;
  layer.fillRect(0, 0, width, height);
}

export function optics(cache: Pictures, version: () => string) {
  return function lens(
    name: string,
    f: Partial<Frame> | null,
    width: number,
    height: number,
    radius: number,
    draw: Paint,
    options: Focus = {},
  ): HTMLCanvasElement {
    const w = clampTo(width, 1, 8000, clampTo(f?.W, 1, 8000, 1920));
    const h = clampTo(height, 1, 8000, clampTo(f?.H, 1, 8000, 1080));
    const hot = clampTo(options.hot, 0, 20, 5);
    const depth = clampTo(options.depth, 1, 4 * h, 0.35 * h);
    const focus = options.focus === undefined ? null : clampTo(options.focus, -h, 2 * h, h / 2);
    const blur = clampTo(radius, 2, 120, 30);
    const px = scaleFor(f?.px, w, h);
    const scale = focus === null ? sampleScale(w, h, px, blur) : px;
    const id = JSON.stringify(['optic', name, w, h, Math.round(blur), scale, focus, depth, hot, version()]);
    return cache.draw(id, name, (watch) => {
      const paint = (c: Brush) => {
        watch(c);
        draw(c);
      };
      if (focus === null) return soften(w, h, blur, px, hot, paint).canvas;
      const main = buffer(w * px, h * px);
      main.save();
      main.scale(main.canvas.width / w, main.canvas.height / h);
      paint(main);
      main.restore();
      const source = buffer(w * Math.min(px, 0.5), h * Math.min(px, 0.5));
      source.drawImage(main.canvas, 0, 0, source.canvas.width, source.canvas.height);
      for (const factor of [0.3, 1]) {
        const blurred = soften(w, h, Math.max(6, blur * factor), px, hot, (c) => c.drawImage(source.canvas, 0, 0, w, h));
        mask(blurred, h, focus, depth * factor);
        main.drawImage(blurred.canvas, 0, 0, main.canvas.width, main.canvas.height);
      }
      if (focus > 3 * blur) {
        const fade = main.createLinearGradient(0, 0, 0, Math.max(1, 40 * px));
        fade.addColorStop(0, 'transparent');
        fade.addColorStop(1, 'black');
        main.globalCompositeOperation = 'destination-in';
        main.fillStyle = fade;
        main.fillRect(0, 0, main.canvas.width, main.canvas.height);
      }
      return main.canvas;
    });
  };
}
