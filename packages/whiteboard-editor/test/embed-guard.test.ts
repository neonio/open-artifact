/**
 * Guarded embeds: the clip style and the bootstrap's private port, the
 * heartbeat, the keyboard guard, stop messages, and what Enter does to an
 * embed (use it, run it again).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import type { HtmlElement } from '@openartifactsai/whiteboard-core';
import {
  EMBED_CLIP_STYLE,
  EMBED_EXCUSE_MS,
  EMBED_MISSES_TO_SILENCE,
  EMBED_MISSES_TO_STOP,
  EMBED_STOP_MESSAGES,
  EMBED_TAKE_BACKS_TO_STOP,
  buildEmbedSrcdoc,
  canRunEmbedAgain,
  createHeartbeat,
  createKeyboardGuard,
  embedBootstrap,
  embedKeyboardStopMessage,
  embedItemName,
  EMBED_SILENCE_MESSAGES,
  isEmbedPortOffer,
  readEmbedPortMessage,
} from '../src/elements/embed.ts';
import { clearEmbedStop, embedEnterAction, embedKeyState, embedStopFor, setEmbedShown, stopEmbed, useEmbedStops } from '../src/elements/embed-control.ts';

/** An embed running `html`. */
function embed(id: string, html = '<p>Hi</p>'): HtmlElement {
  return { type: 'html', id, x: 0, y: 0, w: 320, h: 240, html };
}

/** A stand-in for a DOM event in the embed's page. */
interface FakeEvent {
  type: string;
  key: string;
  isTrusted: boolean;
  repeat: boolean;
  isComposing: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  timeStamp: number;
  held: boolean;
  dataTransfer: { dropEffect: string };
  shiftKey: boolean;
  button: number;
  /** What `composedPath()` returns. */
  path: unknown[];
  target: unknown;
  submitter: unknown;
}

/** A stand-in for a node in the embed's page. */
class FakeNode {
  connected = true;
  get isConnected(): boolean {
    return this.connected;
  }
}

/** A stand-in element: `matches` knows `tag`, `tag[attr]` and `tag[attr=value]`, and `form …` inside a form. */
class FakeElement extends FakeNode {
  scrolled = 0;
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly inForm: boolean;
  constructor(tag: string, attrs: Record<string, string> = {}, inForm = false) {
    super();
    this.tag = tag;
    this.attrs = attrs;
    this.inForm = inForm;
  }
  matches(selectors: string): boolean {
    return selectors.split(',').some((selector) => {
      const inside = selector.startsWith('form ');
      const match = /^(\w+)(?:\[(?:\*\|)?([\w-]+)(?:=(\w+))?\])?$/.exec(inside ? selector.slice(5) : selector);
      if (!match || (inside && !this.inForm) || match[1] !== this.tag) return false;
      const [, , attr, value] = match;
      return attr === undefined || (attr in this.attrs && (value === undefined || this.attrs[attr] === value));
    });
  }
  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }
  scrollIntoView(): void {
    this.scrolled += 1;
  }
}

/** A stand-in form. */
class FakeForm extends FakeElement {
  readonly method: string;
  constructor(method: string) {
    super('form');
    this.method = method;
  }
}

/** The bootstrap run in a bare page: fire events at it, post board messages, and read what it told the board. */
function bootedEmbed(): {
  fire(type: string, init?: Partial<FakeEvent>): FakeEvent;
  board(message: object): void;
  told: unknown[];
  /** The page's elements by id (what a `#id` link scrolls to). */
  byId: Map<string, FakeElement>;
  /** The page's UI event class. */
  UiEvent: new (type: string, init?: { cancelable?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean }) => { held: boolean; cancelable: boolean };
  /** Events that reached the real `dispatchEvent`. */
  dispatched: unknown[];
  /** Dispatches `event` at `target` through the page's `dispatchEvent`. */
  dispatch(target: object, event: object): boolean;
  /** The page's `window.boardEmbed`. */
  api: EmbedApi;
} {
  const listeners = new Map<string, Array<(event: FakeEvent) => void>>();
  const told: unknown[] = [];
  const port1: { onmessage: ((event: { data: unknown }) => void) | null; postMessage(message: unknown): void } = {
    onmessage: null,
    postMessage(message) {
      // A copy made in this realm, as a real port would deliver it.
      told.push(structuredClone(message));
    },
  };
  class FakeEventBase {
    held = false;
    preventDefault(this: FakeEvent): void {
      this.held = true;
    }
    stopImmediatePropagation(): void {}
    composedPath(this: FakeEvent): unknown[] {
      return this.path;
    }
  }
  /** A synthetic UI event, as a script in the page makes one. */
  class FakeUiEvent extends FakeEventBase {
    readonly isTrusted = false;
    readonly type: string;
    readonly init: { cancelable?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean };
    constructor(type: string, init: { cancelable?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) {
      super();
      this.type = type;
      this.init = init;
    }
    get cancelable(): boolean {
      return this.init.cancelable === true;
    }
    get ctrlKey(): boolean {
      return this.init.ctrlKey === true;
    }
    get metaKey(): boolean {
      return this.init.metaKey === true;
    }
    get shiftKey(): boolean {
      return this.init.shiftKey === true;
    }
    get altKey(): boolean {
      return this.init.altKey === true;
    }
  }
  const dispatched: unknown[] = [];
  class FakeEventTarget {
    dispatchEvent(event: unknown): boolean {
      dispatched.push(event);
      return true;
    }
  }
  const page = { byId: new Map<string, FakeElement>() };
  class FakeDocument extends FakeNode {
    getElementById(id: string): FakeElement | null {
      return page.byId.get(id) ?? null;
    }
  }
  const document = new FakeDocument();
  const context = {
    Reflect,
    JSON,
    Object,
    setTimeout,
    Event: FakeEventBase,
    MessagePort: { prototype: { postMessage: port1.postMessage } },
    MessageChannel: class {
      port1 = port1;
      port2 = {};
    },
    performance: { now: () => 0 },
    parent: { postMessage() {} },
    addEventListener(type: string, listener: (event: FakeEvent) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    window: {},
    document,
    Node: FakeNode,
    Element: FakeElement,
    Document: FakeDocument,
    EventTarget: FakeEventTarget,
    UIEvent: FakeUiEvent,
    HTMLFormElement: FakeForm,
  };
  runInNewContext(embedBootstrap(undefined), context);
  return {
    told,
    byId: page.byId,
    UiEvent: FakeUiEvent,
    dispatched,
    dispatch(target, event) {
      return FakeEventTarget.prototype.dispatchEvent.call(target, event);
    },
    fire(type, init = {}) {
      const event = Object.assign(new FakeEventBase(), {
        type,
        key: '',
        isTrusted: true,
        repeat: false,
        isComposing: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        timeStamp: 0,
        dataTransfer: { dropEffect: 'copy' },
        shiftKey: false,
        button: 0,
        path: [],
        target: null,
        submitter: null,
        ...init,
      }) as FakeEvent;
      for (const listener of listeners.get(type) ?? []) listener(event);
      return event;
    },
    board(message) {
      port1.onmessage?.({ data: message });
    },
    api: (context.window as { boardEmbed: EmbedApi }).boardEmbed,
  };
}

/** What an embed's code sees of the bridge. */
interface EmbedApi {
  read(): { title: string; self: string; canChange: boolean; items: unknown[] } | null;
  onRead(fn: (board: unknown) => void): () => void;
  change(edits: unknown, done?: (took: boolean) => void): boolean;
  show(id: unknown): boolean;
}

describe('embed document', () => {
  it('clips the page: no margins, nothing scrolls past the card', () => {
    assert.equal(EMBED_CLIP_STYLE, 'html,body{margin:0;padding:0;overflow:hidden}');
    const doc = buildEmbedSrcdoc('<p>x</p>', undefined);
    assert.ok(doc.includes(`<style>${EMBED_CLIP_STYLE}</style>`));
    // The policy still comes first, and the bootstrap before the page.
    assert.ok(doc.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"'));
    assert.ok(doc.indexOf('<script>') < doc.indexOf('<p>x</p>'));
  });

  it('hands the board a private port before the page runs, and reports presses, Escape and echoes on it', () => {
    const boot = embedBootstrap(undefined);
    assert.ok(boot.includes('new MessageChannel()'));
    assert.ok(boot.includes("parent.postMessage({boardEmbed:'port'},'*',[channel.port2])"));
    assert.ok(boot.includes("tell({kind:'press'"));
    assert.ok(boot.includes("event.key==='Escape'"));
    assert.ok(boot.includes("tell({kind:'echo',n:data.ping})"));
    // Reports and holds back only trusted input (the fifth: scripted clicks with a modifier are cancelled).
    assert.equal(boot.match(/event\.isTrusted/g)?.length, 5);
  });

  it('keeps typing, Delete, paste and drops from the page until the embed is entered', () => {
    const page = bootedEmbed();
    const blocked = (type: string, init: Partial<FakeEvent> = {}): boolean => page.fire(type, init).held;
    for (const key of ['a', 'Delete', 'Backspace', 'Enter', 'F5', 'Tab']) assert.ok(blocked('keydown', { key }), key);
    assert.ok(blocked('keydown', { key: 'v', metaKey: true }));
    assert.ok(blocked('paste'));
    assert.ok(blocked('beforeinput'));
    assert.ok(blocked('drop'));
    const over = page.fire('dragover');
    assert.ok(over.held);
    assert.equal(over.dataTransfer.dropEffect, 'none');
    // Escape always goes through, and is reported.
    assert.ok(!blocked('keydown', { key: 'Escape' }));
    assert.deepEqual(page.told.at(-1), { kind: 'key', key: 'Escape' });
    // Scripted events are the page's own business.
    assert.ok(!blocked('keydown', { key: 'a', isTrusted: false }));
  });

  it('lets everything through once entered by a press or by the board, until Escape or the board ends it', () => {
    const page = bootedEmbed();
    page.fire('pointerdown');
    for (const key of ['a', 'Delete', 'F5', 'F24']) assert.ok(!page.fire('keydown', { key }).held, key);
    assert.ok(!page.fire('keydown', { key: 'z', ctrlKey: true }).held);
    assert.ok(!page.fire('paste').held);
    assert.ok(!page.fire('drop').held);
    page.fire('keydown', { key: 'Escape' });
    assert.ok(page.fire('keydown', { key: 'a' }).held);
    page.board({ enter: true });
    assert.ok(!page.fire('keydown', { key: 'a' }).held);
    page.board({ enter: false });
    assert.ok(page.fire('paste').held);
    // Pings are still echoed.
    page.board({ ping: 7 });
    assert.deepEqual(page.told.at(-1), { kind: 'echo', n: 7 });
  });

  it('keeps links from navigating the embed: a plain #link scrolls, anything else is cancelled', () => {
    const page = bootedEmbed();
    const away = new FakeElement('a', { href: 'https://example.org/' });
    const span = new FakeElement('span');
    assert.ok(page.fire('click', { path: [span, away] }).held, 'a link elsewhere');
    const section = new FakeElement('h2');
    page.byId.set('more info', section);
    assert.ok(page.fire('click', { path: [new FakeElement('a', { href: '#more%20info' })] }).held);
    assert.equal(section.scrolled, 1, 'the #link scrolls to its target');
    assert.ok(page.fire('click', { path: [new FakeElement('a', { href: '#more%20info' })], metaKey: true }).held);
    assert.equal(section.scrolled, 1, 'a modified click does not');
    assert.ok(page.fire('auxclick', { path: [away], button: 1 }).held);
    assert.ok(page.fire('click', { path: [new FakeElement('button')], shiftKey: true }).held, 'a modified click on a button');
    assert.ok(!page.fire('click', { path: [new FakeElement('button')] }).held, 'a plain click on a button is the page\'s');
    assert.ok(!page.fire('click', { path: [span] }).held);
  });

  it('cancels a modified Enter on a link or in a form, and every submit but a dialog\'s', () => {
    const page = bootedEmbed();
    page.fire('pointerdown');
    assert.ok(page.fire('keydown', { key: 'Enter', shiftKey: true, path: [new FakeElement('a', { href: '/x' })] }).held);
    assert.ok(page.fire('keypress', { key: 'Enter', metaKey: true, path: [new FakeElement('input', {}, true)] }).held);
    assert.ok(!page.fire('keydown', { key: 'Enter', path: [new FakeElement('input', {}, true)] }).held, 'a plain Enter');
    assert.ok(!page.fire('keydown', { key: 'Enter', shiftKey: true, path: [new FakeElement('textarea')] }).held, 'a new line outside a form');
    assert.ok(page.fire('submit', { target: new FakeForm('get') }).held);
    assert.ok(!page.fire('submit', { target: new FakeForm('dialog') }).held);
    assert.ok(!page.fire('submit', { target: new FakeForm('get'), submitter: new FakeElement('button', { formmethod: 'dialog' }) }).held);
  });

  it('cancels scripted clicks that carry a modifier or aim off the page', () => {
    const page = bootedEmbed();
    const link = new FakeElement('a', { href: '/x' });
    const modified = new page.UiEvent('click', { cancelable: true, metaKey: true });
    page.dispatch(link, modified);
    assert.ok(modified.held);
    const plain = new page.UiEvent('click', { cancelable: true });
    page.dispatch(link, plain);
    assert.ok(!plain.held, 'a plain scripted click on the page is the page\'s');
    const loose = new FakeElement('a', { href: '/x' });
    loose.connected = false;
    page.dispatch(loose, new page.UiEvent('click'));
    const sent = page.dispatched.at(-1);
    assert.ok(sent instanceof page.UiEvent && sent.cancelable && sent.held, 'an uncancellable click off the page is made cancellable, then cancelled');
    assert.equal(page.dispatched.length, 3);
  });

  it('reads port offers and port messages', () => {
    assert.ok(isEmbedPortOffer({ boardEmbed: 'port' }));
    assert.ok(!isEmbedPortOffer({ boardEmbed: 'save', state: '{}' }));
    assert.deepEqual(readEmbedPortMessage({ kind: 'press', age: 3 }), { kind: 'press', age: 3 });
    assert.deepEqual(readEmbedPortMessage({ kind: 'press' }), { kind: 'press', age: Infinity });
    assert.deepEqual(readEmbedPortMessage({ kind: 'key', key: 'Escape' }), { kind: 'key', key: 'Escape' });
    assert.equal(readEmbedPortMessage({ kind: 'key', key: 'Enter' }), undefined);
    assert.deepEqual(readEmbedPortMessage({ kind: 'echo', n: 4 }), { kind: 'echo', n: 4 });
    assert.equal(readEmbedPortMessage('echo'), undefined);
    assert.deepEqual(readEmbedPortMessage({ kind: 'keypress', age: 2 }), { kind: 'keypress', age: 2 });
    assert.deepEqual(readEmbedPortMessage({ kind: 'key', key: 'Undo', age: 1 }), { kind: 'key', key: 'Undo', age: 1 });
    assert.deepEqual(readEmbedPortMessage({ kind: 'change', edits: '[]', nth: 1 }), { kind: 'change', edits: '[]', nth: 1 });
    assert.equal(readEmbedPortMessage({ kind: 'change', edits: [], nth: 1 }), undefined);
    assert.deepEqual(readEmbedPortMessage({ kind: 'show', id: 'n1' }), { kind: 'show', id: 'n1' });
  });
});

describe('an embed that reads the board', () => {
  const copy = JSON.stringify({ v: 1, title: 'Retro', items: [{ id: 'n1', type: 'note' }] });

  it('reads nothing until the board sends a copy, then hears each copy with its own id', () => {
    const page = bootedEmbed();
    const heard: unknown[] = [];
    page.api.onRead((board) => heard.push(board));
    assert.equal(page.api.read(), null);
    page.board({ copy, self: 'e1', canChange: false });
    assert.deepEqual(page.api.read(), { v: 1, title: 'Retro', items: [{ id: 'n1', type: 'note' }], self: 'e1', canChange: false });
    assert.equal(heard.length, 1);
    const late: unknown[] = [];
    page.api.onRead((board) => late.push(board));
    assert.equal(late.length, 1, 'a reader that comes late hears the copy at once');
    page.board({ copy: null });
    assert.equal(page.api.read(), null);
  });

  it('sends a list of edits only when it can change the board, one at a time, and calls done with the answer', () => {
    const page = bootedEmbed();
    assert.equal(page.api.change([{ id: 'n1', x: 1 }]), false, 'no copy yet');
    page.board({ copy, self: 'e1', canChange: false });
    assert.equal(page.api.change([{ id: 'n1', x: 1 }]), false, 'read only');
    page.board({ copy, self: 'e1', canChange: true });
    const answers: boolean[] = [];
    assert.equal(page.api.change([{ id: 'n1', x: 1 }], (took) => answers.push(took)), true);
    assert.deepEqual(page.told.at(-1), { kind: 'change', edits: '[{"id":"n1","x":1}]', nth: 1 });
    assert.equal(page.api.change([{ id: 'n1', x: 2 }]), false, 'waits for the answer');
    page.board({ answered: 1, took: true });
    assert.deepEqual(answers, [true]);
    assert.equal(page.api.change([{ id: 'n1', x: 'y'.repeat(30_000) }]), false, 'too long');
    assert.equal(page.api.change([{ id: 'n1', x: 2 }]), true);
  });

  it('asks to show an item once it has a copy', () => {
    const page = bootedEmbed();
    assert.equal(page.api.show('n1'), false);
    page.board({ copy, self: 'e1', canChange: false });
    assert.equal(page.api.show('n'.repeat(41)), false);
    assert.equal(page.api.show(7), false);
    assert.equal(page.api.show('n1'), true);
    assert.deepEqual(page.told.at(-1), { kind: 'show', id: 'n1' });
  });

  it('reports keys that work a control, without a modifier', () => {
    const page = bootedEmbed();
    page.fire('keydown', { key: ' ' });
    page.fire('keydown', { key: 'ArrowDown' });
    page.fire('keydown', { key: 'Enter', ctrlKey: true });
    page.fire('keydown', { key: 'a' });
    assert.deepEqual(
      page.told.filter((message) => (message as { kind?: string }).kind === 'keypress').length,
      2,
    );
  });

  it('turns undo and redo into the board’s, only where the embed can change the board', () => {
    const page = bootedEmbed();
    page.fire('pointerdown');
    const before = page.told.length;
    const undo = page.fire('keydown', { key: 'z', metaKey: true });
    assert.equal(undo.held, false, 'read only: the page keeps the key');
    assert.equal(page.told.length, before);
    page.board({ copy, self: 'e1', canChange: true });
    const keys = (init: Partial<FakeEvent>): unknown => {
      const before = page.told.length;
      const event = page.fire('keydown', init);
      return [event.held, page.told.slice(before).map((message) => (message as { key?: string }).key)];
    };
    assert.deepEqual(keys({ key: 'z', metaKey: true }), [true, ['Undo']]);
    assert.deepEqual(keys({ key: 'Z', ctrlKey: true, shiftKey: true }), [true, ['Redo']]);
    assert.deepEqual(keys({ key: 'y', ctrlKey: true }), [true, ['Redo']]);
    assert.deepEqual(keys({ key: 'y', metaKey: true }), [false, []]);
    assert.deepEqual(keys({ key: 'z', metaKey: true, altKey: true }), [false, []]);
  });
});

describe('createHeartbeat', () => {
  it('stays well while every ping is answered', () => {
    const heart = createHeartbeat();
    for (let i = 0; i < 10; i += 1) {
      const { verdict, ping } = heart.beat();
      assert.equal(verdict, 'ok');
      assert.equal(heart.echo(ping), false);
    }
  });

  it('goes silent after five misses, comes back on an echo, and stops after sixty', () => {
    const heart = createHeartbeat();
    let last = heart.beat();
    const verdicts: string[] = [];
    for (let i = 0; i < EMBED_MISSES_TO_SILENCE; i += 1) {
      last = heart.beat();
      verdicts.push(last.verdict);
    }
    assert.deepEqual(verdicts, ['ok', 'ok', 'ok', 'ok', 'silent']);
    assert.ok(heart.silent);
    // A late echo of an old ping does not count; the current one does.
    assert.equal(heart.echo(last.ping - 1), false);
    assert.equal(heart.echo(last.ping), true);
    assert.ok(!heart.silent);

    const quiet = createHeartbeat();
    quiet.beat();
    let verdict = 'ok';
    let beats = 0;
    while (verdict !== 'stop') {
      verdict = quiet.beat().verdict;
      beats += 1;
    }
    assert.equal(beats, EMBED_MISSES_TO_STOP);
  });

  it('goes silent sooner while Enter has handed the embed the keyboard, and is late after two misses', () => {
    const heart = createHeartbeat();
    heart.beat(true);
    assert.equal(heart.beat(true).verdict, 'ok');
    assert.ok(!heart.late);
    assert.equal(heart.beat(true).verdict, 'ok');
    assert.ok(heart.late);
    assert.equal(heart.beat(true).verdict, 'silent');
  });

  it('does not count beats skipped while the page is hidden', () => {
    const heart = createHeartbeat(2, 3);
    heart.beat();
    for (let i = 0; i < 10; i += 1) heart.rest();
    assert.equal(heart.beat().verdict, 'ok');
  });
});

describe('createKeyboardGuard', () => {
  it('lets an embed hold the keyboard after a fresh press it was let have, or after Enter', () => {
    const guard = createKeyboardGuard();
    assert.equal(guard.pressed(10, true, 1000), true);
    assert.equal(guard.settle(1050), 'keep');
    guard.release();
    guard.allow(2000);
    assert.equal(guard.settle(2050), 'keep');
  });

  it('takes the keyboard back twice and stops the embed the third time', () => {
    const guard = createKeyboardGuard();
    const verdicts = Array.from({ length: EMBED_TAKE_BACKS_TO_STOP }, (_, i) => guard.settle(1000 * i));
    assert.deepEqual(verdicts, ['take-back', 'take-back', 'stop']);
  });

  it('forgives take-backs after a press, and excuses focus right after a press it was not let have', () => {
    const guard = createKeyboardGuard();
    guard.settle(0);
    guard.settle(10);
    guard.pressed(5, true, 20);
    guard.release();
    assert.equal(guard.settle(30), 'take-back');
    // A stale press, or one the board did not let through, excuses once.
    assert.equal(guard.pressed(5000, true, 100), false);
    assert.equal(guard.settle(100 + EMBED_EXCUSE_MS), 'excused');
    assert.equal(guard.pressed(5, false, 1000), false);
    assert.equal(guard.settle(1000 + EMBED_EXCUSE_MS + 1), 'take-back');
  });

  it('ends a hold when focus goes elsewhere, unless the embed was just handed the keyboard', () => {
    const guard = createKeyboardGuard();
    guard.allow(1000);
    guard.left(1100);
    assert.ok(guard.owner);
    guard.left(1400);
    assert.ok(!guard.owner);
  });
});

describe('stopped embeds', () => {
  it('says why; an embed stopped for the keyboard or for not responding runs again in place', () => {
    assert.equal(EMBED_STOP_MESSAGES.silent, 'Web embed stopped. It wasn’t responding.');
    assert.equal(EMBED_STOP_MESSAGES.keyboard, 'Web embed disabled: It kept taking over the keyboard.');
    assert.equal(EMBED_STOP_MESSAGES.navigated, 'Web embed disabled. It navigated away from its content. Reopen the board to run it again.');
    for (const reason of ['keyboard', 'silent'] as const) assert.ok(canRunEmbedAgain(reason));
    for (const reason of ['navigated', 'flooded'] as const) assert.ok(!canRunEmbedAgain(reason));
  });

  it('names the embed when announcing a keyboard stop, cutting long titles', () => {
    assert.equal(embedKeyboardStopMessage(undefined, 'Return'), 'A web embed was disabled: It kept taking over the keyboard. Press Return on it to run it again.');
    assert.equal(embedKeyboardStopMessage('Clock', 'Enter'), 'Clock was disabled: It kept taking over the keyboard. Press Enter on it to run it again.');
    assert.ok(embedKeyboardStopMessage('x'.repeat(31), 'Enter').startsWith('x'.repeat(31) + ' was disabled'));
    assert.ok(embedKeyboardStopMessage('x'.repeat(40), 'Enter').startsWith('x'.repeat(30) + '… was disabled'));
  });

  it('says what an embed that is not running normally is, after its name', () => {
    assert.equal(embedItemName('Web embed', 'runs'), 'Web embed');
    assert.equal(embedItemName('Web embed', 'hung'), 'Web embed, not responding');
    assert.equal(embedItemName('Web embed', 'stopped'), 'Web embed, stopped');
    assert.equal(embedItemName('Web embed', 'off'), 'Web embed, disabled');
    assert.equal(EMBED_SILENCE_MESSAGES.stopped(1), 'The board stopped a web embed. It wasn’t responding.');
    assert.equal(EMBED_SILENCE_MESSAGES.stopped(2), 'The board stopped 2 web embeds. They weren’t responding.');
    assert.equal(EMBED_SILENCE_MESSAGES.takenBack(true, 'Return'), 'Back on the board. To use the web embed, press Return on it.');
  });

  it('keeps a stop for the HTML it stopped; Enter uses a running embed and runs a keyboard-stopped one again', () => {
    const element = embed('e1');
    assert.equal(embedKeyState(element), 'runs');
    assert.equal(embedEnterAction(element), 'use');

    stopEmbed('e1', element.html, 'keyboard');
    assert.equal(embedStopFor(useEmbedStops.getState().stops, 'e1', element.html), 'keyboard');
    assert.equal(embedKeyState(element), 'off');
    assert.equal(embedEnterAction(element), 'run-again');
    // Editing the HTML ends the stop.
    assert.equal(embedKeyState({ ...element, html: '<p>New</p>' }), 'runs');

    stopEmbed('e1', element.html, 'navigated');
    assert.equal(embedKeyState(element), undefined);
    assert.equal(embedEnterAction(element), undefined);
    stopEmbed('e1', element.html, 'silent');
    assert.equal(embedEnterAction(element), 'run-again');
    clearEmbedStop('e1');
    assert.equal(embedKeyState(element), 'runs');
    // One not responding now runs again on Enter too.
    setEmbedShown('e1', 'hung');
    assert.equal(embedEnterAction(element), 'run-again');
    setEmbedShown('e1', undefined);
    assert.equal(embedEnterAction(element), 'use');
  });

  it('has nothing for Enter to do to an empty or refused embed', () => {
    assert.equal(embedKeyState(embed('e2', '  ')), undefined);
    assert.equal(embedKeyState(embed('e3', '<iframe src=x>')), undefined);
  });
});
