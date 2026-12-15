import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FileQueue } from '../src/clips/file-queue.ts';

const closed = { open: false, listTakes: false, agentWorking: false };

describe('files dropped while the add dialog is busy', () => {
  it('wait until the dialog is closed, then go one group at a time, in order', () => {
    const queue = new FileQueue<string>();
    queue.push('a.mp4', false);
    queue.push('b.mp4', false);
    assert.equal(queue.take({ open: true, listTakes: false, agentWorking: false }), null);
    assert.equal(queue.take(closed), 'a.mp4');
    assert.equal(queue.take(closed), 'b.mp4');
    assert.equal(queue.take(closed), null);
  });

  it('join the list of several files once it takes more, if they came while it showed', () => {
    const queue = new FileQueue<string>();
    queue.push('c.mp4', true);
    assert.equal(queue.take({ open: true, listTakes: false, agentWorking: false }), null, 'a row is being trimmed');
    assert.equal(queue.take({ open: true, listTakes: true, agentWorking: false }), 'c.mp4');
    queue.push('d.mp4', false);
    assert.equal(queue.take({ open: true, listTakes: true, agentWorking: false }), null, 'came while one file was trimmed');
  });

  it('hold everything while the agent works', () => {
    const queue = new FileQueue<string>();
    queue.push('e.mp4', false);
    assert.equal(queue.take({ ...closed, agentWorking: true }), null);
    assert.equal(queue.size, 1);
  });
});
