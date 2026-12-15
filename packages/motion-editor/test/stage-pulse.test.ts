import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { FRAMES_FORGET_REMAKES, REMAKES_FORGOTTEN_MS, STAGE_PULSE, STAGE_REMAKES, StagePulse, type EchoFrame } from '../src/engine/stage-pulse.ts';

interface Rig {
  pulse: StagePulse;
  pings: number;
  remakes: number;
  echoes: Array<{ answer: () => void; disposed: boolean; calls: number }>;
  watching: boolean;
  clock: number;
}

function rig(): Rig {
  const state: Rig = { pulse: null as never, pings: 0, remakes: 0, echoes: [], watching: true, clock: 0 };
  state.pulse = new StagePulse({
    ping: () => void (state.pings += 1),
    makeEcho: (onEcho): EchoFrame => {
      const echo = { answer: onEcho, disposed: false, calls: 0 };
      state.echoes.push(echo);
      return { call: () => void (echo.calls += 1), dispose: () => void (echo.disposed = true) };
    },
    remake: () => void (state.remakes += 1),
    watching: () => state.watching,
    now: () => state.clock,
  });
  return state;
}

describe('the stage heartbeat', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    mock.method(console, 'info', () => {});
  });
  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
  });

  it('leaves a stage that keeps talking alone', () => {
    const r = rig();
    r.pulse.start();
    for (let beat = 0; beat < 5; beat += 1) {
      r.pulse.heard();
      mock.timers.tick(STAGE_PULSE.beatMs);
    }
    assert.equal(r.pings, 0);
    r.pulse.stop();
  });

  it('pings a quiet stage, and an answer ends the check with no echo', () => {
    const r = rig();
    r.pulse.start();
    mock.timers.tick(STAGE_PULSE.beatMs);
    assert.equal(r.pings, 1);
    r.pulse.heard();
    mock.timers.tick(STAGE_PULSE.answerMs * 3);
    assert.equal(r.echoes.length, 0);
    assert.equal(r.remakes, 0);
    r.pulse.stop();
  });

  it('makes a stage again when the echo answers twice and the stage never does', () => {
    const r = rig();
    r.pulse.start();
    mock.timers.tick(STAGE_PULSE.beatMs);
    mock.timers.tick(STAGE_PULSE.answerMs);
    assert.equal(r.echoes.length, 1);
    r.echoes[0]?.answer();
    mock.timers.tick(STAGE_PULSE.confirmMs);
    assert.equal(r.pings, 2);
    assert.equal(r.echoes[0]?.calls, 1);
    r.echoes[0]?.answer();
    assert.equal(r.remakes, 1);
    assert.equal(r.echoes[0]?.disposed, true);
    r.pulse.stop();
  });

  it('waits out a busy stage: an echo that does not answer is made again, the stage that answers late is kept', () => {
    const r = rig();
    r.pulse.start();
    mock.timers.tick(STAGE_PULSE.beatMs);
    mock.timers.tick(STAGE_PULSE.answerMs);
    mock.timers.tick(STAGE_PULSE.echoMs);
    assert.equal(r.echoes.length, 2);
    assert.equal(r.echoes[0]?.disposed, true);
    r.pulse.heard();
    assert.equal(r.echoes[1]?.disposed, true);
    assert.equal(r.remakes, 0);
    r.pulse.stop();
  });

  it(`makes it again ${STAGE_REMAKES} times at most, then only pings; a film up a long while counts anew`, () => {
    const r = rig();
    r.pulse.start();
    const dies = (): void => {
      mock.timers.tick(STAGE_PULSE.beatMs);
      mock.timers.tick(STAGE_PULSE.answerMs);
      const echo = r.echoes.at(-1);
      echo?.answer();
      mock.timers.tick(STAGE_PULSE.confirmMs);
      echo?.answer();
    };
    for (let time = 0; time < STAGE_REMAKES; time += 1) dies();
    assert.equal(r.remakes, STAGE_REMAKES);
    const [echoes, pings] = [r.echoes.length, r.pings];
    mock.timers.tick(STAGE_PULSE.beatMs);
    mock.timers.tick(STAGE_PULSE.beatMs);
    assert.equal(r.echoes.length, echoes);
    assert.equal(r.pings, pings + 2);
    r.clock = REMAKES_FORGOTTEN_MS + 1;
    r.pulse.heard();
    assert.equal(r.pulse.remakes, 0);
    r.pulse.stop();
  });

  it('is made again on request (canvases lost) while it may be; frames pulled from it count the remakes anew', () => {
    const r = rig();
    for (let time = 0; time < STAGE_REMAKES; time += 1) assert.equal(r.pulse.remake('lost its canvases'), true);
    assert.equal(r.pulse.mayRemake(), false);
    assert.equal(r.pulse.remake(), false);
    assert.equal(r.remakes, STAGE_REMAKES);
    for (let frame = 0; frame < FRAMES_FORGET_REMAKES; frame += 1) r.pulse.framePulled();
    assert.equal(r.pulse.mayRemake(), true);
  });

  it('does not check while nothing is on show or a film is loading', () => {
    const r = rig();
    r.watching = false;
    r.pulse.start();
    mock.timers.tick(STAGE_PULSE.beatMs * 3);
    assert.equal(r.pings, 0);
    r.pulse.stop();
  });

  it('tells whoever asks how the check ends: a check under way, or one it starts', async () => {
    const r = rig();
    assert.equal(r.pulse.checking, false);
    const first = r.pulse.askAlive();
    assert.equal(r.pulse.checking, true);
    assert.equal(r.pings, 1);
    const second = r.pulse.askAlive();
    assert.equal(r.pings, 1, 'a second ask joins the check under way');
    r.pulse.heard();
    assert.deepEqual(await Promise.all([first, second]), ['alive', 'alive']);
    assert.equal(r.pulse.checking, false);
    const dead = r.pulse.askAlive();
    mock.timers.tick(STAGE_PULSE.answerMs);
    r.echoes[0]?.answer();
    mock.timers.tick(STAGE_PULSE.confirmMs);
    r.echoes[0]?.answer();
    assert.equal(await dead, 'dead');
    assert.equal(r.remakes, 1);
  });
});
