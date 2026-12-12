#!/usr/bin/env node
/**
 * A fake agent app's command line for the e2e suite `agents`: `node fake-agent-bin.mjs <app> <args…>`, run by a
 * `claude` / `codex` / `copilot` / `grok` / `hermes` / `pi` / … script on PATH (or inside a fake `.app`, or named by
 * an `OPEN_ARTIFACTS_<PROGRAM>_BIN` variable: `workbuddy`). It appends its argv to `$FAKE_AGENT_LOG` (one JSON line)
 * and does what `fake-agent-apps.mjs` says that app does, under `$HOME`.
 */
import { appendFileSync } from 'node:fs';
import { fakeAgentApp } from './fake-agent-apps.mjs';

const [app, ...args] = process.argv.slice(2);
if (process.env.FAKE_AGENT_LOG) appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ app, args })}\n`);
const result = fakeAgentApp({ app, args, home: process.env.HOME, env: process.env });
if (result.stdout) process.stdout.write(`${result.stdout}\n`);
if (result.stderr) process.stderr.write(`${result.stderr}\n`);
process.exitCode = result.code;
