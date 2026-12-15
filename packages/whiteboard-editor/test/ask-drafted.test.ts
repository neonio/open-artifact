import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askStatusLabel } from '../src/collab/ask-status.ts';

test('a request drafted into the conversation is labelled as waiting for the person to send it', () => {
  assert.equal(askStatusLabel('delivered', { wakesIdle: true, drafted: true, waitingForPerson: true }), 'In the conversation, for you to send');
  assert.equal(askStatusLabel('delivered', { wakesIdle: true }), 'Sent to the agent');
  assert.equal(askStatusLabel('queued', { wakesIdle: false, drafted: true }), 'Queued for its next turn', 'only a delivered request is drafted');
});
