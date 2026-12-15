#!/usr/bin/env node
// Rebuild the two-page field guide for testing section membership and links.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = join(import.meta.dirname, 'sections');
const project = join(root, 'project');
const file = (name, source) => writeFileSync(join(project, name), source + '\n');
const routes = [
  ['Main.dc.html', 'Cedar Ridge', '2.8 mi', '1 h 20', 'Lake.dc.html', 'To the lake', '#e6ac6d', '#573e38', '#c56535'],
  ['Lake.dc.html', 'Opal Lake', '4.1 mi', '2 h 10', 'Main.dc.html', 'To the ridge', '#abd3c5', '#123f45', '#377f7d'],
  ['Pocket.dc.html', 'Cedar Ridge', '2.8 mi', '1 h 20', 'Main.dc.html', 'All routes', '#ded5b1', '#293f31', '#718459'],
];

function trail([, title, miles, time, other, label, sky, dark, light], index) {
  const lake = index === 1;
  const height = index === 2 ? 408 : 540;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Trail atlas / ${title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet><style>body{margin:0}</style></helmet>
<article style="height:${height}px;box-sizing:border-box;padding:24px;background:#fffcf3;color:${dark};font:14px Arial,sans-serif">
  <header style="display:flex;justify-content:space-between;text-transform:uppercase;font:bold 12px monospace;letter-spacing:1.8px">
    <span>Trail atlas</span><span>No. 0${index + 1}</span>
  </header>
  <svg viewBox="0 0 328 232" width="328" height="${height - 308}" preserveAspectRatio="xMidYMid slice" style="display:block;margin:22px 0" role="img" aria-label="${lake ? 'Moon above the lake' : 'Sunrise in the mountains'}">
    <rect width="328" height="232" rx="3" fill="${sky}"/>
    <circle cx="${lake ? 216 : 112}" cy="79" r="45" fill="#fff1c7"/>
    <path fill="${light}" d="M0 114 L64 79 L106 117 L194 42 L253 87 L287 65 L328 103 V232 H0Z"/>
    <path fill="${dark}" d="M0 88 L65 132 L118 106 L188 146 L256 98 L281 123 L328 91 V232 H0Z"/>
    ${lake
      ? '<path d="M0 158H328V232H0Z" fill="#7eb3ac"/><path d="M130 171H244 M184 185H273 M169 199H212 M75 209H144" stroke="#fff1c7" stroke-width="3"/>'
      : '<path d="M188 146 Q112 165 186 180 T155 232 H72 Q222 204 153 186 T188 146" fill="#fff1c7"/>'}
  </svg>
  <p style="margin:0;font:bold 11px monospace;letter-spacing:1.8px">${lake ? 'SHORELINE' : 'HIGH COUNTRY'}</p>
  <h1 style="margin:7px 0 14px;font:normal 45px Georgia,serif;letter-spacing:-1.5px">${title}</h1>
  <div style="display:flex;justify-content:space-between;border-top:1px solid ${dark};padding:14px 0 24px">
    <span>${miles} loop</span><span>${time} min</span>
  </div>
  <a href="${other}" style="display:flex;justify-content:space-between;padding:17px 20px;border-radius:3px;color:white;background:${dark};font-weight:bold;text-decoration:none">
    <span>${label}</span><span aria-hidden="true">&rarr;</span>
  </a>
</article>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":376,"height":${height}}}'>
class Component extends DCLogic {}
</script>
</body>
</html>`;
}

const canvas = {
  v: 3, title: 'Trail atlas', createdOnFiles: { v: 1, at: '2026-12-12T00:00:00Z' },
  pages: [{ id: 'routes', name: 'Routes' }, { id: 'print', name: 'Pocket edition' }],
  launch: { view: 'canvas', page: 'routes' }, cover: 'Lake.dc.html',
  boards: Object.fromEntries(routes.map(([file, title], i) => [file, {
    x: [0, 600, 160][i], y: i === 2 ? 92 : 0, w: 376, h: i === 2 ? 408 : 540, title,
    ...(i === 2 ? { page: 'print' } : { is_interactive: true }),
  }])),
  order: routes.map(([file]) => file),
  notes: {
    pair: { kind: 'section', name: 'Weekend loops', x: -80, y: -80, w: 1136, h: 700, color: 'teal' },
    forward: { kind: 'arrow', x: 398, y: 260, x2: 578, y2: 260, bendU: 0.6, bendV: -0.34, color: 'teal', stroke: 4 },
    back: { kind: 'arrow', x: 578, y: 292, x2: 398, y2: 292, bendU: 0.5, bendV: -0.22, color: 'teal', dash: 'dashed' },
    print: { kind: 'section', page: 'print', name: 'Trail maps', x: 0, y: -108, w: 1000, h: 768, color: 'green' },
    pocket: { kind: 'section', page: 'print', name: 'Pocket card', x: 80, y: 12, w: 536, h: 568, color: 'orange' },
    pin: { page: 'print', x: 665, y: 92, w: 245, text: 'Cedar Ridge is ready for a proof print.', locked: true },
  },
  designSystems: [],
};

mkdirSync(project, { recursive: true });
file('canvas.json', JSON.stringify(canvas, null, 2));
routes.forEach((route, index) => file(route[0], trail(route, index)));
execFileSync(process.execPath, [resolve(import.meta.dirname, '../../artifact-types/design/scripts/cli.mjs'), 'check', root], { stdio: 'inherit' });
