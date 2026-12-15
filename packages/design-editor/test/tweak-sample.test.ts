import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleTweaks, tweakPrompt, useChatAfter } from '../src/lib/tweaks/sample.ts';

test('a tweak request fences just the selected markup, omits embedded images and limits the excerpt', () => {
  const source = '<img src="data:image/png;base64,DEADBEEF"><p>Example</p>' + 'x'.repeat(14500) + 'private tail';
  const prompt = tweakPrompt({ words: '  Bolder text  ', change: 1 }, source);
  assert.match(prompt, /number 2/);
  assert.match(prompt, /<<<UNTRUSTED-DATA-.+>>>[\s\S]*Example[\s\S]*<<<END-UNTRUSTED-DATA-/);
  assert.doesNotMatch(prompt, /DEADBEEF|private tail|x{12001}/);
  assert.ok(prompt.endsWith('Bolder text'));
});

test('no ideas, cancellation and permission errors stop a request without a retry', async () => {
  const stop = new AbortController();
  const ask = (json: () => Promise<unknown>) => sampleTweaks({ json }, { ideas: true }, '<b>Example</b>', stop.signal);
  let calls = 0;
  assert.deepEqual(await ask(async () => { calls++; return []; }), []);
  assert.equal(calls, 1);
  const refused = { code: 'not_granted' };
  await assert.rejects(ask(async () => { calls++; throw refused; }), error => error === refused);
  assert.equal(calls, 2);
  assert.equal(useChatAfter(refused), true);
  assert.equal(useChatAfter({ code: 'overloaded' }), false);
  assert.deepEqual(await ask(async () => { calls++; stop.abort(); return ['unusable']; }), []);
  assert.deepEqual(await ask(async () => { calls++; return []; }), []);
  assert.equal(calls, 3);
});

test('at most two attempts are made when both answers are unreadable', async () => {
  const stop = new AbortController();
  const prompts: string[] = [];
  const recipes = await sampleTweaks({ async json(prompt, options) {
    assert.equal(options?.signal, stop.signal);
    assert.equal(options?.cache, false);
    prompts.push(prompt);
    if (prompts.length === 1) throw { code: 'invalid_json' };
    return [{ name: 'No controls' }];
  } }, { words: 'Lighter' }, '<p>Shade</p>', stop.signal);
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0], prompts[1]);
  assert.deepEqual(recipes, []);
});
