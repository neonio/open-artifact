import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeFilm, type JsonObject } from '@openartifactsai/motion-core';
import { UndoStack } from '../src/engine/undo-stack.ts';
import { canonicalRecordText, mergeRecordsForUndo, readUndoRecords, recordChangeKind, sameRecordText } from '../src/agent-undo/records.ts';
import { SAME_SAY_MS, SAVE_RECHECK_MS, SLOW_CHECK_MS, STORE_RETRIES, agentUndoWriting, makeAgentChangeStep, sayingOnce, type AgentStep, type SaveOutcome, type StepPorts } from '../src/agent-undo/step.ts';
import {
  CHECK_MS,
  IDLE_BEFORE_TURN_MS,
  OWN_EDIT_RECENT_MS,
  UNSEEN_END_MS,
  WAIT_GRACE_MS,
  assetReplaced,
  changedPaths,
  filmPaths,
  filmTooBig,
  readStoredFilm,
  TurnWatcher,
  type AgentChange,
  type StoredFilm,
} from '../src/agent-undo/turns.ts';
import * as words from '../src/agent-undo/words.ts';

type Docs = Map<string, JsonObject>;

const mod = (text: string, kind = 'js'): JsonObject => ({ kind, text });
const scenesJson = (dur = 2): JsonObject => mod(JSON.stringify({ v: 1, stage: 'final', prompt: '2', width: 1920, height: 1080, scenes: [{ id: 'one', name: 'One', dur }] }), 'json');

function film(extra: Array<[string, JsonObject]> = []): Docs {
  return new Map<string, JsonObject>([
    ['film/meta', { v: 1, title: 'Bakery' }],
    ['film/script', { code: 'window.CUT = kit.scenes();' }],
    ['modules/scenes.json', scenesJson()],
    ['modules/scene-one.js', mod('kit.scene("one", () => {});')],
    ['assets/loaf', { mime: 'image/png', ref: '_blob/0123456789abcdef0123456789abcdef' }],
    ...extra,
  ]);
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A clock whose timers run only as it is moved on. */
function fakeClock(start = 1_000_000) {
  let now = start;
  let timers: Array<{ at: number; run: () => void }> = [];
  return {
    now: () => now,
    after(ms: number, run: () => void) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => void (timers = timers.filter((one) => one !== timer));
    },
    async tick(ms: number) {
      const end = now + ms;
      await settle();
      for (;;) {
        const due = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        timers = timers.filter((timer) => timer !== due);
        now = due.at;
        due.run();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

const apply = (docs: Docs, changes: ReadonlyMap<string, JsonObject | null>): void => {
  for (const [path, value] of changes) value === null ? docs.delete(path) : docs.set(path, value);
};

/** A page and its store: the page's writes reach the store once saved; `store` is what a fresh read sees. */
function watchedTurns(page: Docs, store: Docs = page, loaded = true) {
  const clock = fakeClock();
  const made: AgentChange[] = [];
  let inView = true;
  let live = loaded;
  const watcher = new TurnWatcher({
    stored: () => new Map(page),
    read: () => readStoredFilm(async () => new Map(store), clock),
    ready: () => true,
    live: () => live,
    inView: () => inView,
    made: (change) => void made.push(change),
    clock,
  });
  return { watcher, made, clock, hide: (hidden: boolean) => void (inView = !hidden), load: (loaded: boolean) => void (live = loaded) };
}

/** Lets the agent go idle long enough before, so the page can be sure of the start. */
async function quietBefore(turns: ReturnType<typeof watchedTurns>): Promise<void> {
  turns.watcher.activity('idle');
  await turns.clock.tick(OWN_EDIT_RECENT_MS + IDLE_BEFORE_TURN_MS);
}

describe('the agent’s turns', () => {
  it('keeps the film’s script, modules and assets, not its meta, other versions or the page’s records', () => {
    const stored = film([
      ['versions/vnight1', { v: 1, name: '', n: 2 }],
      ['modules/retyped.json', mod('{"v":1,"lines":[]}', 'json')],
    ]);
    assert.deepEqual([...filmPaths(stored).keys()], ['film/script', 'modules/scenes.json', 'modules/scene-one.js', 'assets/loaf']);
  });

  it('notes what a turn changed, read from the store at both ends, once the page shows it', async () => {
    const page = film();
    const turns = watchedTurns(page);
    await quietBefore(turns);
    turns.watcher.activity('working');
    page.set('modules/scene-one.js', mod('agent'));
    page.set('modules/scene-two.js', mod('two'));
    turns.watcher.changed(true);
    turns.watcher.activity('idle');
    assert.equal(turns.made.length, 0, 'the end is read first');
    await settle();
    assert.equal(turns.made.length, 1);
    const change = turns.made[0]!;
    assert.equal(change.no, null);
    assert.equal(change.seen, true);
    assert.deepEqual(change.paths.sort(), ['modules/scene-one.js', 'modules/scene-two.js']);
  });

  it('waits for the page to catch up with the store, and offers it unseen after a while in view', async () => {
    const page = film();
    const store = new Map(page);
    const turns = watchedTurns(page, store);
    await quietBefore(turns);
    turns.watcher.activity('working');
    store.set('modules/scene-one.js', mod('agent'));
    turns.watcher.activity('idle');
    await settle();
    assert.equal(turns.made.length, 0);
    assert.equal(turns.watcher.open, true);
    await turns.clock.tick(UNSEEN_END_MS - 1);
    assert.equal(turns.made.length, 0);
    await turns.clock.tick(1);
    assert.equal(turns.made.length, 1);
    assert.equal(turns.made[0]?.seen, false);
  });

  it('offers it as seen as soon as the page catches up; out of view it waits', async () => {
    const page = film();
    const store = new Map(page);
    const turns = watchedTurns(page, store);
    await quietBefore(turns);
    turns.hide(true);
    turns.watcher.activity('working');
    store.set('modules/scene-one.js', mod('agent'));
    turns.watcher.activity('idle');
    await turns.clock.tick(UNSEEN_END_MS * 2);
    assert.equal(turns.made.length, 0, 'not offered while hidden');
    page.set('modules/scene-one.js', mod('agent'));
    turns.watcher.changed(true);
    assert.equal(turns.made[0]?.seen, true);
  });

  it('a page opened while the agent is at work counts it idle long before, so the turn can be undone', async () => {
    const page = film();
    const turns = watchedTurns(page);
    turns.watcher.activity('working');
    page.set('modules/scene-one.js', mod('agent'));
    turns.watcher.changed(true);
    turns.watcher.activity('idle');
    await settle();
    assert.equal(turns.made[0]?.no, null);
  });

  it('may have missed the start: idle only just before, someone else’s edit just before, or a store unlike the page', async () => {
    const first = watchedTurns(film());
    first.watcher.activity('idle');
    first.watcher.activity('working');
    const page = film();
    const second = watchedTurns(page);
    await quietBefore(second);
    page.set('modules/scene-one.js', mod('by someone'));
    second.watcher.changed(true);
    second.watcher.activity('working');
    page.set('modules/scene-one.js', mod('agent'));
    second.watcher.activity('idle');
    await settle();
    assert.equal(second.made[0]?.no, words.MISSED_START);

    // The film arriving as the store loads is no one's edit: a turn right after it is watched from its start.
    const loading: Docs = new Map();
    const fourth = watchedTurns(loading, loading, false);
    await quietBefore(fourth);
    for (const [path, value] of film()) loading.set(path, value);
    fourth.load(true);
    fourth.watcher.changed(true);
    fourth.watcher.activity('working');
    loading.set('modules/scene-one.js', mod('agent'));
    fourth.watcher.changed(true);
    fourth.watcher.activity('idle');
    await settle();
    assert.equal(fourth.made[0]?.no, null);

    const shown = film();
    const store = new Map(shown);
    store.set('modules/scene-two.js', mod('the page has not heard of it'));
    const third = watchedTurns(shown, store);
    await quietBefore(third);
    third.watcher.activity('working');
    store.set('modules/scene-one.js', mod('agent'));
    shown.set('modules/scene-one.js', mod('agent'));
    third.watcher.activity('idle');
    await settle();
    assert.equal(third.made[0]?.no, words.MISSED_START);
    assert.equal(third.made[0]?.seen, false, 'a refusal is offered without waiting for the page');
  });

  it('knows media replaced, edits mixed in, and leaves the page’s own edits out', async () => {
    const media = film();
    const one = watchedTurns(media);
    await quietBefore(one);
    one.watcher.activity('working');
    media.set('assets/loaf', { mime: 'image/png', ref: '_blob/ffffffffffffffffffffffffffffffff' });
    one.watcher.activity('idle');
    await settle();
    assert.equal(one.made[0]?.no, words.MEDIA_REPLACED);

    const mixed = film();
    const two = watchedTurns(mixed);
    await quietBefore(two);
    two.watcher.activity('working');
    mixed.set('modules/own.js', mod('by hand'));
    two.watcher.changed(false);
    mixed.set('modules/scene-one.js', mod('agent'));
    two.watcher.changed(true);
    two.watcher.activity('idle');
    await settle();
    assert.deepEqual(two.made[0]?.paths, ['modules/scene-one.js']);
    assert.equal(two.made[0]?.no, null);

    await two.clock.tick(IDLE_BEFORE_TURN_MS);
    two.watcher.activity('working');
    mixed.set('modules/scene-one.js', mod('agent again'));
    two.watcher.changed(true);
    mixed.set('modules/scene-one.js', mod('by hand over the agent'));
    two.watcher.changed(false);
    mixed.set('modules/scene-one.js', mod('agent over the hand'));
    mixed.set('modules/scene-two.js', mod('agent, besides'));
    two.watcher.changed(true);
    two.watcher.activity('idle');
    await settle();
    assert.equal(two.made[1]?.no, words.EDITS_WHILE_WORKING);

    await two.clock.tick(IDLE_BEFORE_TURN_MS);
    two.watcher.activity('working');
    two.watcher.waits(true);
    await two.clock.tick(WAIT_GRACE_MS + 1);
    mixed.set('modules/scene-one.js', mod('while waiting on the person'));
    two.watcher.changed(true);
    two.watcher.activity('idle');
    await settle();
    assert.equal(two.made[2]?.no, words.EDITS_WHILE_WORKING);
  });

  it('a record the agent only tidied is not a mixed edit; one it changed otherwise is', async () => {
    const line = (was: string, v: string): string => JSON.stringify({ v: 1, lines: [{ was, v }] });
    const page = film([
      ['modules/scene-one.js', mod('kit.scene("one", () => { title("Fresh bread"); });')],
      ['modules/retyped.json', mod(line('Fresh bread', 'Warm bread'), 'json')],
    ]);
    const turns = watchedTurns(page);
    await quietBefore(turns);
    turns.watcher.activity('working');
    page.set('modules/scene-one.js', mod('kit.scene("one", () => { title("Hot rolls"); });'));
    page.delete('modules/retyped.json');
    turns.watcher.changed(true);
    turns.watcher.activity('idle');
    await settle();
    assert.equal(turns.made[0]?.no, null);
    assert.equal(turns.made[0]?.records.get('retyped.json'), line('Fresh bread', 'Warm bread'));

    await turns.clock.tick(IDLE_BEFORE_TURN_MS);
    turns.watcher.activity('working');
    page.set('modules/retyped.json', mod(line('Hot rolls', 'Rolls'), 'json'));
    turns.watcher.changed(true);
    page.set('modules/scene-one.js', mod('kit.scene("one", () => { title("Hot rolls!"); });'));
    turns.watcher.changed(true);
    turns.watcher.activity('idle');
    await settle();
    assert.equal(turns.made[1]?.no, words.EDITS_WHILE_WORKING);
  });

  it('reads the whole store with a time limit, and lists the assets the player can’t read', async () => {
    const clock = fakeClock();
    const stored = film([['assets/odd', { nothing: true }]]);
    const read = await readStoredFilm(async () => stored, clock);
    assert.deepEqual(read?.unread, ['assets/odd']);
    const never = readStoredFilm(() => new Promise<StoredFilm>(() => undefined), clock);
    await clock.tick(CHECK_MS);
    assert.equal(await never, null);
    assert.equal(await readStoredFilm(() => Promise.reject(new Error('no store')), clock), null);
  });

  it('knows media replaced and a film too big to be sure of', () => {
    const before = filmPaths(film());
    assert.equal(assetReplaced(before, new Map([...before].filter(([path]) => path !== 'assets/loaf'))), true);
    assert.equal(assetReplaced(before, before), false);
    const big = new Map(Array.from({ length: 96 }, (_, index): [string, JsonObject] => [`assets/a${index}`, { mime: 'image/png', ref: '' }]));
    assert.equal(filmTooBig(big), true);
    assert.equal(filmTooBig(film()), false);
  });
});

describe('the page’s records when the agent’s change is undone', () => {
  const line = (was: string, v: string): string => JSON.stringify({ v: 1, lines: [{ was, v }] });

  it('compares records whatever their order and notes', () => {
    assert.equal(canonicalRecordText('{"v":1,"about":"x","lines":[{"v":"b","was":"a"},{"was":"c","v":"d"}]}'), canonicalRecordText('{"lines":[{"was":"c","v":"d"},{"was":"a","v":"b"}],"v":1}'));
    assert.equal(sameRecordText(null, null), true);
    assert.equal(sameRecordText('{"v":2}', '{"v":2}'), true);
  });

  it('puts back retyped lines the undone film reads again', () => {
    const before = film([
      ['modules/scene-one.js', mod('kit.scene("one", () => { title("Fresh bread"); });')],
      ['modules/retyped.json', mod(line('Fresh bread', 'Warm bread'), 'json')],
    ]);
    const now = new Map(before);
    now.set('modules/scene-one.js', mod('kit.scene("one", () => { title("Hot rolls"); });'));
    now.delete('modules/retyped.json');
    const records = readUndoRecords(decodeFilm(before));
    assert.equal(recordChangeKind('retyped.json', records.get('retyped.json') ?? null, decodeFilm(now)), 'tidied');
    const merge = mergeRecordsForUndo(records, decodeFilm(now), decodeFilm(before));
    assert.ok(merge !== null);
    assert.equal(merge.put.length, 1);
    assert.equal(merge.put[0]?.[0], 'retyped.json');
    assert.deepEqual(JSON.parse(merge.put[0]?.[1] ?? 'null').lines, [{ was: 'Fresh bread', v: 'Warm bread' }]);
    assert.equal(merge.shorter, false);

    const edited = new Map(now);
    edited.set('modules/retyped.json', mod(line('Hot rolls', 'Rolls'), 'json'));
    assert.equal(mergeRecordsForUndo(records, decodeFilm(edited), decodeFilm(before)), null, 'a line retyped since is a newer edit');
  });

  it('a scene shortened by hand plays at the agent’s length again', () => {
    const recut = JSON.stringify({ v: 1, scenes: [{ id: 'one', dur: { was: 2, v: 1.5 } }] });
    const before = film([['modules/recut.json', mod(recut, 'json')]]);
    const now = new Map(before);
    now.set('modules/scenes.json', scenesJson(3));
    now.delete('modules/recut.json');
    const records = readUndoRecords(decodeFilm(before));
    assert.equal(recordChangeKind('recut.json', recut, decodeFilm(now)), 'tidied');
    const merge = mergeRecordsForUndo(records, decodeFilm(now), decodeFilm(before));
    assert.deepEqual(merge, { put: [], shorter: true });

    const longer = JSON.stringify({ v: 1, scenes: [{ id: 'one', dur: { was: 2, v: 3 } }] });
    const lengthened = mergeRecordsForUndo(new Map([['recut.json', longer]]), decodeFilm(now), decodeFilm(before));
    assert.equal(lengthened?.put.length, 1, 'a scene lengthened by hand keeps its length');
    assert.equal(lengthened?.shorter, false);
  });
});

interface Harness {
  page: Docs;
  store: Docs;
  stack: UndoStack;
  said: string[];
  sticky: string[];
  closed: string[];
  announced: string[];
  again: AgentStep[];
  clock: ReturnType<typeof fakeClock>;
  step: AgentStep;
  /** What the next saves end as. */
  save: SaveOutcome | 'never' | 'lost';
  busy: string | null;
  readFails: number;
  readDelay: number;
  /** Ends a save left hanging (`save: 'never'`). */
  finish: () => void;
}

/** A turn that changed scene one, as a step of a real undo history over a page and its store. */
function stepped(options: { before?: Docs; after?: (docs: Docs) => void; change?: Partial<AgentChange> } = {}): Harness {
  const before = options.before ?? film();
  const page = new Map(before);
  if (options.after) options.after(page);
  else page.set('modules/scene-one.js', mod('agent'));
  const clock = fakeClock();
  const listeners = new Set<(remote: boolean) => void>();
  const write = (changes: ReadonlyMap<string, JsonObject | null>): boolean => {
    // Each change makes a new map, as the live store does.
    h.page = new Map(h.page);
    apply(h.page, changes);
    for (const listener of listeners) listener(false);
    return true;
  };
  let id = 0;
  const state: Omit<Harness, 'step'> = {
    page,
    store: new Map(page),
    stack: new UndoStack(),
    said: [],
    sticky: [],
    closed: [],
    announced: [],
    again: [],
    clock,
    save: 'saved',
    busy: null,
    readFails: 0,
    readDelay: 0,
    finish: () => undefined,
  };
  let step: AgentStep | null = null;
  const h = state;
  const ports: StepPorts = {
    stored: () => h.page,
    read: () =>
      readStoredFilm(async () => {
        if (h.readDelay > 0) await new Promise<void>((resolve) => void clock.after(h.readDelay, resolve));
        if (h.readFails > 0) {
          h.readFails--;
          throw new Error('offline');
        }
        return new Map(h.store);
      }, clock),
    write,
    async saved(paths) {
      const outcome = h.save;
      if (outcome === 'never') return new Promise<SaveOutcome>((resolve) => void (h.finish = () => resolve('locked')));
      if (outcome === 'saved') for (const path of paths) h.page.has(path) ? h.store.set(path, h.page.get(path)!) : h.store.delete(path);
      return outcome === 'lost' ? 'saved' : outcome;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    busy: () => h.busy,
    readOnly: () => false,
    inView: () => true,
    say: (text, sticky) => {
      (sticky ? h.sticky : h.said).push(text);
      return `t${++id}`;
    },
    close: (toastId) => void h.closed.push(toastId),
    announce: (text) => void h.announced.push(text),
    writes: () => undefined,
    again: (step) => void h.again.push(step),
    steps: () => (step === null ? [] : [step]),
    history: {
      top: () => h.stack.top,
      next: () => h.stack.next,
      undone: (entry) => h.stack.undone(entry),
      undo: () => {
        h.stack.undo();
        const said = h.stack.declined?.said;
        if (said != null) h.said.push(said);
      },
      redo: () => {
        h.stack.redo();
        const said = h.stack.declined?.said;
        if (said != null) h.said.push(said);
      },
      drop: (entry) => h.stack.drop(entry),
    },
    clock,
  };
  const change: AgentChange = {
    before: filmPaths(before),
    left: filmPaths(page),
    paths: changedPaths(filmPaths(before), filmPaths(page)),
    records: readUndoRecords(decodeFilm(page)),
    no: null,
    began: 0,
    seen: true,
    ...options.change,
  };
  step = makeAgentChangeStep(change, ports, (value) => (JSON.stringify(value).length > 10_000 ? 'too big' : undefined));
  h.stack.push(step);
  return Object.assign(state, { step });
}

describe('undoing the agent’s change', () => {
  it('checks the store first, writes the film back exactly, waits for the save and says so; redo goes forward again', async () => {
    const h = stepped();
    assert.equal(h.step.holds(), true);
    h.stack.undo();
    assert.equal(h.page.get('modules/scene-one.js')?.text, 'agent', 'nothing is written before the store is read');
    assert.equal(h.stack.canUndo, true);
    await h.clock.tick(0);
    assert.equal(h.page.get('modules/scene-one.js')?.text, 'kit.scene("one", () => {});');
    assert.equal(h.store.get('modules/scene-one.js')?.text, 'kit.scene("one", () => {});');
    assert.deepEqual(h.said, [words.UNDONE]);
    assert.equal(h.stack.canRedo, true);
    assert.equal(agentUndoWriting(), false);

    h.stack.redo();
    await h.clock.tick(0);
    assert.equal(h.page.get('modules/scene-one.js')?.text, 'agent');
    assert.deepEqual(h.said, [words.UNDONE, words.REDONE]);
    assert.deepEqual(h.sticky, []);
  });

  it('says it is checking when the store is slow to answer', async () => {
    const h = stepped();
    h.readDelay = SLOW_CHECK_MS * 2;
    h.stack.undo();
    await h.clock.tick(SLOW_CHECK_MS);
    assert.deepEqual(h.sticky, [words.CHECKING]);
    await h.clock.tick(SLOW_CHECK_MS);
    assert.ok(h.closed.length > 0, 'the checking toast closes');
    await h.clock.tick(SLOW_CHECK_MS * 2);
    assert.deepEqual(h.said, [words.UNDONE]);
  });

  it('refuses when the store has newer edits the page has not heard of, and leaves the history', async () => {
    const h = stepped();
    h.store.set('modules/scene-one.js', mod('by hand, elsewhere'));
    h.stack.undo();
    await h.clock.tick(0);
    assert.deepEqual(h.said, [words.NEWER_EDITS]);
    assert.equal(h.stack.canUndo, false);
    assert.equal(h.page.get('modules/scene-one.js')?.text, 'agent');
  });

  it('can’t check while the agent works or the store is out of reach, and says the same words once', async () => {
    const h = stepped();
    h.busy = words.AGENT_WORKING;
    h.stack.undo();
    assert.deepEqual(h.said, [words.AGENT_WORKING]);
    assert.equal(h.stack.canUndo, true, 'it stays to try again');
    h.busy = null;
    h.readFails = 1;
    h.stack.undo();
    await h.clock.tick(0);
    assert.deepEqual(h.said, [words.AGENT_WORKING, words.CANT_CHECK]);

    const clock = fakeClock();
    const shown: string[] = [];
    const say = sayingOnce(clock, (text) => (shown.push(text), text));
    say('a');
    say('a');
    say('a', true);
    await clock.tick(SAME_SAY_MS);
    say('a');
    assert.deepEqual(shown, ['a', 'a', 'a']);
  });

  it('pressed in the toast, the reason comes back to it instead of a new toast', async () => {
    const h = stepped();
    h.store.set('modules/scene-one.js', mod('by hand, elsewhere'));
    const why = await h.step.press();
    assert.equal(why, null, 'the refusal itself is said and the step leaves');
    const again = stepped();
    again.busy = words.NOT_READY;
    assert.equal(await again.step.press(), words.NOT_READY);
    assert.deepEqual(again.said, []);
    const done = stepped();
    assert.equal(await done.step.press(), null);
    await done.clock.tick(0);
    assert.deepEqual(done.announced, [words.UNDONE], 'pressed in the toast: announced, not a second toast');
  });

  it('keeps saying it is saving until the store has it', async () => {
    const h = stepped();
    h.save = 'never';
    h.stack.undo();
    await h.clock.tick(0);
    assert.equal(agentUndoWriting(), true);
    await h.clock.tick(SAVE_RECHECK_MS);
    assert.deepEqual(h.sticky, [words.STILL_SAVING]);
    assert.deepEqual(h.said, []);
    h.finish();
    await h.clock.tick(0);
    assert.deepEqual(h.sticky, [words.STILL_SAVING, words.MAY_NOT_HAVE_SAVED], 'the page can no longer write: it can’t be sure');
    assert.equal(agentUndoWriting(), false);
  });

  it('writes again what did not land, and says it may not have saved when it never does', async () => {
    const h = stepped();
    h.save = 'lost';
    h.stack.undo();
    await h.clock.tick(0);
    assert.deepEqual(h.sticky, [words.MAY_NOT_HAVE_SAVED]);
    assert.equal(agentUndoWriting(), false);
    assert.equal(h.step.holds(), false, 'no longer offered');
  });

  it('retries reading the store after the save, then gives up', async () => {
    const h = stepped();
    h.stack.undo();
    // The check read is under way; the reads after the save fail.
    h.readFails = STORE_RETRIES + 1;
    await h.clock.tick(SAVE_RECHECK_MS * 2 ** (STORE_RETRIES + 1));
    assert.ok(h.sticky.includes(words.STILL_SAVING));
    assert.ok(h.sticky.includes(words.MAY_NOT_HAVE_SAVED));
  });

  it('a write the store refuses goes back, and the undo is offered again', async () => {
    const h = stepped();
    h.save = 'refused';
    h.stack.undo();
    await h.clock.tick(0);
    assert.equal(h.page.get('modules/scene-one.js')?.text, 'agent');
    assert.equal(h.stack.top, h.step, 'back on top of the history');
    assert.deepEqual(h.again, [h.step]);
  });

  it('a scene shortened by hand is said to play at the agent’s length after the undo', async () => {
    const recut = JSON.stringify({ v: 1, scenes: [{ id: 'one', dur: { was: 2, v: 1.5 } }] });
    const before = film([['modules/recut.json', mod(recut, 'json')]]);
    const h = stepped({
      before,
      after: (docs) => {
        docs.set('modules/scenes.json', scenesJson(3));
        docs.delete('modules/recut.json');
      },
      change: { records: new Map([['recut.json', recut]]) },
    });
    h.stack.undo();
    await h.clock.tick(0);
    assert.equal(JSON.parse(String(h.page.get('modules/scenes.json')?.text)).scenes[0].dur, 2);
    assert.deepEqual(h.said, [words.UNDONE, words.SHORTENED_BACK]);
  });

  it('after another turn an added picture may be in use: no redo', async () => {
    const h = stepped({ after: (docs) => docs.set('assets/new', { mime: 'image/png', ref: '_blob/ffffffffffffffffffffffffffffffff' }) });
    h.stack.undo();
    await h.clock.tick(0);
    h.step.passed();
    h.stack.redo();
    assert.deepEqual(h.said, [words.UNDONE, words.NO_REDO]);
    assert.equal(h.stack.canRedo, false);
  });

  it('a change it can’t undo says why and leaves the history', () => {
    const h = stepped({ change: { no: words.MISSED_START } });
    assert.equal(h.step.holds(), false);
    h.stack.undo();
    assert.deepEqual(h.said, [words.MISSED_START]);
    assert.equal(h.stack.canUndo, false);
  });
});
