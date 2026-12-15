import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileSlide, patchNodeStyle, removeNodes, serializeSlide } from '@openartifactsai/slides-core';
import { edgePosition, reconcileConnections } from '../src/lib/connections.ts';
import { nearestPorts } from '../src/render/anchors.ts';
import { bendAt, bendHandle, connectorData, routeConnector, type Point } from '../src/render/geometry.ts';
import { geometryXml } from '../src/services/export/ooxml.ts';

describe('connector geometry', () => {
  it('recovers the same bend after turning, translation, reflection or scaling', () => {
    const bend = { along: 0.38, across: -0.21 };
    for (let i = 0; i < 360; i++) {
      const a: Point = [200 - i / 3, 80 + i];
      const b: Point = [a[0] + 132 * Math.cos(i), a[1] + 132 * Math.sin(i)];
      assert.deepEqual(bendAt(a, b, bendHandle(a, b, bend)), bend);
    }
    assert.equal(bendAt([1, 1], [1, 1], [20, 20]), undefined);
    assert.equal(bendAt([0, 0], [90, 0], [20, 4], 4), undefined);
  });

  it('uses the control point for tangent heads, hit testing, stroke trimming and PowerPoint paths', () => {
    const path = routeConnector([0, 0], [400, 0], 'straight', 'filled', 'filled', { along: 0.5, across: 0.25 });
    assert.equal(connectorData(path), 'M0.00 0.00 Q200.00 200.00 400.00 0.00');
    assert.ok(path.heads.every((h) => h.dir[1] < 0));
    assert.notEqual(connectorData(path, 8), connectorData(path));
    assert.match(connectorData(path, 8), /Q/);
    const xml = geometryXml({ path: path.points, closed: false, quadratic: true }, { x: 0, y: 0, w: 400, h: 200 });
    assert.match(xml, /<a:quadBezTo><a:pt .*?\/><a:pt .*?\/><\/a:quadBezTo>/);
    assert.doesNotMatch(xml, /<a:lnTo>/);
    assert.deepEqual(nearestPorts([[0, 0], [20, 0]], [[20, 60], [25, 0]]), [[20, 0], [25, 0]]);
  });

  it('recognizes turning boxes and ignores the interior, outliers and invalid percentages', () => {
    const box = { x: 10, y: 10, w: 80, h: 40 };
    assert.deepEqual(edgePosition(box, 90, [50, 70]), [100, 50]);
    assert.deepEqual(edgePosition(box, 0, [9.5, 20]), [0, 25]);
    assert.equal(edgePosition(box, 0, [50, 20]), null);
    assert.equal(edgePosition(box, 0, [0, 20]), null);
    assert.equal(edgePosition(box, 0, [10, NaN]), null);
  });

  it('attaches a pre-existing end on movement then drops only the removed target', () => {
    const { slide } = compileSlide('<section id="s"><x-connector x1="150" y1="400" x2="800" y2="320" from="other"></x-connector><x-shape kind="rect" style="position:absolute;left:800px;top:300px;width:100px;height:80px"></x-shape></section>');
    const moved = reconcileConnections(slide, patchNodeStyle(slide, [1], { top: '420px' }));
    const edge = moved.children[0];
    assert.ok(edge?.kind === 'connector');
    assert.equal(edge.endTarget?.id, moved.children[1]?.id);
    assert.deepEqual(edge.endTarget?.position, [0, 25]);
    const deleted = reconcileConnections(moved, removeNodes(moved, [[1]]));
    assert.doesNotMatch(serializeSlide(deleted), / to=/);
    assert.match(serializeSlide(deleted), /from="other"/);
    assert.match(serializeSlide(moved), / to=/);
  });
});
