import type { Sampler } from './tables.ts';
import { mix32 } from './numbers.ts';

/** The largest noise seed a film may give: nine digits. */
export const MOST_NOISE_SEED = 999_999_999;

/** A film's noise seed, mixed into the 32 bits the noise is keyed by; throws for anything but a whole number of nine digits at most. */
export function noiseKey(seed: unknown): number {
  if (typeof seed !== 'number' || !Number.isInteger(seed) || Math.abs(seed) > MOST_NOISE_SEED)
    throw new Error('FX.tnoise takes a seed: a whole number of up to nine digits');
  return mix32(seed ^ 0x2545f491);
}

const CELL_X = 0x8da6b343;
const CELL_Y = 0xd8163841;
const CELL_Z = 0xcb1ab31f;

const hex32 = (n: number): string => '0x' + (n >>> 0).toString(16) + 'u';

/**
 * GLSL that gives `tnoise(vec2 | vec3)` (smooth value noise) and `thash(vec2 | vec3)` (one number a whole cell),
 * both in 0..1 and keyed by the seed. They hash whole cells with 32-bit integers, so every GPU gets the same cells.
 * The text ends by numbering the next line 1, so a fault in the film's own GLSL is told at its own line.
 */
export function tnoiseSource(seed: number): string {
  const key = noiseKey(seed);
  return (
    'uint tnMix_(uint h){h^=h>>16u;h*=0x21f0aaadu;h^=h>>15u;h*=0x735a2d97u;h^=h>>15u;return h;}' +
    `uint tnCell_(ivec3 c){return tnMix_(uint(c.x)*${hex32(CELL_X)}^tnMix_(uint(c.y)*${hex32(CELL_Y)}^tnMix_(uint(c.z)*${hex32(CELL_Z)}^${hex32(key)})));}` +
    'float tnUnit_(uint h){return float(h>>8u)/16777216.;}' +
    'float thash(vec3 p){return tnUnit_(tnCell_(ivec3(floor(p))));}' +
    'float thash(vec2 p){return thash(vec3(p,0.));}' +
    'float tnoise(vec3 p){vec3 i=floor(p),f=p-i;f=f*f*(3.-2.*f);ivec3 c=ivec3(i);' +
    'float a=mix(tnUnit_(tnCell_(c)),tnUnit_(tnCell_(c+ivec3(1,0,0))),f.x);' +
    'float b=mix(tnUnit_(tnCell_(c+ivec3(0,1,0))),tnUnit_(tnCell_(c+ivec3(1,1,0))),f.x);' +
    'float d=mix(tnUnit_(tnCell_(c+ivec3(0,0,1))),tnUnit_(tnCell_(c+ivec3(1,0,1))),f.x);' +
    'float e=mix(tnUnit_(tnCell_(c+ivec3(0,1,1))),tnUnit_(tnCell_(c+ivec3(1,1,1))),f.x);' +
    'return mix(mix(a,b,f.y),mix(d,e,f.y),f.z);}' +
    'float tnoise(vec2 p){vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);ivec3 c=ivec3(ivec2(i),0);' +
    'return mix(mix(tnUnit_(tnCell_(c)),tnUnit_(tnCell_(c+ivec3(1,0,0))),f.x),mix(tnUnit_(tnCell_(c+ivec3(0,1,0))),tnUnit_(tnCell_(c+ivec3(1,1,0))),f.x),f.y);}' +
    '\n#line 1\n'
  );
}

/** The same cell hash in JavaScript, as the GPU computes it: for tests, and for a film's own checks. */
function cellOf(key: number, x: number, y: number, z: number): number {
  const inner = mix32((Math.imul(z | 0, CELL_Z) ^ key) >>> 0);
  const middle = mix32((Math.imul(y | 0, CELL_Y) ^ inner) >>> 0);
  return mix32((Math.imul(x | 0, CELL_X) ^ middle) >>> 0);
}
const toUnit = (h: number): number => (h >>> 8) / 16777216;

export function thashAt(seed: number, x: number, y: number, z: number = 0): number {
  return toUnit(cellOf(noiseKey(seed), Math.floor(x), Math.floor(y), Math.floor(z)));
}

export function tnoiseAt(seed: number, x: number, y: number, z: number = 0): number {
  const key = noiseKey(seed);
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const fx = ease(x - i);
  const fy = ease(y - j);
  const fz = ease(z - k);
  const at = (a: number, b: number, c: number): number => toUnit(cellOf(key, i + a, j + b, k + c));
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  const plane = (c: number): number => lerp(lerp(at(0, 0, c), at(1, 0, c), fx), lerp(at(0, 1, c), at(1, 1, c), fx), fy);
  return lerp(plane(0), plane(1), fz);
}

/** Each shader step is one triangle that covers the whole picture. */
export const VERTEX_SOURCE =
  '#version 300 es\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}';

/** The uniform that carries the film's own size, for `px`. */
export const FILM_SIZE_UNIFORM = 'fxFilmSize_';

/**
 * A film's fragment shader body made whole: it reads `uv` (0..1 from the bottom left), `px` (film pixels from the top
 * left) and `R` (the pixels it is drawn at), and writes `o`. Its own `main` runs inside ours, which sets those first.
 */
export function fragmentSource(body: string): string {
  return (
    '#version 300 es\nprecision highp float;\nprecision highp int;\n' +
    `uniform vec2 R;\nuniform vec2 ${FILM_SIZE_UNIFORM};\nout vec4 o;\nvec2 uv;\nvec2 px;\n` +
    '#define main fxStep_\n#line 1\n' +
    body +
    '\n#undef main\n' +
    `void main(){uv=gl_FragCoord.xy/R;px=vec2(uv.x,1.-uv.y)*${FILM_SIZE_UNIFORM};fxStep_();}\n`
  );
}

/** What a uniform takes: how many numbers an item, and how they are sent. */
export interface UniformShape {
  count: number;
  send: 'float' | 'int' | 'uint' | 'matrix' | 'picture' | 'none';
}

const SHAPES: Record<number, UniformShape> = {
  0x1406: { count: 1, send: 'float' },
  0x8b50: { count: 2, send: 'float' },
  0x8b51: { count: 3, send: 'float' },
  0x8b52: { count: 4, send: 'float' },
  0x1404: { count: 1, send: 'int' },
  0x8b53: { count: 2, send: 'int' },
  0x8b54: { count: 3, send: 'int' },
  0x8b55: { count: 4, send: 'int' },
  0x8b56: { count: 1, send: 'int' },
  0x8b57: { count: 2, send: 'int' },
  0x8b58: { count: 3, send: 'int' },
  0x8b59: { count: 4, send: 'int' },
  0x1405: { count: 1, send: 'uint' },
  0x8dc6: { count: 2, send: 'uint' },
  0x8dc7: { count: 3, send: 'uint' },
  0x8dc8: { count: 4, send: 'uint' },
  0x8b5a: { count: 4, send: 'matrix' },
  0x8b5b: { count: 9, send: 'matrix' },
  0x8b5c: { count: 16, send: 'matrix' },
  0x8b5e: { count: 1, send: 'picture' },
};

/** The most pictures one shader may read. */
export const MOST_SHADER_PICTURES = 8;

/** The shape of a uniform of GL type `type`; a `sampler2D` takes a picture, other samplers and the rest nothing. */
export const shapeOf = (type: number): UniformShape => SHAPES[type] ?? { count: 0, send: 'none' };

/** A canvas or image a `sampler2D` reads, with a key that changes when another picture or size is given. */
export interface PictureValue {
  readonly picture: TexImageSource;
  readonly key: string;
}

/** A value given for a uniform, with colors already read as [r, g, b]. */
export type UniformValue = number | boolean | readonly number[] | PictureValue | Sampler;

export const isPictureValue = (value: UniformValue | undefined): value is PictureValue =>
  typeof value === 'object' && value !== null && 'picture' in value;

/**
 * The numbers a uniform of `shape` (and `size` items) is sent, from what the film gave: a number, a boolean, or a list
 * of numbers. A three-number color given to a vec4 gets alpha 1. Throws, saying which uniform, for anything else.
 */
export function uniformNumbers(name: string, value: UniformValue, shape: UniformShape, size: number = 1): number[] {
  if (typeof value==='object' && 'table' in value) throw new Error('Table assigned to numeric uniform '+name);
  if (isPictureValue(value)) throw new Error('uniform "' + name + '" is given a picture: only a sampler2D reads one');
  const list = typeof value === 'number' ? [value] : typeof value === 'boolean' ? [value ? 1 : 0] : Array.from(value, Number);
  if (!list.every(Number.isFinite)) throw new Error('uniform "' + name + '" is not a number');
  if (shape.count === 4 && shape.send === 'float' && list.length === 3) list.push(1);
  const want = shape.count * size;
  if (list.length === 0 || list.length % shape.count !== 0 || list.length > want)
    throw new Error('uniform "' + name + '" takes ' + shape.count + (shape.count === 1 ? ' number' : ' numbers') + ', not ' + list.length);
  return list.length === want ? list : list.concat(new Array<number>(want - list.length).fill(0));
}
