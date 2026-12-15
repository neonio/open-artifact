import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FRESH_GUARD, guardOnProps, waitBeforeTry, type GuardState, type MountHolder } from '../src/import-guard.ts';
import { createLogicBase } from '../src/runtime/logic.ts';

const failing = (tries: number, triedAt = 0): GuardState => ({ ...FRESH_GUARD, version: 1, content: 'a', error: 'boom', tries, triedAt });

describe('import guard', () => {
  it('starts over when the owner changes', () => {
    assert.deepEqual(guardOnProps(failing(5), 2, 'a', 10), { error: null, version: 2, content: 'a', tries: 0, triedAt: 0, dueLater: false });
  });

  it('does nothing when the same content draws again', () => {
    assert.equal(guardOnProps(failing(2), 1, 'a', 10), null);
  });

  it('tries a failing component again with new props, five times in a row, then on a timer', () => {
    assert.deepEqual(guardOnProps(failing(0), 1, 'b', 10), { error: null, version: 1, content: 'b', tries: 1, triedAt: 10, dueLater: false });
    assert.deepEqual(guardOnProps(failing(4), 1, 'b', 10), { error: null, version: 1, content: 'b', tries: 5, triedAt: 10, dueLater: false });
    assert.deepEqual(guardOnProps(failing(5), 1, 'b', 10), { content: 'b', dueLater: true });
    assert.deepEqual([5, 6, 7, 9, 20].map(waitBeforeTry), [1000, 2000, 4000, 16000, 30000]);
  });

  it('forgets earlier tries once the component has drawn for a while', () => {
    const drawing = { ...failing(5, 1000), error: null };
    assert.deepEqual(guardOnProps(drawing, 1, 'b', 2000), { content: 'b', tries: 5 });
    assert.deepEqual(guardOnProps(drawing, 1, 'b', 31_001), { content: 'b', tries: 0 });
  });
});

describe('mounting while an import in the content fails', () => {
  const component = (remade: boolean) => {
    const Base = createLogicBase(() => () => null, { remade });
    const calls: string[] = [];
    class Logic extends (Base as unknown as new (props: Record<string, unknown>) => MountHolder & Record<string, unknown>) {
      componentDidMount() { calls.push('mount'); }
      componentDidUpdate() { calls.push('update'); }
      componentWillUnmount() { calls.push('unmount'); }
    }
    const logic = new Logic({}) as unknown as MountHolder & { componentDidMount(): void; componentDidUpdate(): void; componentWillUnmount(): void; forceUpdate(): void };
    let forced = 0;
    logic.forceUpdate = () => void (forced += 1);
    return { logic, calls, forced: () => forced };
  };
  const tick = () => new Promise((resolve) => queueMicrotask(() => resolve(null)));

  it('a remade component waits for the failing import, then mounts once it draws', async () => {
    const { logic, calls, forced } = component(true);
    const guard = {};
    logic.importFailing(guard, true);
    logic.componentDidMount();
    logic.componentDidUpdate();
    assert.deepEqual(calls, []);
    logic.importFailing(guard, false);
    await tick();
    assert.equal(forced(), 1);
    logic.componentDidUpdate();
    logic.componentDidUpdate();
    assert.deepEqual(calls, ['mount', 'update']);
  });

  it('one that never mounted does not unmount; a first one mounts at once', () => {
    const held = component(true);
    held.logic.importFailing({}, true);
    held.logic.componentDidMount();
    held.logic.componentWillUnmount();
    assert.deepEqual(held.calls, []);
    const first = component(false);
    first.logic.importFailing({}, true);
    first.logic.componentDidMount();
    assert.deepEqual(first.calls, ['mount']);
  });
});
