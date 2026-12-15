#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const dir = import.meta.dirname;
const output = join(dir, 'crossings');
const data = join(dir, '../../artifact-types/data/scripts/cli.mjs');
const invoke = (args, input) => execFileSync(process.execPath, [data, ...args], { encoding: 'utf8', input });
if (!existsSync(data)) throw new Error('Build the Data editor first.');
if (existsSync(join(output, '.artifact-server.json'))) throw new Error('Close the dashboard first.');

const body = `<meta name="dash-one-writer">
<style>
  .canal { max-width: 48rem; margin: auto; padding: clamp(14px,4vw,36px); font: 16px/1.5 system-ui,sans-serif }
  .canal h1 { font: 540 clamp(26px,5vw,44px)/1.2 Georgia,serif; margin: 2px 0 20px }
  .canal h2 { font-size: 18px; margin: 0 0 12px }
  .canal p { margin: 10px 0 0 }
  .canal article { border: 1px solid #8885; border-radius: 14px; padding: 20px; margin-top: 16px }
  .canal button { cursor: pointer; padding: 8px 14px; border-radius: 20px; font: inherit }
  .canal [aria-selected="true"] { background: #155e56; color: #fff }
  .canal svg,.canal table { width: 100%; color: inherit }
  .canal th, .canal td { border-top: 1px solid #8884; padding: 5px 0; text-align: start }
  .canal td + td,.canal th + th { text-align: end; font-variant-numeric: tabular-nums }
</style>
<main class="canal">
  <small>CANAL DISTRICT / 7\u20139 AM</small>
  <h1>Bridges by bike</h1>
  <div role="tablist" aria-label="Bike survey">
    <button id="story" role="tab" aria-controls="report" aria-selected="true">Report</button>
    <button id="figures" role="tab" aria-controls="breakdown" aria-selected="false">Counts</button>
  </div>
  <section id="report" role="tabpanel" aria-labelledby="story">
    <article id="headline"><h2>Across the canal</h2>
      <p id="total">We counted <strong data-source="sum" data-draw="total">\u2026</strong> bicycles in two hours.</p>
      <p id="morning">The caf\u00e9 <i>stop</i> opened at seven.</p>
    </article>
    <article id="fieldwork"><h2>Counting from the bank</h2>
      <p id="afternoon">Meet at the Caf\u00e9 stop after the shift.</p>
      <p>Bridge map \u00b7 \u8857\u533a\u5730\u56fe \u00b7 \u307e\u3061\u306e\u5730\u56f3</p>
    </article>
    <article id="access"><h2>Route notes</h2><p>Walk your bike down the last ramp.</p></article>
  </section>
  <section id="breakdown" role="tabpanel" aria-labelledby="figures" hidden>
    <article id="traffic" data-embeddable><h2>Bicycles per bridge</h2>
      <div data-source="bikes"><svg aria-label="Bike counts" viewBox="0 0 360 140" data-draw="bars"></svg></div>
    </article>
    <article id="counts" data-embeddable><h2>Morning survey</h2>
      <table data-source="bikes" data-row-key="bridge">
        <thead><tr><th data-field="bridge">Bridge</th><th data-field="bikes">Bikes</th></tr></thead>
        <tbody data-draw="cells"></tbody>
      </table>
    </article>
  </section>
</main>
<script src="counts.js"></script>`;

const logic = `const choices = document.querySelectorAll('.canal button');
function select(tab) {
  for (const option of choices) {
    document.getElementById(option.getAttribute('aria-controls')).hidden = option !== tab;
    option.setAttribute('aria-selected', String(option === tab));
  }
}
for (const tab of choices) {
  if (location.hash === '#' + tab.getAttribute('aria-controls')) select(tab);
  tab.onclick = () => {
    select(tab);
    dash.setLink(tab.getAttribute('aria-controls'));
  };
}
dash.calc('sum', {
  inputs: ['bikes'],
  fn: rows => rows.reduce((acc, item) => acc + Number(item.bikes), 0)
});
dash.draw('total', node => node.textContent = dash.data('sum').data ?? '\u2026');
function counts() {
  const current = dash.data('bikes');
  return current.status === 'ok' ? current.data : [];
}
dash.draw('bars', node => {
  const bars = d3.select(node).selectAll('g').data(counts()).join('g');
  bars.attr('transform', (_, i) => 'translate(0 ' + (i * 34) + ')');
  bars.selectAll('text').data(d => [d]).join('text').attr('fill', 'currentColor').attr('y', 17).text(d => d.bridge);
  bars.selectAll('rect').data(d => [d]).join('rect').attr('x', 96).attr('height', 22)
    .attr('width', d => Number(d.bikes) / 2).attr('fill', d => d.bridge === 'Union' ? '#cb712d' : '#26847a');
});
dash.draw('cells', node => {
  const lines = d3.select(node).selectAll('tr').data(counts()).join('tr');
  lines.selectAll('td').data(d => [d.bridge, d.bikes]).join('td').text(d => d);
});`;

for (const folder of ['_blobs', 'db']) rmSync(join(output, folder), { force: true, recursive: true });
const result = invoke(['upload', output, join(dir, 'counts.csv')]);
const url = result.match(/\/_blob\/[\w.-]+/)?.[0];
if (!url) throw new Error(result);
const survey = {
  title: 'Bike survey',
  description: 'Fictional weekday morning counts at four canal bridges.',
  source: { kind: 'file', url, format: 'csv', name: 'counts.csv' },
  updated: { at: '2026-04-22T12:00:00Z', by: 'Canal District' },
  fixed: true,
};
const documents = [
  ['dash/meta', { title: 'Bridges by bike' }],
  ['datasets/bikes', survey],
  ['files/index.html', { text: body }],
  ['files/counts.js', { text: logic }],
];
invoke(['write-db', output, '-'], JSON.stringify(documents.map(([path, data]) => ({ op: 'set', path, data }))));
process.stdout.write(invoke(['check', output]));
