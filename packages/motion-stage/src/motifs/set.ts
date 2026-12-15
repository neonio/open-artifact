import type { Kit } from '../runtime/kit/index.ts';
import type { MotifHost, MotifMaker, MotifSet } from '../runtime/kit/motif-host.ts';
import { MOTIF_NAMES } from '../runtime/kit/motif-names.ts';
import { drawThings } from './draw/index.ts';
import { makeLogo } from './logo.ts';
import { readPalette } from './palette.ts';
import { SECTIONS } from './section/index.ts';
import { makeJoin, joinNamed, JOIN_NAMES } from './section/joins.ts';
import { makeReel, seamKey } from './section/reel.ts';
import { makeSection } from './section/shell.ts';

/** The film's motifs: one memory of its sections for the whole film, and the motifs made in each scene's kit. */
export function makeMotifSet(host: MotifHost): MotifMaker {
  const reel = makeReel();
  const stageOf = (kit: Kit): HTMLElement => document.getElementById('stage') ?? host.film.stage ?? kit.stage;
  return {
    names: MOTIF_NAMES,
    joins: () => [...reel.seams.keys()].map((ms) => ms / 1000),
    make(where): MotifSet {
      return {
        section: (name, options) => {
          const kit = where();
          return makeSection({ kit, palette: readPalette(stageOf(kit)), reel, name, given: options, build: (sn, ctx) => SECTIONS[sn](ctx) });
        },
        draw: (kind, options) => drawThings(readPalette(stageOf(where())), kind, options, (why) => console.error('kit.motifs.draw: ' + why)),
        logo: (options) => {
          const given: unknown = options !== null && typeof options === 'object' && !(options instanceof Element) ? Reflect.get(options, 'logo') : options;
          const logo = makeLogo(where(), given, 'motifs.logo');
          logo.el.style.cssText += `;width:${logo.w}px;height:${logo.h}px`;
          return logo.el;
        },
        join: (name, options) => {
          const kit = where();
          const o = options !== null && typeof options === 'object' ? options : {};
          const asked = typeof name === 'string' ? name : Reflect.get(Object(name), 'name');
          const known = typeof asked === 'string' ? joinNamed(asked) : null;
          if (known === null) throw new Error(`kit.motifs.join: takes a name first, one of ${JOIN_NAMES.join(', ')}; it got ${String(asked).slice(0, 30)}.`);
          const start = typeof Reflect.get(kit, 'start') === 'number' ? Number(Reflect.get(kit, 'start')) : null;
          if (start === null || start < 0.01) throw new Error("kit.motifs.join: goes in a chapter's init; anywhere else it takes from, to and at.");
          if (reel.used.includes(known)) console.error(`kit.motifs.join: ${known} is used again at ${start.toFixed(2)} s; use a different join each time.`);
          reel.used.push(known);
          const palette = readPalette(stageOf(kit));
          const text = [Reflect.get(o, 'text')].flat().filter((x): x is string => typeof x === 'string');
          const sweep = 'var(--accent)';
          const join = makeJoin(known, {
            W: kit.W,
            H: kit.H,
            beat: reel.beat(),
            from: reel.last?.ground ?? 'var(--ground)',
            to: 'var(--ground)',
            sweep,
            ink: palette.readableOn(sweep, ['var(--ground)', 'var(--second)', '#ffffff', '#111111']),
            font: kit.fonts.display || kit.fonts.sans,
            dir: 'left',
            carry: () => null,
            text,
            items: [Reflect.get(o, 'items')].flat().map(String),
          });
          reel.seams.set(seamKey(start), join);
          const drawing = join.make();
          kit.stage.appendChild(drawing.el);
          return { name: join.name, lead: join.lead, end: join.end, render: (t: number) => drawing.draw(t, null) };
        },
      };
    },
  };
}
