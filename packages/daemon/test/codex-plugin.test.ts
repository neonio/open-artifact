import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const file = new URL('../../../plugins/codex/hooks/hooks.json', import.meta.url);
type Handler = { command: string; commandWindows?: string };
const { hooks } = JSON.parse(readFileSync(file, 'utf8')) as { hooks: Record<string, { hooks: Handler[] }[]> };

test('Codex hooks find the launcher from the session folder and pass through the event and stdin', () => {
  const root = tempDir('open-artifacts Codex #159-');
  const cwd = tempDir('open-artifacts-session-');
  const scripts = join(root, 'skills', 'open-artifacts', 'scripts');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'open-artifacts.mjs'), `
    import { readFileSync } from 'node:fs';
    console.log(JSON.stringify({ args: process.argv.slice(2), input: readFileSync(0, 'utf8') }));
  `);

  for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop']) {
    const { command, commandWindows } = hooks[event]![0]!.hooks[0]!;
    const input = JSON.stringify({ hook_event_name: event, session_id: 'codex-test', cwd });
    const options = { cwd, env: { ...process.env, PLUGIN_ROOT: root }, input, encoding: 'utf8' as const };
    const expected = { args: ['hook', event, '--harness', 'codex'], input };
    if (process.platform === 'win32') {
      const windows = commandWindows ?? command;
      assert.deepEqual(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windows], options)), expected);
      assert.deepEqual(JSON.parse(execSync(windows, options)), expected);
    } else {
      assert.deepEqual(JSON.parse(execSync(command, options)), expected);
    }
  }
});
