#!/usr/bin/env node
// Rebuild the three-page route guide and validate it with the installed editor.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const cli = path.resolve(import.meta.dirname, '../../artifact-types/slides/scripts/cli.mjs');
const root = path.join(import.meta.dirname, 'ferry');
const out = path.join(root, 'project');

const deck = {
  v: 5,
  createdOnFiles: { v: 1, at: '2026-12-12T12:00:00Z' },
  title: 'The evening ferry',
  lists: 'css',
  format: { v: 1, shared: ['project/deck.css'] },
  cover: 'route',
  order: ['route', 'boarding', 'timetable'],
  sections: { crossing: { description: 'Crossing the bay', start: 'route' } },
  faces: {},
  designSystems: [],
};

const css = `section { background:#faf8ee; color:#153949; font-family:Arial, sans-serif; }
.kicker, .foot { position:absolute; left:126px; width:1400px; font-size:27px; font-weight:700; color:#23655a; letter-spacing:3px; }
.kicker { top:94px; }
.foot { top:942px; }
h1 { position:absolute; left:120px; top:166px; width:1640px; font-size:90px; font-weight:600; }
.lead { position:absolute; left:126px; top:305px; width:1668px; font-size:39px; }
.caption { position:absolute; left:126px; width:1668px; font-size:32px; }
.stop { position:absolute; top:492px; width:420px; height:168px; background:#153949; }
.stop > p { color:#faf8ee; font-size:44px; text-align:center; }
.sail { border:9px solid #1e7368; }
.steps > li { margin-bottom:24px; }
ol > li::marker { color:#ac491e; }
.steps ul > li::marker { color:#23655a; }
th { padding:20px; color:#ffffff; width:32%; }
td { padding:20px; }
`;

const route = `<section id="route">
  <p class="kicker">BAY LINE / ROUTE</p>
  <h1>The evening ferry</h1>
  <p class="lead">One boat calls at three piers. Stay aboard at Pine Island for the lighthouse.</p>
  <x-shape id="quay" class="stop" kind="rounded" style="left:120px"><p>North Quay</p></x-shape>
  <x-shape id="island" class="stop" kind="rounded" style="left:750px;background:#f2b875"><p style="color:#153949">Pine Island</p></x-shape>
  <x-shape id="point" class="stop" kind="rounded" style="left:1380px"><p>Light Point</p></x-shape>
  <x-connector class="sail" x1="540" y1="576" x2="750" y2="576" from="quay right" to="island left" bend="0.5 -0.25"></x-connector>
  <x-connector class="sail" x1="1170" y1="576" x2="1380" y2="576" from="island right" to="point left" bend="0.5 0.25"></x-connector>
  <p class="caption" style="top:766px">The trip takes <b>40 minutes</b>, including the stop at Pine Island.</p>
  <p class="foot">EVENING SERVICE / 01</p>
  <aside>Point out the lighthouse on the eastern tip of Light Point.</aside>
</section>
`;

const boarding = `<section id="boarding">
  <p class="kicker">BAY LINE / BOARDING</p>
  <h1>Meet at the blue gate</h1>
  <p class="lead">Gates close five minutes before departure. The crew checks tickets at the ramp.</p>
  <ol class="steps" reversed start="3" style="position:absolute;left:132px;top:428px;width:940px;font-size:42px;line-height:1.4">
    <li>Find your departure board.</li>
    <li>Get your ticket ready.
      <ul style="list-style-type:square;font-size:34px;color:#23655a;margin-top:12px">
        <li>Turn up your screen brightness.</li>
        <li>Keep both hands free on the ramp.</li>
      </ul>
    </li>
    <li>Follow the blue rail.</li>
  </ol>
  <div style="position:absolute;left:1180px;top:415px;width:614px;height:380px;box-sizing:border-box;border-radius:24px;background:#153949;padding:54px;display:flex;flex-direction:column;gap:24px">
    <p style="font-size:27px;letter-spacing:3px;font-weight:700;color:#f2b875">BOARDING PASS</p>
    <pre style="font-size:36px;line-height:1.6;color:#faf8ee">North Quay
  Gate B   /   18:00
  Upper deck</pre>
  </div>
  <p class="foot">EVENING SERVICE / 02</p>
  <aside>The sample ticket shows the first evening departure.</aside>
</section>
`;

const timetable = `<section id="timetable">
  <p class="kicker">BAY LINE / TIMETABLE</p>
  <h1>Choose a sailing</h1>
  <p class="lead">The last boat leaves North Quay at 20:00 and reaches Light Point at 20:40.</p>
  <table style="position:absolute;left:126px;top:422px;width:1668px;font-size:38px">
    <thead style="background:#153949"><tr><th style="width:36%">North Quay</th><th>Pine Island</th><th>Light Point</th></tr></thead>
    <tbody>
      <tr><td>18:00</td><td>18:20</td><td>18:40</td></tr>
      <tr style="background:#d9ebe2"><td>19:00</td><td>19:20</td><td>19:40</td></tr>
      <tr style="font-weight:600"><td style="background:#f8cd9c"><b>20:00</b> <i>Last boat</i></td><td>20:20</td><td>20:40</td></tr>
    </tbody>
  </table>
  <p class="caption" style="top:849px">Check the <a href="https://example.org/ferry"><b>Bay Line</b> service page</a> before leaving home.</p>
  <p class="foot">EVENING SERVICE / 03</p>
  <aside>Read the departure times in the first column.</aside>
</section>
`;

mkdirSync(path.join(out, 'slides'), { recursive: true });
writeFileSync(path.join(out, 'deck.json'), JSON.stringify(deck, null, 2) + '\n');
writeFileSync(path.join(out, 'deck.css'), css);
for (const [id, page] of Object.entries({ route, boarding, timetable })) {
  writeFileSync(path.join(out, 'slides', id + '.html'), page);
}
execFileSync(process.execPath, [cli, 'check', root], { stdio: 'inherit' });
