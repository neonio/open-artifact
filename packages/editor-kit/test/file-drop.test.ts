import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { guardFileDrops, type FileDragEvent, type FileDropTarget, type FileDropWindow } from '../src/file-drop.ts';

function fakeWindow() {
  const listeners = new Map<string, Set<(event: FileDragEvent) => void>>();
  const win: FileDropWindow = {
    addEventListener: (type, listener) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener),
    removeEventListener: (type, listener) => void listeners.get(type)?.delete(listener),
  };
  const fire = (type: string, types: string[], options: { defaultPrevented?: boolean; target?: FileDropTarget | null; path?: readonly unknown[] } = {}) => {
    const event = {
      type,
      defaultPrevented: options.defaultPrevented ?? false,
      target: options.target ?? null,
      composedPath: options.path ? () => options.path! : undefined,
      dataTransfer: { types, dropEffect: 'copy' },
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    for (const listener of listeners.get(type) ?? []) listener(event);
    return event;
  };
  return { win, fire, count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0) };
}

describe('guardFileDrops', () => {
  it('keeps a file dropped where nothing takes it from opening in place of the editor', () => {
    const { win, fire, count } = fakeWindow();
    const stop = guardFileDrops(win);
    const over = fire('dragover', ['Files']);
    assert.equal(over.defaultPrevented, true);
    assert.equal(over.dataTransfer.dropEffect, 'none');
    assert.equal(fire('drop', ['Files']).defaultPrevented, true);
    stop();
    assert.equal(count(), 0);
  });

  it('refuses text dragged in from outside except over an editable field, and leaves drops a handler took alone', () => {
    const { win, fire } = fakeWindow();
    guardFileDrops(win);
    assert.equal(fire('drop', ['text/plain']).defaultPrevented, true);
    assert.equal(fire('drop', ['text/plain'], { path: [{ isContentEditable: true }] }).defaultPrevented, false);
    assert.equal(fire('drop', ['text/uri-list'], { path: [{ matches: (selector: string) => selector.includes('textarea:read-write') }] }).defaultPrevented, false);
    assert.equal(fire('drop', ['Files'], { path: [{ isContentEditable: true }] }).defaultPrevented, true, 'a file still is not dropped into text');
    const taken = fire('dragover', ['Files'], { defaultPrevented: true });
    assert.equal(taken.dataTransfer.dropEffect, 'copy');
  });

  it('leaves a drag that started inside the page to the page', () => {
    const { win, fire } = fakeWindow();
    guardFileDrops(win);
    fire('dragstart', ['text/plain']);
    assert.equal(fire('dragover', ['text/plain']).defaultPrevented, false);
    fire('dragend', []);
    assert.equal(fire('dragover', ['text/plain']).defaultPrevented, true);
  });

  it('only dismisses a popup for incoming files and forgets an accepted target when the drag moves on', () => {
    const { win, fire, count } = fakeWindow();
    let focused = 0;
    let dismissed = 0;
    const stop = guardFileDrops({ ...win, document: { hasFocus: () => false }, focus: () => focused++ }, () => dismissed++);
    fire('dragstart', ['Files']);
    assert.equal(fire('dragenter', ['Files']).defaultPrevented, false);
    fire('dragend', []);
    fire('dragenter', ['text/plain']);
    assert.equal(dismissed, 0);
    fire('dragover', ['Files'], { defaultPrevented: true });
    assert.equal(fire('dragenter', ['Files']).defaultPrevented, true);
    assert.equal(dismissed, 1);
    fire('drop', ['Files']);
    assert.equal(focused, 0);
    fire('dragover', ['Files'], { defaultPrevented: true });
    fire('drop', ['Files']);
    assert.equal(focused, 1);
    stop();
    assert.equal(count(), 0);
  });

  it('leaves enabled file inputs alone, but blocks drops on disabled ones', () => {
    const { win, fire } = fakeWindow();
    guardFileDrops(win);
    const enabled = fire('drop', ['Files'], { path: [{ tagName: 'INPUT', type: 'file', disabled: false }] });
    assert.equal(enabled.defaultPrevented, false);
    const disabled = fire('drop', ['Files'], { target: { tagName: 'INPUT', type: 'file', disabled: true } });
    assert.equal(disabled.defaultPrevented, true);
  });
});
