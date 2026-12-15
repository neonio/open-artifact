/**
 * Plain names for colors that have none (a swatch written as `#3b6ef5` reads
 * as "Blue"), and the colors an artboard's source uses. Names come from the
 * color's lightness, chroma and hue in OKLCH, so they match what people see:
 * near-grays get gray names, warm darks read as brown, pale warm tints as
 * beige. Translucent colors say how much shows ("Blue 50%").
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { rgbaToOklch, toRgba, formatHex } from '@openartifactsai/ui/color';

/** Grays from light to dark: the lowest lightness each name covers. */
const GRAYS: readonly (readonly [floor: number, name: string])[] = [
  [0.985, uiText('White')],
  [0.93, uiText('Off-white')],
  [0.78, uiText('Light gray')],
  [0.56, uiText('Gray')],
  [0.42, uiText('Dark gray')],
  [0.26, uiText('Charcoal')],
  [0, uiText('Black')],
];

/** Hue families around the OKLCH circle: each runs up to `until` degrees. */
const FAMILIES: readonly (readonly [until: number, family: string])[] = [
  [15, 'pink'],
  [45, 'red'],
  [80, 'orange'],
  [118, 'yellow'],
  [168, 'green'],
  [228, 'teal'],
  [285, 'blue'],
  [325, 'purple'],
  [360, 'pink'],
];

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The name of an opaque color from its OKLCH reading. */
function nameOf(l: number, c: number, h: number): string {
  // Very pale colors need very little chroma to look tinted; mid tones and near-blacks need more.
  const grayBelow = l > 0.92 ? 0.015 : (l > 0.5 && l < 0.82) || l < 0.3 ? 0.04 : 0.028;
  if (c < grayBelow || l < 0.17) return GRAYS.find(([floor]) => l >= floor)![1];
  const family = FAMILIES.find(([until]) => h < until)![1];
  const warm = family === 'orange' || family === 'yellow';
  if (warm && l < 0.62 && c < 0.12) return uiText('Brown');
  if (warm && l > 0.7 && c < 0.08) return uiText('Beige');
  // Vivid colors stay themselves however light they are (pure yellow is not "light yellow").
  if (l > 0.82 && c < 0.16) return uiFormat`Light ${family}`;
  if (l < 0.42) return warm ? uiText('Brown') : uiFormat`Dark ${family}`;
  return capital(family);
}

/** A plain name for a CSS color ("Blue", "Light gray", "Blue 50%"), or null when it isn't one color or can't be seen. */
export function colorName(css: string): string | null {
  const rgba = toRgba(css.trim());
  if (!rgba || rgba.a === 0) return null;
  const { l, c, h } = rgbaToOklch({ ...rgba, a: 1 });
  const name = nameOf(l, c, h);
  return rgba.a < 0.995 ? `${name} ${Math.round(rgba.a * 100)}%` : name;
}

/** Whether a swatch's label is only its color's code (`#…`, `rgb(…)`, `hsl(…)`): such a swatch gets a plain name. */
export function isColorCode(label: string): boolean {
  const text = label.trim().toLowerCase();
  return text.startsWith('#') || text.startsWith('rgb(') || text.startsWith('rgba(') || text.startsWith('hsl(') || text.startsWith('hsla(');
}

/**
 * Names for a list of colors, in order: the same name twice becomes "Blue",
 * "Blue 2", and a name already `taken` (by a named swatch) starts at 2. A color
 * with no name keeps its code.
 */
export function nameColors(colors: readonly string[], taken: readonly string[] = []): string[] {
  const used = new Map<string, number>(taken.map((name) => [name.toLowerCase(), 1]));
  return colors.map((color) => {
    const name = colorName(color);
    if (name === null) return color;
    const key = name.toLowerCase();
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    // "Blue 50%" numbered reads "Blue 50% 2"; put the number on the color instead.
    if (count === 1) return name;
    const percent = name.endsWith('%') ? name.lastIndexOf(' ') : -1;
    return percent > 0 ? `${name.slice(0, percent)} ${count}${name.slice(percent)}` : `${name} ${count}`;
  });
}

/** The code a color reads as in a swatch's tooltip: upper-case hex when it is one color, else as written. */
export function colorCode(css: string): string {
  const rgba = toRgba(css.trim());
  return rgba ? formatHex(rgba, { upper: true }) : css.trim();
}

/**
 * A color typed into a swatch search (`#3b6ef5`, `3b6ef5`, `rgb(…)`), as hex;
 * null when the text is not a color. `opaque` drops any alpha.
 */
export function typedColor(text: string, opaque = false): string | null {
  let value = text.trim();
  if (!value) return null;
  const bare = /^[0-9a-f]+$/i.test(value) && (value.length === 6 || value.length === 8);
  if (bare) value = `#${value}`;
  const lower = value.toLowerCase();
  const code = lower.startsWith('#') || lower.startsWith('rgb') || lower.startsWith('hsl');
  if (!code) return null;
  const rgba = toRgba(value);
  if (!rgba) return null;
  return formatHex(opaque ? { ...rgba, a: 1 } : rgba);
}

/** Characters that can be in a hex color after `#`. */
const HEX_DIGITS = new Set('0123456789abcdefABCDEF');
/** Functional color notations read from source. */
const FUNCTIONS = ['rgb(', 'rgba(', 'hsl(', 'hsla('];

/**
 * The colors an artboard's source writes (hex and `rgb()` / `hsl()`), most
 * used first, at most `limit`; the same color written two ways counts once.
 */
export function colorsInSource(source: string, limit = 12): string[] {
  const counts = new Map<string, { css: string; count: number; first: number }>();
  const note = (css: string, at: number): void => {
    const rgba = toRgba(css);
    if (!rgba || rgba.a === 0) return;
    const key = formatHex(rgba);
    const known = counts.get(key);
    if (known) known.count += 1;
    else counts.set(key, { css: key, count: 1, first: at });
  };
  const lower = source.toLowerCase();
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '#') {
      // `&#123;` entities and `href="#id"` are not colors: the digits must stand alone.
      if (source[i - 1] === '&') continue;
      let end = i + 1;
      while (end < source.length && HEX_DIGITS.has(source[end]!)) end++;
      const length = end - i - 1;
      const after = source[end];
      const standsAlone = after === undefined || !/[\w-]/.test(after);
      if (standsAlone && (length === 3 || length === 4 || length === 6 || length === 8)) note(source.slice(i, end), i);
      i = end - 1;
      continue;
    }
    if (ch === 'r' || ch === 'h') {
      const fn = FUNCTIONS.find((name) => lower.startsWith(name, i));
      if (!fn || /[\w-]/.test(source[i - 1] ?? ' ')) continue;
      const close = source.indexOf(')', i);
      if (close < 0 || close - i > 64) continue;
      note(source.slice(i, close + 1), i);
      i = close;
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .slice(0, limit)
    .map((entry) => entry.css);
}
