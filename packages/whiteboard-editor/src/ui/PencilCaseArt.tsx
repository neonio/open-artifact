/**
 * The pens standing in the drawing tools' case, drawn upright with the tip
 * at the top, and the nib previews of the Size choices. A pen's tip (or
 * body) takes its color; the tip grows with its size step.
 */

import { memo, type CSSProperties } from 'react';
import type { PenSlot, SizeStep } from '../lib/pen-kit.ts';

/** The art's box, case units. */
export const PEN_ART = { w: 40, h: 100 } as const;

/** How much of its widest a tip is at each step. */
const TIP_GROWTH: Readonly<Record<SizeStep, number>> = { 0: 0.3, 1: 0.62, 2: 1 };

const BODY = 'var(--wb-pen-body)';
const BAND = 'var(--wb-pen-band)';
const EDGE = 'var(--wb-pen-edge)';
const METAL = 'var(--wb-pen-metal)';
const WOOD = 'var(--wb-pen-wood)';
const RUBBER = 'var(--wb-pen-rubber)';

/** A number for path data. */
function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function Outlined({ d, fill }: { d: string; fill: string }) {
  return <path d={d} style={{ fill }} stroke={EDGE} strokeWidth={0.7} strokeLinejoin="round" />;
}

/** One pen's picture. */
export const PenArt = memo(function PenArt({ slot, ink, size, rubs }: { slot: PenSlot; ink: string; size: SizeStep; rubs: boolean }) {
  const grow = TIP_GROWTH[size];
  return (
    <svg aria-hidden="true" className="wb-case-art" viewBox={`0 0 ${String(PEN_ART.w)} ${String(PEN_ART.h)}`}>
      {slot === 'pen' ? <FinePen ink={ink} grow={grow} /> : null}
      {slot === 'pencil' ? <Crayon ink={ink} grow={grow} /> : null}
      {slot === 'marker' || slot === 'highlighter' ? <Marker ink={ink} grow={grow} /> : null}
      {slot === 'watercolor' ? <Brush ink={ink} grow={grow} /> : null}
      {slot === 'eraser' ? <EraserBlock grow={grow} rubs={rubs} /> : null}
    </svg>
  );
});

function FinePen({ ink, grow }: { ink: string; grow: number }) {
  const half = 0.8 + 1.6 * grow;
  return (
    <>
      <Outlined d="M13 30h14v66a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3z" fill={BODY} />
      <rect x={13} y={30} width={14} height={11} style={{ fill: BAND }} />
      <Outlined d={`M13 30L${n(20 - half - 1.5)} 12h${n(2 * half + 3)}L27 30z`} fill={METAL} />
      <Outlined d={`M${n(20 - half)} 12L${n(20 - half * 0.6)} 4h${n(half * 1.2)}L${n(20 + half)} 12z`} fill={ink} />
      <rect x={24.5} y={46} width={1.6} height={28} rx={0.8} style={{ fill: BAND }} />
    </>
  );
}

function Crayon({ ink, grow }: { ink: string; grow: number }) {
  const top = 9 - 4 * grow;
  const flat = 1.5 + 4.5 * grow;
  return (
    <>
      <Outlined d={`M11 26Q12 ${n(top + 8)} ${n(20 - flat)} ${n(top)}h${n(2 * flat)}Q28 ${n(top + 8)} 29 26z`} fill={ink} />
      <Outlined d="M11 26h18v71a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2z" fill={ink} />
      <rect x={11} y={38} width={18} height={50} style={{ fill: BODY }} opacity={0.88} />
      <path d="M11 44h18M11 82h18" stroke={ink} strokeWidth={2} />
      <path d="M15 52v22M20 52v22M25 52v22" stroke={EDGE} strokeOpacity={0.25} strokeWidth={0.6} />
    </>
  );
}

function Marker({ ink, grow }: { ink: string; grow: number }) {
  const reach = 4 + 6 * grow;
  return (
    <>
      <Outlined d="M9 34h22v60a5 5 0 0 1-5 5H14a5 5 0 0 1-5-5z" fill={BODY} />
      <rect x={9} y={34} width={22} height={9} style={{ fill: ink }} />
      <Outlined d="M13 34l2-12h10l2 12z" fill={BAND} />
      <Outlined d={`M16 22v${n(-reach)}l8 ${n(-3 - reach * 0.4)}V22z`} fill={ink} />
    </>
  );
}

function Brush({ ink, grow }: { ink: string; grow: number }) {
  const spread = 2.4 + 3.2 * grow;
  return (
    <>
      <Outlined d="M17 44h6l1.5 52a3 3 0 0 1-3 3h-3a3 3 0 0 1-3-3z" fill={WOOD} />
      <Outlined d="M16 44l1-16h6l1 16z" fill={METAL} />
      <path d="M17 34h6M17 39h6" stroke={EDGE} strokeOpacity={0.35} strokeWidth={0.6} />
      <Outlined d={`M17 28C${n(20 - spread)} 20 ${n(20 - spread * 0.4)} 10 20 3C${n(20 + spread * 0.4)} 10 ${n(20 + spread)} 20 23 28z`} fill={ink} />
    </>
  );
}

function EraserBlock({ grow, rubs }: { grow: number; rubs: boolean }) {
  const top = 16 - 8 * grow;
  return (
    <>
      <Outlined d={`M11 ${n(top + 4)}a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4V40H11z`} fill={RUBBER} />
      {rubs ? null : <rect x={8} y={top - 3} width={24} height={44 - top} rx={6} fill="none" stroke={EDGE} strokeWidth={0.9} strokeDasharray="2.5 2" />}
      <Outlined d="M10 36h20v60a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3z" fill={BAND} />
      <path d="M10 46h20M10 50h20" stroke={EDGE} strokeOpacity={0.3} strokeWidth={0.6} />
    </>
  );
}

/** Nib sizes of the Size choices, px: a round tip, a marker's chisel, the eraser's ring. */
const NIB_PX = { dot: [6, 10, 15], chisel: [10, 13, 16], ring: [7, 11, 15] } as const;

/** A Size choice's picture: the tip the step lays down, in the pen's color. */
export function NibPreview({ slot, step, paint }: { slot: PenSlot; step: SizeStep; paint: string }) {
  let style: CSSProperties;
  if (slot === 'eraser') style = { width: NIB_PX.ring[step], height: NIB_PX.ring[step], border: '1.25px solid currentColor' };
  else if (slot === 'marker' || slot === 'highlighter') style = { width: 6, height: NIB_PX.chisel[step], borderRadius: 2, rotate: '12deg', background: paint };
  else style = { width: NIB_PX.dot[step], height: NIB_PX.dot[step], background: paint };
  return <span aria-hidden="true" className="wb-case-nib" style={style} />;
}
