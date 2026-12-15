/** The pages list: who is on each page, and which pages the agent changed meanwhile. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AFTER_WORK_MS, changedName, createChangedPages, FIRST_FILL_GAP_MS, FIRST_FILL_QUIET_MS } from '../src/lib/changed-pages.ts';
import { faceTip, onThisPage, PAGE_PEOPLE_KEPT, pagePeople, type PagePeer } from '../src/lib/page-people.ts';

const peer = (id: string, user: string, page?: string, kind: 'person' | 'agent' = 'person'): PagePeer => ({ id, name: `Name ${user}`, kind, user, color: '#123456', ...(page ? { page } : {}) });

describe('who is on each page', () => {
  it('counts each person once, leaves the agent out, and keeps the first few', () => {
    const peers = [peer('t2', 'ada'), peer('t1', 'ada'), peer('t3', 'bo', 'p2'), peer('a', 'agent', undefined, 'agent')];
    for (let index = 0; index < PAGE_PEOPLE_KEPT + 2; index += 1) peers.push(peer(`x${index}`, `u${index}`, 'p3'));
    const people = pagePeople(peers);
    assert.deepEqual(people.get('p1'), { people: [{ key: 'ada', peer: 't1', name: 'Name ada', color: '#123456' }], total: 1 });
    assert.equal(people.get('p2')?.total, 1);
    assert.equal(people.get('p3')?.people.length, PAGE_PEOPLE_KEPT);
    assert.equal(people.get('p3')?.total, PAGE_PEOPLE_KEPT + 2);
  });

  it('puts those who say who they are first, then keeps a fixed order', () => {
    const people = pagePeople([peer('z9', 'z9'), peer('t5', 'cy'), peer('t4', 'bo')]).get('p1')!;
    assert.deepEqual(people.people.map((person) => person.key), ['bo', 'cy', 'z9']);
  });

  it('says who is there', () => {
    const two = pagePeople([peer('a', 'Ada', 'p2'), peer('b', 'Bo', 'p2')]).get('p2')!;
    assert.equal(onThisPage(two), 'On this page: Name Ada, Name Bo');
    assert.equal(onThisPage({ ...two, total: 4 }), 'On this page: Name Ada, Name Bo, and 2 more');
    assert.equal(faceTip('Ada', false), 'Follow Ada');
    assert.equal(faceTip('Ada', true), 'Stop following Ada');
  });
});

describe('pages changed meanwhile', () => {
  function setup() {
    let now = 0;
    const agent = { working: false, hidden: false };
    const marks = createChangedPages({ now: () => now, working: () => agent.working, hidden: () => agent.hidden });
    return { marks, agent, advance: (ms: number) => void (now += ms) };
  }

  it('marks pages other than the open one while the agent works, and a while after', () => {
    const { marks, agent, advance } = setup();
    assert.deepEqual(marks.changed(['p2'], false, 'p1', false), [], 'nothing while the agent is idle with others here');
    assert.deepEqual(marks.changed(['p2'], false, 'p1', true), ['p2'], 'alone, a change is the agent\'s');
    agent.working = true;
    marks.look();
    assert.deepEqual(marks.changed(['p1', 'p2'], false, 'p1', false), ['p2']);
    agent.working = false;
    marks.look();
    advance(AFTER_WORK_MS - 1);
    assert.deepEqual(marks.changed(['p3'], false, 'p1', false), ['p3']);
    advance(1);
    assert.deepEqual(marks.changed(['p3'], false, 'p1', false), []);
  });

  it('counts the time after work from when a hidden page shows again', () => {
    const { marks, agent, advance } = setup();
    agent.working = true;
    marks.look();
    agent.hidden = true;
    agent.working = false;
    marks.look();
    advance(AFTER_WORK_MS * 2);
    agent.hidden = false;
    marks.look();
    advance(AFTER_WORK_MS - 1);
    assert.deepEqual(marks.changed(['p2'], false, 'p1', false), ['p2']);
  });

  it('marks nothing while the agent fills an empty board', () => {
    const { marks, agent, advance } = setup();
    agent.working = true;
    marks.look();
    assert.deepEqual(marks.changed(['p2'], true, 'p1', false), []);
    assert.equal(marks.filling(), true);
    assert.deepEqual(marks.changed(['p3'], false, 'p1', false), []);
    agent.working = false;
    marks.look();
    advance(FIRST_FILL_GAP_MS + FIRST_FILL_QUIET_MS);
    marks.tick();
    advance(FIRST_FILL_QUIET_MS);
    marks.tick();
    assert.equal(marks.filling(), false);
  });

  it('names a changed page', () => {
    assert.equal(changedName('Plan'), 'Plan, changed');
  });
});
