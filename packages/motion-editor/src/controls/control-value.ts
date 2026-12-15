import type { SliderField } from '@openartifactsai/motion-core';

export function roundedValue(field: SliderField, n: number): number {
  const { min, max, step } = field;
  const stepped = min + Math.round((n - min) / step) * step;
  return Math.max(min, Math.min(max, Number(stepped.toPrecision(12))));
}

/** Drag durations in frames. Returning to the initial frame restores the exact authored value. */
export function sliderScale(field: SliderField, value: number, fps: number, exact: boolean) {
  const frames = !exact && (field.lengthens || field.unit === 's');
  const scale = frames ? fps : 1;
  const { min, max, step } = field;
  const low = frames ? Math.ceil(min * fps - 1e-6) : min;
  const high = frames ? Math.floor(max * fps + 1e-6) : max;
  const convert = (amount: number, pointer: boolean): number => {
    const n = amount / scale;
    if (pointer && !exact && Math.abs(n - field.value) < 0.02 * (max - min)) return field.value;
    if (frames && Math.round(amount) === Math.round(field.value * fps)) return field.value;
    return Math.min(max, Math.max(min, n));
  };
  return {
    frames,
    min: low,
    max: high,
    step: frames ? Math.max(1, Math.round(step * fps)) : step,
    value: frames ? Math.round(value * fps) : value,
    convert,
  };
}

export function durationLabel(seconds: number, fps: number): string {
  const frames = Math.round(Math.abs(seconds) * fps);
  return (seconds < 0 && frames ? '\u2212' : '') + Math.floor(frames / fps) + 's ' + String(frames % fps).padStart(2, '0') + 'f';
}
