import { num, record, str, type Values } from '../figures/space.ts';
import { PlacementTrack, standingOn, type Floor } from './floor.ts';
import { coord, svg, type Point } from './paths.ts';
import { Shape, Track } from './track.ts';

export interface Part {
  d: string;
  name?: string;
  fill?: string;
  slot?: string;
  quad?: Point[];
  group?: string;
  layer?: string;
  w?: number;
  line?: boolean | number;
  tone?: number;
  maybe?: number;
}
interface Facet {
  parts?: Part[];
  box?: readonly [number, number, number];
  pivots?: Record<string, Point>;
  anchors?: Record<string, Point>;
}
export interface Definition extends Facet {
  colors?: Record<string, string>;
  view?: string;
  views?: Record<string, Facet>;
  forms?: string[];
  heads?: number;
  metres?: number;
  bounce?: number;
  states?: Record<string, (value: number, height: number, options: Values) => Record<string, string> | undefined>;
  rest?: Record<string, number>;
}
interface Slot {
  node: SVGGElement;
  quad: Point[];
}
let clipId = 0;
export class Drawing extends Shape {
  private groups = new Map<string, SVGGElement>();
  private channels = new Map<string, Track>();
  private slots = new Map<string, Slot>();
  private plan?: PlacementTrack;
  private geometry: Facet;
  private description: Definition;
  private options: Values;
  private height: number;
  private measured: number;
  private rev = 0;
  private time = 0;
  private shadow?: SVGEllipseElement;
  constructor(kind: string, options: Values, def: Definition, height: number) {
    super(svg('g'), kind, height, options);
    this.options = options;
    this.height = height;
    this.description = def;
    const view = str(options.view, def.view ?? Object.keys(def.views ?? {})[0] ?? '');
    if (def.views && !Object.hasOwn(def.views, view)) throw new Error('Unknown view for ' + kind + ': ' + view);
    this.geometry = def.views?.[view] ?? def;
    this.measured = num(def.metres, ((def.heads ?? 4) * 1.75) / 7.9) * num(options.size, 1);
  }
  build(look: Values, next: () => number, head: number) {
    const root = svg('g', this.el);
    if (this.height !== 1) root.setAttribute('transform', `scale(${this.height})`);
    const palette: Values = { ...this.description.colors, ...record(this.options.colors) };
    for (const part of this.geometry.parts ?? []) {
      if (this.options.layer && this.options.layer !== (part.layer ?? 'behind')) continue;
      if (
        typeof part.maybe === 'number' &&
        next() > part.maybe &&
        !(Array.isArray(this.options.extras) && this.options.extras.includes(part.name))
      )
        continue;
      const name = part.group ?? '';
      let group = this.groups.get(name);
      if (!group) {
        group = name ? svg('g', root) : root;
        if (name) group.setAttribute('class', name);
        this.groups.set(name, group);
      }
      const path = svg('path', group);
      path.setAttribute('d', part.d);
      const fill = part.fill ?? 'body';
      const color = str(look.flat, str(palette[fill], fill));
      const amount = num(part.tone);
      const line = num(look.line) * head;
      path.setAttribute(
        'fill',
        fill === 'none' ? 'none' : amount ? `color-mix(in srgb, ${color}, ${amount < 0 ? 'black' : 'white'} ${Math.abs(amount)}%)` : color,
      );
      if (fill === 'none' || (line && part.line !== false && part.line !== 0)) {
        path.setAttribute('stroke', str(this.options.ink, str(look.ink, '#262421')));
        path.setAttribute('stroke-width', coord(((line || head * 0.02) * (part.w ?? 1)) / this.height));
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('stroke-linecap', 'round');
      }
      if (part.slot && part.quad?.length === 4) {
        const clip = svg('clipPath', svg('defs', group));
        clip.id = 'drawing-slot-' + ++clipId;
        const outline = svg('path', clip);
        outline.setAttribute('d', part.d);
        const node = svg('g', group);
        node.setAttribute('clip-path', 'url(#' + clip.id + ')');
        this.slots.set(part.slot, { node, quad: part.quad });
      }
    }
    for (const [key, value] of Object.entries(this.description.rest ?? {})) this.set(key, value);
    return this;
  }
  fill(key: string, source: string | SVGElement, width = 1, height = 1) {
    const slot = this.slots.get(key);
    if (!slot) throw new Error('Unknown drawing slot ' + key);
    slot.node.replaceChildren();
    const box = svg('g', slot.node);
    const [a, b, , d] = slot.quad;
    const matrix = [(b[0] - a[0]) / width, (b[1] - a[1]) / width, (d[0] - a[0]) / height, (d[1] - a[1]) / height, a[0], a[1]];
    box.setAttribute('transform', 'matrix(' + matrix.map(coord).join(' ') + ')');
    if (typeof source !== 'string') box.append(source);
    else {
      const img = svg('image', box);
      img.setAttribute('width', String(width));
      img.setAttribute('height', String(height));
      img.setAttribute('preserveAspectRatio', 'xMidYMid slice');
      img.setAttribute('href', source);
    }
    return this;
  }
  at(x: number, y: number, angle = 0, xScale = 1, yScale = 1) {
    if (!this.plan) return this.position(x, y, angle, xScale, yScale);
    return this.stand(x, this.plan.place.start.z);
  }
  private state(key: string) {
    const states = this.description.states;
    if (!states || !Object.hasOwn(states, key)) throw new Error('Unknown ' + this.kind + ' state ' + key);
    return states[key];
  }
  set(key: string, value: number) {
    const result = this.state(key)(value, this.height, this.options);
    for (const [name, transform] of Object.entries(result ?? {})) {
      const group = this.groups.get(name);
      if (!group) continue;
      const [x, y] = this.geometry.pivots?.[name] ?? [0, 0];
      group.setAttribute('transform', `translate(${x} ${y}) ${transform} translate(${-x} ${-y})`);
    }
    return this;
  }
  do(key: string, opts: Values = {}) {
    if ((key === 'throw' || key === 'fall') && !Object.hasOwn(this.description.states ?? {}, key)) {
      if (this.plan?.add(key, { bounce: this.options.bounce ?? this.description.bounce ?? 0.3, ...opts })) this.rev++;
      return this;
    }
    this.state(key);
    const track = this.channels.get(key) ?? new Track(this.description.rest?.[key] ?? 0);
    track.cue(opts);
    this.channels.set(key, track);
    return this;
  }
  anchor(key: string) {
    const p = this.geometry.anchors?.[key];
    if (!p) throw new Error('Unknown anchor ' + key);
    return [this.x + this.direction * p[0] * this.unit, this.y + p[1] * this.unit];
  }
  private scale(floor: Floor) {
    return this.measured > 0 ? (this.measured * floor.metre) / this.height : num(this.options.size, 1);
  }
  private pose(t: number) {
    if (!this.plan) return null;
    const floor = this.plan.place.floor;
    const p = this.plan.at(t, this.height);
    const projection = floor.place(p.x, p.z, p.height, t);
    return { ...p, ...projection, scale: projection.s * this.scale(floor) };
  }
  private box() {
    if (this.geometry.box) return this.geometry.box;
    const b = this.el.getBBox();
    return b.width ? [b.x / this.height, (b.x + b.width) / this.height, b.y / this.height] : [-0.5, 0.5, -1];
  }
  spotAt(key?: string, t = this.time) {
    const offset = key ? this.geometry.anchors?.[key] : null;
    const [dx, dy] = offset ?? [0, this.box()[2]];
    const p = this.pose(t);
    const unit = this.height * (p?.scale ?? 1);
    return { x: (p?.x ?? this.x) + this.direction * dx * unit, y: (p?.y ?? this.y) + dy * unit, h: p ? p.height - dy * unit : 0 };
  }
  on(surface: unknown, spot?: string) {
    const place = standingOn(surface, this.x, spot, this);
    if (!place) return this;
    if (this.plan) this.plan.place = place;
    else this.plan = new PlacementTrack(place);
    if (this.measured > 0 && this.kind !== 'weighed') place.floor.fit?.(this.height, this.measured);
    this.rev++;
    return this.play(this.time);
  }
  stand(x: number, z = 0) {
    if (this.plan) {
      const start = this.plan.place.start;
      if (start.x !== x || start.z !== z) this.rev++;
      Object.assign(start, { x, z });
      this.play(this.time);
    }
    return this;
  }
  version(): number {
    return this.rev + (this.restsOn()?.version?.() ?? 0);
  }
  groundOf() {
    return this.plan?.place.floor ?? null;
  }
  restsOn() {
    return this.plan?.place.start.base ?? null;
  }
  footY() {
    return this.plan ? this.plan.place.floor.place(this.x, this.plan.place.start.z, 0, this.time).y : this.y;
  }
  onAt(t: number) {
    const pos = this.plan?.at(t, this.height);
    return pos ? { from: pos.from, to: pos.to, q: pos.q, stands: pos.stands } : {};
  }
  play(t: number) {
    this.time = t;
    for (const [key, channel] of this.channels) this.set(key, channel.at(t));
    const p = this.pose(t);
    if (p) {
      this.unit = p.scale * this.height;
      const compression = 1 - 0.2 * p.impact;
      this.position(p.x, p.y, p.rot + p.roll, p.scale / compression, p.scale * compression);
      if (this.el.parentElement && this.options.shadow !== false) {
        this.shadow ??= svg('ellipse');
        const shadow = this.shadow;
        if (shadow.nextSibling !== this.el) this.el.before(shadow);
        const [left, right] = this.box();
        const radius = (right - left) * this.unit * 0.48;
        shadow.setAttribute('rx', coord(radius));
        shadow.setAttribute('ry', coord(radius * 0.12));
        shadow.setAttribute('cx', coord(p.x));
        shadow.setAttribute('cy', coord(this.footY()));
        shadow.setAttribute('fill', str(this.options.shadow, '#26170e'));
        shadow.style.opacity = p.stands ? '0' : coord((0.25 * this.unit) / (this.unit + Math.max(0, p.height)));
      }
    }
    return this;
  }
}
