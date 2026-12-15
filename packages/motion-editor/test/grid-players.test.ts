import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { LoadTurns, ParkingLot, PARKED_MS } from '../src/versions/film-pool.ts';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('the grid’s players loading', () => {
  it('load two at a time, the lowest rank first when one is free', async () => {
    const turns = new LoadTurns();
    const started: string[] = [];
    const finish = new Map<string, () => void>();
    for (const [name, rank] of [['c', 2], ['a', 0], ['d', 3], ['b', 1]] as const) {
      turns.queue(
        () => rank,
        () =>
          new Promise<void>((done) => {
            started.push(name);
            finish.set(name, done);
          }),
      );
    }
    await tick();
    assert.deepEqual(started, ['a', 'b']);
    finish.get('b')?.();
    await tick();
    await tick();
    assert.deepEqual(started, ['a', 'b', 'c']);
    assert.equal(turns.running, 2);
  });

  it('give up the turn, or the place in line', async () => {
    const turns = new LoadTurns(1);
    const started: string[] = [];
    const leaveFirst = turns.queue(() => 0, () => new Promise<void>(() => started.push('first')));
    const leaveSecond = turns.queue(() => 1, () => new Promise<void>(() => started.push('second')));
    turns.queue(() => 2, () => new Promise<void>(() => started.push('third')));
    await tick();
    leaveSecond();
    leaveFirst();
    await tick();
    assert.deepEqual(started, ['first', 'third']);
  });
});

describe('the grid’s players parked', () => {
  const player = (moves = true) => {
    const seen = { at: '', disposed: false };
    return {
      seen,
      moveTo(place: string) {
        if (!moves) return false;
        seen.at = place;
        return true;
      },
      dispose() {
        seen.disposed = true;
      },
    };
  };

  it('are taken back as they were by a board coming back', () => {
    const lot = new ParkingLot(() => 'lot');
    const one = player();
    assert.equal(lot.park('a', one), true);
    assert.equal(one.seen.at, 'lot');
    assert.equal(lot.reuse('a', 'board'), one);
    assert.equal(one.seen.at, 'board');
    assert.equal(lot.reuse('a', 'board'), null);
  });

  it('are let go after a while, or when another takes their place', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const lot = new ParkingLot(() => 'lot');
      const first = player();
      const second = player();
      lot.park('a', first);
      lot.park('a', second);
      assert.equal(first.seen.disposed, true);
      mock.timers.tick(PARKED_MS);
      assert.equal(second.seen.disposed, true);
      assert.equal(lot.size, 0);
    } finally {
      mock.timers.reset();
    }
  });

  it('are not kept where the browser cannot move them', () => {
    const lot = new ParkingLot(() => 'lot');
    assert.equal(lot.park('a', player(false)), false);
    assert.equal(lot.size, 0);
  });
});
