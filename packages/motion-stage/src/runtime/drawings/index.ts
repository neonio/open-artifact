import { num, record, str, type Values } from '../figures/space.ts';
import { rng } from '../kit/random.ts';
import { Drawing, type Definition } from './body.ts';
import { curve, ellipse, round, svg } from './paths.ts';
import { Weather, weatherNames, type WeatherName } from './weather.ts';

export interface DrawingTools {
  (options: Values): Drawing | Weather;
  seed: number;
  frame: { w: number; h: number };
  look?: Values | string;
  head?: number;
  round: typeof round;
  curve: typeof curve;
  ellipse: typeof ellipse;
  add(name: string, description: Definition): DrawingTools;
  kinds(): string[];
  paint(path: string, options?: Values): Drawing;
  weigh(source: SVGElement | { el: SVGElement }, options?: Values): Drawing;
}

export function drawingSeed(key: string) {
  let bits = 0;
  for (let i = 0; i < key.length; i++) bits = Math.imul(0x1000193, bits ^ key.charCodeAt(i));
  return (bits >>> 0) % 100000;
}

export function drawingTools(key: string, width: number, height: number): DrawingTools {
  const definitions = new Map<string, Definition>();
  const seedOf = (opts: Values) => (tools.seed + 1009 * (num(opts.seed) || 1)) >>> 0 || 1;
  const lookOf = (name: unknown) => {
    if (name === 'silhouette') return { flat: 'var(--ink, currentColor)' };
    if (name === 'outline') return { line: 0.045 };
    if (name === 'poly') return { poly: true };
    return record(name);
  };
  const style = (options: Values) => lookOf(options.look ?? options.style ?? tools.look);
  const kinds = () => Array.from(new Set([...weatherNames, ...definitions.keys()]));
  const make = (options: Values = {}) => {
    const name = str(options.kind);
    const seed = seedOf(options);
    const next = rng(seed);
    let def = definitions.get(name);
    if (!def && weatherNames.includes(name as WeatherName)) return new Weather(name as WeatherName, options, seed, style(options));
    if (def?.forms?.length) {
      const form = str(options.form, def.forms[Math.floor(next() * def.forms.length)]);
      if (!def.forms.includes(form)) throw new Error('Unknown ' + name + ' form ' + form);
      def = definitions.get(name + '@' + form);
    }
    if (!def) throw new Error('Unknown drawing ' + name + '. Available: ' + kinds().join(', '));
    const heads = def.heads || 4;
    const h = num(options.h, num(options.scale) ? (num(options.scale) * heads) / 7.9 : 120);
    const head = num(options.hh, tools.head ?? h / heads);
    return new Drawing(name, options, def, h).build(style(options), next, head);
  };
  const tools: DrawingTools = Object.assign(make, {
    seed: drawingSeed(key),
    frame: { w: width, h: height },
    round,
    curve,
    ellipse,
    kinds,
    add(name: string, description: Definition) {
      definitions.set(name, description);
      return tools;
    },
    paint(d: string, o: Values = {}) {
      const def: Definition = { metres: 0, parts: [{ d, fill: str(o.fill, 'var(--main)'), line: o.line !== 0 }] };
      return new Drawing('paint', o, def, 1).build(style(o), rng(seedOf(o)), num(o.hh, tools.head ?? tools.frame.h / 22));
    },
    weigh(input: SVGElement | { el: SVGElement }, o: Values = {}) {
      const h = num(o.h) > 0 ? num(o.h) : 100;
      const w = num(o.w) > 0 ? num(o.w) : h;
      const node = (input && 'el' in input ? input.el : input) ?? svg('g');
      const body = new Drawing('weighed', o, { metres: num(o.metres), box: [-w / (2 * h), w / (2 * h), -1] }, h);
      if (node?.nodeType === 1) {
        node.parentNode?.insertBefore(body.el, node);
        body.el.append(node);
      }
      return body;
    },
  });
  return tools;
}
