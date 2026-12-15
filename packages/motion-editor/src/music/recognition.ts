import { features, patchSize } from './features.ts';

interface Plane {
  data: Float32Array;
  rows: number;
  cols: number;
  channels: number;
}
interface Block {
  size: number;
  step: number;
  inputs: number;
  outputs: number;
  weights: Float32Array;
  bias: Float32Array;
}

function readModel(bytes: ArrayBuffer) {
  const spec = new DataView(bytes);
  if (spec.getUint32(0) !== 0x4d555331) throw new Error('Invalid music model.');
  let cursor = 4;
  const read = (length: number): Float32Array => {
    const out = new Float32Array(bytes, cursor, length);
    cursor += 4 * length;
    return out;
  };
  const blocks: Block[] = [];
  let channels = 1;
  for (let i = 0; i < 27; i++) {
    const [size, step, inputs, outputs] = new Uint16Array(bytes, cursor, 4);
    cursor += 8;
    if (!size || !step || !inputs || !outputs || inputs !== channels || outputs > 1024 || (size !== 1 && size !== 3))
      throw new Error('Invalid filter shape.');
    const scale = read(outputs);
    const bias = read(outputs);
    const length = outputs * (size === 1 ? inputs : 9);
    const quantized = new Int8Array(bytes, cursor, length);
    cursor += length;
    const weights = new Float32Array(length);
    for (let k = 0; k < length; k++) weights[k] = quantized[k]! * scale[k % outputs]!;
    blocks.push({ size, step, inputs, outputs, bias, weights });
    channels = outputs;
  }
  const head = read(channels);
  const bias = spec.getFloat32(cursor, true);
  if (cursor + 4 !== bytes.byteLength) throw new Error('Extra data in the music model.');
  return { blocks, head, bias };
}

/** Each point of a feature map either mixes all channels or looks at its 3 x 3 neighborhood. */
function apply(source: Plane, block: Block, storage: Float32Array): Plane {
  const { size, step, inputs, outputs, weights, bias } = block;
  const { data, rows, cols } = source;
  const height = Math.ceil(rows / step);
  const width = Math.ceil(cols / step);
  const marginY = Math.floor(((height - 1) * step + size - rows) / 2);
  const marginX = Math.floor(((width - 1) * step + size - cols) / 2);
  const target = storage.subarray(0, height * width * outputs);
  const sums = new Float64Array(outputs);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      sums.set(bias);
      if (size === 1) {
        const begin = (y * cols + x) * inputs;
        for (let k = 0; k < inputs; k++) {
          const value = data[begin + k]!;
          if (!value) continue;
          const offset = k * outputs;
          for (let c = 0; c < outputs; c++) sums[c] = sums[c]! + value * weights[offset + c]!;
        }
      } else {
        for (let j = 0; j < 3; j++) {
          const sy = y * step + j - marginY;
          if (sy < 0 || sy >= rows) continue;
          for (let i = 0; i < 3; i++) {
            const sx = x * step + i - marginX;
            if (sx < 0 || sx >= cols) continue;
            const pixel = (sy * cols + sx) * inputs;
            const factor = (j * 3 + i) * outputs;
            if (inputs === 1) {
              const v = data[pixel]!;
              for (let c = 0; c < outputs; c++) sums[c] = sums[c]! + v * weights[factor + c]!;
            } else {
              for (let c = 0; c < outputs; c++) sums[c] = sums[c]! + data[pixel + c]! * weights[factor + c]!;
            }
          }
        }
      }
      const out = (y * width + x) * outputs;
      for (let c = 0; c < outputs; c++) target[out + c] = Math.max(0, sums[c]!);
    }
  }
  return { data: target, channels: outputs, rows: height, cols: width };
}

export function musicDetector(bytes: ArrayBuffer): (samples: Float32Array, windows: number) => number[] {
  const { blocks, head, bias } = readModel(bytes);
  const a = new Float32Array(48 * 32 * 64);
  const b = new Float32Array(a.length);
  function score(audio: Float32Array, start: number): number {
    let plane: Plane = { rows: 96, cols: 64, channels: 1, data: features(audio, start) };
    for (let n = 0; n < blocks.length; n++) plane = apply(plane, blocks[n]!, n % 2 === 0 ? a : b);
    let sum = 0;
    for (let i = 0; i < plane.data.length; i++) sum += head[i % plane.channels]! * plane.data[i]!;
    return 1 / (1 + Math.exp(-bias - sum / (plane.cols * plane.rows)));
  }
  return (samples, windows) => {
    const last = Math.max(0, samples.length - patchSize);
    const n = Math.min(Math.max(1, Math.round(windows)), Math.ceil(last / 7680) + 1);
    return Array.from({ length: n }, (_, i) => score(samples, n === 1 ? Math.round(last / 2) : Math.round((i * last) / (n - 1))));
  };
}
