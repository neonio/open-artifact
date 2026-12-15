import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentSessionLine } from '../src/agent.ts';

test("a page's working line names the owner session and its model, with the rest in its tip", () => {
  assert.deepEqual(agentSessionLine({ app: 'Antigravity', title: 'Agent cursor', model: 'Gemini 4 Carbon', effort: 'High' }), {
    text: '“Agent cursor” · Gemini 4 Carbon (High)',
    tip: 'Antigravity session: Agent cursor\nModel: Gemini 4 Carbon\nEffort: High',
  });
  assert.deepEqual(agentSessionLine({ app: 'Codex', model: 'gpt-6.2-sol' }), { text: 'Codex · gpt-6.2-sol', tip: 'Codex\nModel: gpt-6.2-sol' });
  assert.deepEqual(agentSessionLine({ title: 'Untitled app' }), { text: '“Untitled app”', tip: 'Session: Untitled app' });
  // Only the app: the page already names the agent, so there is nothing to add.
  assert.equal(agentSessionLine({ app: 'Antigravity' }), null);
  assert.equal(agentSessionLine(undefined), null);
});
