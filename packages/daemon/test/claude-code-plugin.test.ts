/**
 * The Claude Code plugin (`plugins/claude-code`): its comments monitor starts only once the session uses the skill.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const PLUGIN = resolve(ROOT, 'plugins', 'claude-code');
const json = (file: string): unknown => JSON.parse(readFileSync(resolve(PLUGIN, file), 'utf8'));

// 2026-12-09 (issue #140): with no `when`, Claude Code started the monitor in every interactive session and ran it to
// the session's end, so `/goal` kept deferring its check and apps that wait for no background task (Orca's
// automations) never saw a session finish, also where Open Artifacts was never used. Claude Code compares
// `on-skill-invoke:` with the name the skill was invoked by, plugin and skill: the skill's name alone never starts it.
test('the comments monitor starts the first time the session uses the open-artifacts skill', () => {
  const monitors = json('monitors/monitors.json') as Array<{ name: string; command: string; description: string; when?: string }>;
  assert.equal(monitors.length, 1);
  const [monitor] = monitors;
  const plugin = (json('.claude-plugin/plugin.json') as { name: string }).name;
  const skill = /^name:\s*(\S+)\s*$/m.exec(readFileSync(resolve(ROOT, 'skills', 'open-artifacts', 'SKILL.md'), 'utf8'))?.[1];
  assert.equal(plugin, 'open-artifacts');
  assert.equal(skill, 'open-artifacts');
  assert.equal(monitor!.when, `on-skill-invoke:${plugin}:${skill}`);
  assert.match(monitor!.command, / watch --harness claude-code$/);
});
