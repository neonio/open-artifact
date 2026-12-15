import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderVisual, setVisualText, type VisualChart, type VisualMark, type VisualRow } from '../src/index.ts';

function graph(
  marks: VisualMark[],
  changes: Partial<VisualChart> = {},
  rows: VisualRow[] = [
    { week: 'W1', amount: 4, actual: 6, region: 'East', cost: 3 },
    { week: 'W2', amount: 8, actual: 12, region: 'West', cost: 5 },
  ],
) {
  const definition: VisualChart = {
    kind: 'chart',
    source: 'rows',
    title: 'Sales',
    axes: { x: [{ type: 'band', column: 'week', title: 'Week' }] },
    marks,
    ...changes,
  };
  return { definition, sources: { rows: { kind: 'data', data: rows } } };
}
const bar: VisualMark = { type: 'bar', y: 'amount' };
const chart = graph([bar]);
const draw = (elements: string, attrs = '') => ({ svg: `<svg viewBox="0 0 760 178" aria-label="Plan" ${attrs}>${elements}</svg>` });

describe('drawings in a document', () => {
  it('carries a standalone SVG and the source row and column of a plotted value', () => {
    const result = renderVisual(chart);
    assert.equal(result.title, 'Sales');
    assert.match(result.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]+role="img"/);
    assert.match(result.svg, /data-text-id="title"/);
    assert.match(result.svg, /data-source="rows" data-column="amount" data-row="1"/);
    assert.deepEqual(renderVisual(chart), result);
  });

  it('renders bars, lines, points, bands, tiles and a reference value', () => {
    const mixed = graph(
      [
        { type: 'bar', y: ['cost', 'amount'], labels: [{ kind: 'column', column: 'amount' }] },
        { type: 'line', y: 'actual', title: 'Actual', whisker: ['cost', 'actual'] },
        { type: 'point', y: 'cost', size: 'amount' },
        { type: 'area', y: ['amount', 'actual'] },
      ],
      { annotations: [{ kind: 'rule', axis: 'y', value: 'cost', labels: [{ kind: 'text', text: 'Limit' }] }] },
    );
    const { svg } = renderVisual(mixed);
    assert.match(svg, /<polygon /);
    assert.match(svg, /<circle /);
    assert.match(svg, /stroke-dasharray=/);
    assert.match(svg, />Limit</);
    assert.match(renderVisual(graph([{ type: 'tile', y: 'region', shade: 'amount' }])).svg, />East</);
    assert.match(renderVisual(graph([bar], { orient: 'horizontal' })).svg, /data-column="amount"/);
    assert.match(renderVisual(graph([bar], { columns: [{ by: 'region' }], wrap: 2 })).svg, /data-anchor="panel-1"/);
  });

  it('orders bands, gives split series a legend, and handles divergent stacks with missing cells', () => {
    const spec = graph(
      [{ ...bar, stack: { by: 'region' } }],
      { axes: { x: [{ type: 'band', column: 'week', order: { kind: 'list', values: ['W2', 'W1'] } }] } },
      [
        { week: 'W1', amount: 3, region: 'West' },
        { week: 'W2', amount: null, region: 'East' },
        { week: 'W1', amount: -2, region: 'East' },
      ],
    );
    const { svg } = renderVisual(spec);
    assert.ok(svg.indexOf('>W2<') < svg.indexOf('>W1<'));
    assert.match(svg, />East</);
    assert.doesNotMatch(svg, /data-column="amount" data-row="1"/);
    assert.doesNotMatch(svg, /NaN|Infinity/);
  });

  it('accepts separate units, time labels and a logarithmic scale', () => {
    const spec = graph(
      [
        { type: 'line', y: 'cost' },
        { type: 'point', y: 'ratio', axis: 1 },
      ],
      {
        axes: {
          x: [{ type: 'time', column: 'when', format: { kind: 'time', spec: '%b %Y' } }],
          y: [
            { type: 'log', title: 'Cost', format: { kind: 'number', prefix: '$' } },
            { side: 'after', title: 'Share', format: { kind: 'number', spec: '.1%' } },
          ],
        },
      },
      [
        { when: '2026-03-01', cost: 25, ratio: 0.04 },
        { when: '2026-05-01', cost: 50, ratio: 0.08 },
      ],
    );
    const { svg } = renderVisual(spec);
    assert.match(svg, />Mar 2026</);
    assert.match(svg, />8\.0%</);
    assert.match(svg, />Share</);
  });

  it('keeps a missing month open in a monthly series', () => {
    const { svg } = renderVisual(
      graph(
        [bar],
        {
          axes: { x: [{ type: 'time', column: 'date', period: 'month', format: { kind: 'time', spec: '%b' } }] },
        },
        [
          { date: '2026-01-01', amount: 3 },
          { date: '2026-03-01', amount: 5 },
        ],
      ),
    );
    assert.match(svg, />Feb</);
    assert.equal((svg.match(/<rect [^>]*data-column="amount"/g) ?? []).length, 2);
  });

  it('a stat has a single row; a table has a single value per position', () => {
    const single = {
      definition: { kind: 'stat', title: 'Orders', source: 'rows', column: 'amount', deltas: [{ column: 'trend' }] },
      sources: { rows: { kind: 'data', data: [{ amount: 48, trend: 5 }] } },
    };
    assert.match(renderVisual(single).svg, />48</);
    assert.match(renderVisual(single).svg, />[+]5 /);
    assert.throws(() => renderVisual({ ...single, sources: chart.sources }), /one row/);
    const table = {
      sources: chart.sources,
      definition: { kind: 'table', source: 'rows', rows: [{ by: 'region' }], cells: [{ kind: 'column', column: 'amount', title: 'Sales' }] },
    };
    assert.match(renderVisual(table).svg, />West</);
    assert.match(renderVisual(table).svg, /data-text-id="cell-0"/);
  });

  it('keeps label changes separate from data and refuses unknown ids', () => {
    const input = graph([{ ...bar, title: 'Count' }]);
    const renamed = setVisualText(input, 'mark-0', 'Views');
    assert.match(renderVisual(renamed).svg, />Views</);
    assert.match(renderVisual(input).svg, />Count</);
    assert.match(renderVisual(setVisualText(input, 'x-title', 'Week number')).svg, />Week number</);
    assert.throws(() => setVisualText(input, 'amount', '0'), /No label/);
    assert.throws(() => setVisualText(input, 'title', 'a'.repeat(41)), /title/);
  });

  it('escapes row data, titles and source names even in attributes', () => {
    const input = graph([bar], { title: 'A & "B" <C>' }, [{ week: '<script/>', amount: 1 }]);
    input.definition.source = 'x"><img/>';
    const result = renderVisual({ ...input, sources: { [input.definition.source]: input.sources.rows } });
    assert.doesNotMatch(result.svg, /<(?:script|img)/i);
    assert.match(result.svg, /A &amp; &quot;B&quot; &lt;C&gt;/);
    assert.match(result.svg, /data-source="x&quot;&gt;&lt;img\/&gt;"/);
  });

  it('validates keys, references, bounds and row counts before drawing', () => {
    const wrong = (patch: object) => renderVisual({ ...chart, definition: { ...chart.definition, ...patch } });
    assert.throws(() => wrong({ sort: true }), /sort/);
    assert.throws(() => wrong({ marks: [{ ...bar, color: 'red' }] }), /color/);
    assert.throws(() => wrong({ marks: [{ ...bar, y: 'missing' }] }), /missing/);
    assert.throws(() => wrong({ marks: [{ ...bar, source: 'constructor' }] }), /Missing source/);
    assert.throws(() => wrong({ axes: { ...chart.definition.axes, y: [{ max: 1 }] } }), /maximum/);
    assert.throws(() => wrong({ marks: [{ ...bar, axis: 1 }] }), /second/);
    assert.throws(() => wrong({ axes: { x: [{ type: 'band', column: 'week', order: { kind: 'list', values: ['W1'] } }] } }), /all categories/);
    assert.throws(() => renderVisual(graph([bar], {}, Array(5001).fill({ amount: 2, week: 'W' }))), /5000/);
    assert.throws(() => renderVisual(graph([bar], {}, [{ week: 'W', amount: Infinity }])), /numbers/);
    assert.throws(() => renderVisual({ svg: '<svg/>', definition: chart.definition }), /definition/);
  });

  it('prints a diagram from checked geometry, local arrows and editable lines', () => {
    const input = draw(`<defs><marker id="arrow" orient="auto" markerWidth="5" markerHeight="5"><path d="M0 0L5 5L0 5z"/></marker></defs>
      <g data-anchor="work" transform="translate(3, 9)"><rect x="5" y="0" width="10" height="8" fill="#eee"/>
        <line x1="5" y1="5" x2="5" y2="10" marker-end="url(#arrow)"/>
        <text data-text-id="title" x="2" y="3">Plan</text>
        <text><tspan data-text-id="line">Now &amp; then</tspan></text>
      </g>`);
    const { svg, height, width, title } = renderVisual(input);
    assert.deepEqual([width, height, title], [760, 178, 'Plan']);
    assert.match(svg, /xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(svg, /data-anchor="work"/);
    assert.equal(renderVisual({ svg }).svg, svg);
    const updated = setVisualText(input, 'title', 'Flight');
    assert.equal(renderVisual(updated).title, 'Flight');
    assert.match(renderVisual(updated).svg, /Now &amp; then/);
    assert.match(renderVisual(setVisualText(input, 'line', '<script>&"')).svg, /&lt;script&gt;&amp;&quot;/);
    assert.throws(() => setVisualText(input, 'missing', 'Other'), /No label/);
  });

  it('refuses active elements, style, external URLs, invalid markup and ambiguous labels', () => {
    for (const snippet of [
      '<script>run()</script>',
      '<image href="https://example.org"/>',
      '<use href="#item"/>',
      '<foreignObject/>',
      '<style/>',
      '<animate/>',
      '<g onload="run()"/>',
      '<g style="cursor:url(x)"/>',
      '<g xmlns="http://www.w3.org/1999/xhtml"/>',
      '<g transform="url(#svg)"/>',
      '<rect fill="url(https://example.org)"/>',
      '<path marker-end="url(#abc)"/>',
      '<defs><marker id="abc"><path marker-end="url(#abc)"/></marker></defs>',
      '<!DOCTYPE svg>',
      '<text data-text-id="x">&external;</text>',
      '<g></rect>',
      '<g>',
      '<svg/>',
      '</svg><svg>',
      '<g role="img" role="img"/>',
      '<text>missing id</text>',
      '<text data-text-id="a">a</text><text data-text-id="a">b</text>',
      '<text data-text-id="x"><tspan data-text-id="y">A</tspan></text>',
      '<text data-text-id="x">a\\u0000</text>'.replace('\\u0000', '\0'),
      '<g>'.repeat(33),
      '<path/>'.repeat(3001),
      ' '.repeat(262144),
    ])
      assert.throws(() => renderVisual(draw(snippet)), Error, snippet.slice(0, 60));
    assert.throws(() => renderVisual({ svg: '<svg aria-label="x" viewBox="0 0 50000 20"/>' }), /viewBox/);
  });
});
