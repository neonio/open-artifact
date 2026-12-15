/** Following the agent on the board: what can be followed, the camera in the follower's terms, and the words. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { followView } from '@openartifactsai/editor-kit';
import type { ArrowElement, BoardElement, NoteElement } from '@openartifactsai/whiteboard-core';
import { agentViewDescription, FOLLOW_AGENT_ANNOUNCEMENTS, FOLLOW_AGENT_LABELS, followBoxes, followScreen, fromFollowCamera, isArrowKey, toFollowCamera } from '../src/lib/follow-agent.ts';

const note = (id: string, x: number, extra: Partial<NoteElement> = {}): NoteElement => ({ type: 'note', id, x, y: 0, w: 100, h: 100, color: 'yellow', text: '', tilt: 0, ...extra });
/** An id in the form a page mints: eight base-36 digits of time, a dash, five more. */
const minted = (time: number, tail = 'abcde') => `${time.toString(36).padStart(8, '0')}-${tail}`;

describe('what can be followed', () => {
  const now = Date.UTC(2026, 11, 2);
  it('leaves out what a person added on a page, keeps the agent’s and stored ids', () => {
    const elements: BoardElement[] = [note('plan', 0), note(minted(now), 200), note(minted(now, 'fghij'), 400, { by: 'agent' })];
    const byId = new Map(elements.map((element) => [element.id, element]));
    assert.deepEqual([...followBoxes(elements, byId, undefined, now).keys()], ['plan', minted(now, 'fghij')]);
  });

  it('keys arrows apart, as minor items, with their line as the box', () => {
    const arrow: ArrowElement = { type: 'arrow', id: 'a1', from: 'n1', to: [300, 0], head: 'end', dash: false, color: 'ink' };
    const elements: BoardElement[] = [note('n1', 0), arrow];
    const boxes = followBoxes(elements, new Map(elements.map((element) => [element.id, element])), undefined, now);
    const keys = [...boxes.keys()];
    assert.deepEqual(keys.map(isArrowKey), [false, true]);
    assert.ok(boxes.get(keys[1]!)!.w > 0);
  });
});

describe('the camera in the follower’s terms', () => {
  const insets = { top: 56, bottom: 88 };
  it('goes there and back', () => {
    const camera = { x: 120, y: -40, zoom: 1.5 };
    assert.deepEqual(fromFollowCamera(toFollowCamera(camera, insets), insets), camera);
  });

  it('sees the board between the top and bottom chrome', () => {
    const camera = { x: 100, y: 200, zoom: 2 };
    const view = followView(toFollowCamera(camera, insets), followScreen(1000, 800, insets));
    assert.deepEqual(view, { x: 100, y: 200 + 56 / 2, w: 500, h: (800 - 56 - 88) / 2 });
  });
});

describe('the words', () => {
  it('says where new work lies', () => {
    assert.equal(FOLLOW_AGENT_LABELS.go(1, 'n'), 'Go to the new item above, and follow the agent for the rest of this ask.');
    assert.equal(FOLLOW_AGENT_LABELS.go(3, 'e'), 'Go to the 3 new items to the right, and follow the agent for the rest of this ask.');
    assert.equal(FOLLOW_AGENT_LABELS.count(3), '3 new');
    assert.equal(FOLLOW_AGENT_ANNOUNCEMENTS.outOfView(1, 's'), '1 new item below, out of view.');
    assert.equal(FOLLOW_AGENT_ANNOUNCEMENTS.outOfView(2, 'w', FOLLOW_AGENT_ANNOUNCEMENTS.beganHere), 'Following the agent. Press Escape to stop. 2 new items to the left, out of view.');
  });
});

describe('the area the agent is showing', () => {
  it('names the largest visible section, its neighbors, the whole page and empty space', () => {
    const section: BoardElement = { type: 'container', id: 'Team', x: 0, y: 0, w: 260, h: 160, text: 'Team', color: 'white' };
    const items = [section, note('a', 52), note('b', 460), note('c', 760)];
    const here = (x: number, w: number) => agentViewDescription(items, { x, y: -60, w, h: 300 }, item => item.id);
    assert.equal(here(-10, 400), 'The agent is showing Team');
    assert.equal(here(-10, 600), 'The agent is showing Team, and 1 more item');
    assert.equal(here(-10, 960), 'The agent is showing the whole board');
    assert.equal(here(1000, 240), 'The agent is showing an empty part of the board');
  });
});
