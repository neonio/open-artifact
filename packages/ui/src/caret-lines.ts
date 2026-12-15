/** Measuring a textarea's last visual row and its direction for horizontal caret movement. */

export const rightLetter = /[\u0590-\u05ff\u061c\u0620-\u064a\u066e-\u08ff\u200f\ufb1d-\ufefc]/;
const westernDigit = /[0-9\u06f0-\u06f9]/;
const easternDigit = /[\u0600-\u0605\u0660-\u0669\u066b\u066c\u06dd]/;
const currencyOrPercent = /[\p{Sc}%#\u00b0\u00b1\u0609\u060a\u066a\u2030-\u2034]/u;
const numericGap = /[.:/,\u00a0\u060c\u202f\u2044]/;
const isLetter = /\p{L}/u;
const wordEnd = /[\p{Letter}\p{Number}]$/u;
const arabic = /[\u0600-\u07bf\u0860-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const rightScript = /[\u0590-\u05ff\u07c0-\u085f\ufb1d-\ufb4f\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/**
 * One symbol per code point while resolving the weak and neutral types.
 * L/R are strong, A is an Arabic letter, E and N distinguish European and
 * Arabic numbers. P is a numeric separator, S a sign and T a terminator.
 */
function kind(char: string): string {
  if (westernDigit.test(char)) return 'E';
  if (easternDigit.test(char)) return 'N';
  if (currencyOrPercent.test(char)) return 'T';
  if (numericGap.test(char)) return 'P';
  if (char === '+' || char === '-' || char === '\u2212') return 'S';
  const letter = isLetter.test(char);
  if (arabic.test(char)) return letter || char === '\u061c' ? 'A' : '.';
  if (rightScript.test(char) || char === '\u200f') return letter || char === '\u200f' ? 'R' : '.';
  if (letter || char === '\u200e') return 'L';
  return /\p{M}/u.test(char) ? 'M' : '.';
}

/** Resolve levels 0–2, enough to tell when the row ends in a leftward run of numbers or Latin text. */
export function caretLevels(text: string, rightToLeft: boolean): number[] {
  const start = rightToLeft ? 'R' : 'L';
  const sequence: string[] = [];
  let preceding = start;
  for (const char of text) {
    const raw = kind(char);
    let token = raw === 'M' ? (sequence.at(-1) ?? start) : raw;
    if (token === 'L' || token === 'R' || token === 'A') preceding = token;
    if (token === 'E' && preceding === 'A') token = 'N';
    sequence.push(token === 'A' ? 'R' : token);
  }
  // Join signs, prices and punctuation to the numbers on either side.
  const units = sequence.join('')
    .replace(/(?<=E)[SP](?=E)/g, 'E')
    .replace(/(?<=N)P(?=N)/g, 'N')
    .replace(/T+/g, (token: string, index: number, line: string) =>
      line[index - 1] === 'E' || line[index + token.length] === 'E' ? 'E'.repeat(token.length) : '.'.repeat(token.length));
  const levels: number[] = [];
  const base = rightToLeft ? 1 : 0;
  const left = rightToLeft ? 2 : 0;
  // A neutral span between runs with different directions follows the paragraph.
  let previousRight = rightToLeft;
  let afterRightLetter = rightToLeft;
  let gap = 0;
  const flush = (nextRight: boolean) => {
    const level = nextRight !== previousRight ? base : nextRight ? 1 : left;
    while (gap > 0) {
      levels.push(level);
      gap--;
    }
    previousRight = nextRight;
  };
  for (const unit of units) {
    if (unit === 'S' || unit === 'P' || unit === '.') {
      gap++;
      continue;
    }
    if (unit === 'R' || unit === 'L') afterRightLetter = unit === 'R';
    const asLetter = unit === 'L' || (unit === 'E' && !afterRightLetter);
    flush(!asLetter);
    levels.push(asLetter ? left : unit === 'R' ? 1 : 2);
  }
  flush(rightToLeft);
  return levels;
}

/** A hyphen can end a row except when it introduces a number. */
export function linePieces(word: string): string[] {
  const pieces: string[] = [];
  let position = 0;
  for (const found of word.matchAll(/-(?=.)/gs)) {
    const i = found.index;
    const after = word.charAt(i + 1);
    const code = /[a-z0-9]/i.test(word.charAt(i - 1)) && /[0-9]/.test(after);
    if (!code && /\p{Nd}/u.test(after)) continue;
    pieces.push(word.slice(position, i + 1));
    position = i + 1;
  }
  pieces.push(word.slice(position));
  return pieces;
}

interface RowMetrics {
  width: number;
  tab: number;
  measure: (token: string) => number;
}

/** Return the suffix after the last wrap. Keep spaces at a line end from forcing another wrap. */
export function finalRow(text: string, { width, tab, measure }: RowMetrics): string {
  const space = measure(' ');
  let advance = 0;
  let row = 0;
  for (const part of text.matchAll(/[ \t]|[^ \t]+/g)) {
    const token = part[0];
    if (token === ' ') {
      advance += space;
    } else if (token === '\t') {
      const next = (Math.floor(advance / tab) + 1) * tab;
      advance = next - advance < space / 2 ? next + tab : next;
    } else {
      let from = part.index;
      for (const piece of linePieces(token)) {
        const size = measure(piece);
        advance += size;
        if (advance > width) {
          row = from;
          advance = size % width;
        }
        from += piece.length;
      }
    }
  }
  return text.substring(row);
}

export function measuredRow(line: string, field: HTMLTextAreaElement, css: CSSStyleDeclaration): string | undefined {
  if (css.letterSpacing !== 'normal') return;
  const pen = field.ownerDocument.createElement('canvas').getContext('2d');
  if (!pen) return;
  pen.font = [css.fontWeight, css.fontSize, css.fontFamily].join(' ');
  const measure = (word: string) => pen.measureText(word).width;
  const spacing = measure(' ');
  const pixels = (value: string) => Number.parseFloat(value) || 0;
  const tab = (pixels(css.tabSize) * (/[a-z%]/i.test(css.tabSize) ? 1 : spacing)) || 8 * spacing;
  const padding = pixels(css.paddingLeft) + pixels(css.paddingRight);
  const border = pixels(css.borderLeftWidth) + pixels(css.borderRightWidth);
  const gutter = Math.max(0, field.offsetWidth - Math.round(border) - field.clientWidth);
  const measured = Number.parseFloat(css.width);
  const width = !Number.isFinite(measured) ? field.clientWidth - padding :
    css.boxSizing === 'border-box' ? measured - (border + padding + gutter) : measured;
  return finalRow(line, { width, tab, measure });
}

function numberOnly(text: string): boolean {
  let previousWasDigit = false;
  for (const unit of text) {
    const digit = easternDigit.test(unit) || westernDigit.test(unit);
    if (!digit && !(previousWasDigit && numericGap.test(unit))) return false;
    previousWasDigit = digit;
  }
  return previousWasDigit;
}

function endsInUnit(text: string): boolean {
  const chars = Array.from(text.slice(-8));
  let i = chars.length - 1;
  while (i > 0 && currencyOrPercent.test(chars[i]!)) --i;
  return i < chars.length - 1 && chars.length - 1 - i <= 6 && /\p{N}/u.test(chars[i] ?? '');
}

function oneCodeUnit(text: string): boolean {
  if (typeof Intl.Segmenter !== 'function') return false;
  const tail = text.slice(-16);
  const chunks = new Intl.Segmenter().segment(tail);
  return chunks.containing(tail.length - 1)?.segment.length === 1;
}

export interface LineEnd {
  value: string;
  caret: number;
  plaintext?: boolean;
  row?: (line: string) => string | undefined;
  wraps?: (line: string) => boolean;
}

/** A visual boundary where Safari needs the final character selected before taking a step. */
export function numericBoundary({ value, caret, plaintext, row, wraps }: LineEnd, byWord: boolean): number | undefined {
  let at = caret;
  if (byWord) {
    while (at > 0) {
      const tail = value.substring(Math.max(0, at - 8), at);
      if (wordEnd.test(tail) || endsInUnit(tail)) break;
      at--;
    }
  }
  if ((at !== value.length && value[at] !== '\n') || !rightLetter.test(value)) return;
  const line = value.slice(value.lastIndexOf('\n', at - 1) + 1, at);
  const direction = line.match(/[\p{L}\u200e\u200f\u061c]/u)?.[0] ?? '';
  const rtl = !!plaintext && rightLetter.test(direction);
  const final = line.slice(-1);
  const numeric = /\p{Nd}$/u.test(line) || currencyOrPercent.test(final) || easternDigit.test(final);
  if (!numeric && !(rtl && /\p{L}$/u.test(line) && !rightLetter.test(final))) return;
  const word = line.substring(line.lastIndexOf(' ') + 1);
  const visible = row?.(line) ?? (word === line || wraps?.(line) ? word : undefined);
  if (!visible) return;
  if (numberOnly(word) && word.endsWith(visible)) return at;
  if (at === value.length || !oneCodeUnit(line)) return;
  const last = Array.from(visible).length;
  return caretLevels(line, rtl).slice(-last).every(level => level === 2) ? at : undefined;
}
