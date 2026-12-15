import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cannotTurnMessage, turnedMessage } from '../src/services/announce.ts';

describe('what turning says', () => {
  it('says a turn by an amount, with its side', () => {
    assert.equal(turnedMessage(15), 'Rotated 15 degrees right');
    assert.equal(turnedMessage(-1), 'Rotated 1 degree left');
    assert.equal(turnedMessage(180), 'Rotated 180 degrees');
  });

  it('says where one item ended up, and upright as 0 degrees', () => {
    assert.equal(turnedMessage(15, 30), 'Rotated to 30 degrees right');
    assert.equal(turnedMessage(-15, -1), 'Rotated to 1 degree left');
    assert.equal(turnedMessage(90, 180), 'Rotated to 180 degrees');
    assert.equal(turnedMessage(-15, 0), 'Rotated to 0 degrees');
  });

  it('names the kinds that cannot turn, at most four', () => {
    assert.equal(cannotTurnMessage([]), '');
    assert.equal(cannotTurnMessage(['container']), 'Sections can\u2019t be rotated.');
    assert.equal(cannotTurnMessage(['timer']), 'Shared timers can\u2019t be rotated.');
    assert.equal(cannotTurnMessage(['table', 'html']), 'Tables and web embeds can\u2019t be rotated.');
    assert.equal(cannotTurnMessage(['html', 'table', 'container']), 'Web embeds, tables and sections can\u2019t be rotated.');
    assert.equal(cannotTurnMessage(['container', 'table', 'html', 'timer']), 'Sections, tables, web embeds and shared timers can\u2019t be rotated.');
  });
});
