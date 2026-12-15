import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allLabel, decideChoices } from '../src/suggest/decide-choices.ts';

const card = (id: string, kind: 'agent' | 'mine' | 'other') => ({ id, agent: kind === 'agent', mine: kind !== 'other' });

describe('accepting or rejecting many suggestions at once', () => {
  it('is one row when fewer than two are open, or all are of one kind and the selection holds none or all', () => {
    assert.deepEqual(decideChoices([card('a', 'mine')], []), []);
    assert.deepEqual(decideChoices([card('a', 'other'), card('b', 'other')], []), []);
    assert.deepEqual(decideChoices([card('a', 'mine'), card('b', 'mine')], ['a', 'b']), []);
  });

  it('picks whose when they are of different kinds: the agent’s, yours, then everyone’s', () => {
    const choices = decideChoices([card('a', 'agent'), card('b', 'mine'), card('c', 'other')], []);
    assert.deepEqual(
      choices.map(choice => [choice.whose, choice.ids]),
      [
        ['agent', ['a']],
        ['mine', ['b']],
        ['everyone', ['a', 'b', 'c']],
      ],
    );
  });

  it('offers the selection first when it holds some of them', () => {
    const choices = decideChoices([card('a', 'mine'), card('b', 'mine'), card('c', 'mine')], ['b', 'x']);
    assert.deepEqual(
      choices.map(choice => [choice.whose, choice.ids]),
      [
        ['selection', ['b']],
        ['mine', ['a', 'b', 'c']],
      ],
    );
  });

  it('keeps Everyone’s beside the selection when they are all someone else’s', () => {
    const choices = decideChoices([card('a', 'other'), card('b', 'other')], ['a']);
    assert.deepEqual(
      choices.map(choice => [choice.whose, choice.ids]),
      [
        ['selection', ['a']],
        ['everyone', ['a', 'b']],
      ],
    );
  });

  it('names the row', () => {
    assert.equal(allLabel('accept', 3), 'Accept all 3');
    assert.equal(allLabel('reject', null), 'Reject suggestions');
  });
});
