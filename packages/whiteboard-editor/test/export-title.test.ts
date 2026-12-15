/** The title an export is named after: the host's own name for the board, while the board keeps its title. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportTitleOf, hostNameAfter } from '../src/lib/export-title.ts';

describe('export title', () => {
  it("names exports after the host's own name for the board", () => {
    const known = hostNameAfter(null, '  Roadmap 2027 ');
    assert.equal(exportTitleOf(known, 'Untitled board').title, 'Roadmap 2027');
  });

  it('keeps the board title when the host gives a name nobody chose', () => {
    for (const name of ['', 'Untitled', 'Whiteboard', 'Slides', 'Design', 'Migrated Design', 'Motion', 'Design System']) {
      const known = hostNameAfter(null, name);
      assert.equal(known, null, name);
      assert.equal(exportTitleOf(known, 'Team map').title, 'Team map');
    }
  });

  it('goes back to the board title once the board is renamed after the host named it', () => {
    let known = hostNameAfter(null, 'Roadmap 2027');
    let next = exportTitleOf(known, 'Draft');
    assert.equal(next.title, 'Roadmap 2027');
    known = hostNameAfter(next.known, 'Roadmap 2027');
    next = exportTitleOf(known, 'Draft');
    assert.equal(next.title, 'Roadmap 2027', 'the same host name keeps what was known');
    next = exportTitleOf(hostNameAfter(next.known, 'Roadmap 2027'), 'Final plan');
    assert.equal(next.title, 'Final plan');
  });

  it('starts again when the host gives another name', () => {
    const first = exportTitleOf(hostNameAfter(null, 'Roadmap'), 'Draft');
    const renamed = exportTitleOf(hostNameAfter(first.known, 'Roadmap'), 'Final plan');
    assert.equal(renamed.title, 'Final plan');
    assert.equal(exportTitleOf(hostNameAfter(renamed.known, 'Q3 roadmap'), 'Final plan').title, 'Q3 roadmap');
    assert.equal(exportTitleOf(hostNameAfter(renamed.known, 'Untitled'), 'Final plan').title, 'Final plan');
  });
});
