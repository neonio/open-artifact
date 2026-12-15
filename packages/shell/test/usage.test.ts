import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ArtifactUsageSummary, ModelsListResponse, SampleUsageRecord, SampleUsageTotals, SampleUsedEvent, ShellBoot } from '@openartifactsai/protocol';
import { translate, type MessageKey } from '../src/lib/i18n.ts';
import {
  accuracyNotes,
  accuracyOf,
  changeSourceOf,
  compactNumber,
  csvField,
  durationText,
  harnessDetailOf,
  harnessOf,
  hourText,
  isSubscription,
  notThisPageOf,
  recordTokensText,
  sortUsageRows,
  sourceLabelOf,
  sourceOptions,
  stopAllowingOf,
  tierOf,
  tokenCell,
  tokensText,
  typeNameOf,
  usageCsv,
  usageFileName,
  usageJson,
  usageRows,
  type UsageRow,
} from '../src/lib/usage.ts';
import { alwaysAllowOf, alwaysAllowRequest, alwaysSourceOf, limitsRequestOf, typeAllowancesOf } from '@openartifactsai/library-page/settings';
import { settingsOfHash } from '../src/home/library/page.ts';
import { siteSettingsHash } from '../src/home/site-library.ts';
import { badgeOf, badgeText, hostTakesUsage, modelNoticeMessage, modelUseMessage, noticeAfter, noticeInPage, noticeOnEvent, type UsageNotice } from '../src/shell/usage.ts';
import { toHostMessage } from '../src/shell/model.ts';
import { pageBehindDialog } from '../src/shell/page-inert.ts';
import { useShell } from '../src/shell/store.ts';

const say = (key: MessageKey, vars?: Record<string, string | number>): string => translate('en', key, vars);

const totals = (patch: Partial<SampleUsageTotals> = {}): SampleUsageTotals => ({ calls: 0, input: 0, output: 0, estimated: 0, unreported: 0, ...patch });

const record = (patch: Partial<SampleUsageRecord> = {}): SampleUsageRecord => ({
  at: '2026-11-28T10:00:00.000Z',
  artifactId: 'art_1',
  provider: 'work-openai',
  model: 'gpt-5',
  input: 1200,
  output: 340,
  tokens: 'exact',
  ms: 1500,
  code: 'ok',
  rounds: 1,
  ...patch,
});

const summary = (patch: Partial<ArtifactUsageSummary> = {}): ArtifactUsageSummary => ({
  artifactId: 'art_1',
  today: totals(),
  month: totals(),
  total: totals(),
  hour: { calls: 0, limit: 60 },
  recent: [],
  ...patch,
});

const used = (patch: Partial<SampleUsedEvent> = {}): SampleUsedEvent => ({
  type: 'sample/used',
  artifactId: 'art_1',
  phase: 'end',
  provider: 'harness:claude-code',
  source: 'Claude Code',
  running: 0,
  today: totals({ calls: 12, input: 30_000, output: 4_000 }),
  ...patch,
});

const models: Pick<ModelsListResponse, 'providers' | 'harnesses' | 'default'> = {
  default: 'work-openai',
  providers: [
    { name: 'work-openai', kind: 'openai', label: 'Work OpenAI', baseUrl: 'https://api.openai.com/v1', host: 'api.openai.com', hasKey: true, keyHint: 'abcd', models: { default: 'gpt-5' }, allowModels: [] },
    { name: 'local', kind: 'openai', label: '', baseUrl: 'http://127.0.0.1:11434/v1', host: '127.0.0.1', hasKey: false, models: { default: 'llama' }, allowModels: [] },
  ],
  harnesses: [
    { provider: 'harness:claude-code', title: 'Claude Code', available: true },
    { provider: 'harness:codex', title: 'Codex', available: false, reason: 'Codex is not connected' },
  ],
};

describe('number formatting', () => {
  it('is compact, by locale', () => {
    assert.equal(compactNumber(12, 'en'), '12');
    assert.equal(compactNumber(999, 'en'), '999');
    assert.equal(compactNumber(3_400, 'en'), '3.4K');
    assert.equal(compactNumber(34_000, 'en'), '34K');
    assert.equal(compactNumber(1_250_000, 'en'), '1.3M');
    assert.equal(compactNumber(34_000, 'zh-CN'), '3.4万');
    assert.equal(compactNumber(Number.NaN, 'en'), '0');
    assert.equal(compactNumber(-5, 'en'), '0');
  });

  it('says durations and the hour against its limit', () => {
    assert.equal(durationText(850), '850 ms');
    assert.equal(durationText(1500), '1.5 s');
    assert.equal(durationText(42_000), '42 s');
    assert.equal(durationText(125_000), '2 min 5 s');
    assert.equal(durationText(120_000), '2 min');
    assert.equal(hourText({ calls: 12, limit: 60 }, say), '12 / 60 this hour');
    assert.equal(hourText({ calls: 3, limit: 0 }, say), '3 this hour (no hourly limit)');
  });
});

describe('token accuracy', () => {
  it('tells exact, estimated, partly and wholly unreported apart', () => {
    assert.equal(accuracyOf(totals()), 'none');
    assert.equal(accuracyOf(totals({ calls: 3, input: 10 })), 'exact');
    assert.equal(accuracyOf(totals({ calls: 3, input: 10, estimated: 1 })), 'estimated');
    assert.equal(accuracyOf(totals({ calls: 3, input: 10, unreported: 1 })), 'partial');
    assert.equal(accuracyOf(totals({ calls: 3, unreported: 3 })), 'unreported');
  });

  it('never shows a precise number that is not', () => {
    assert.equal(tokensText(totals({ calls: 2, input: 30_000, output: 4_000 }), say, 'en'), '34K tokens');
    assert.equal(tokensText(totals({ calls: 2, input: 30_000, output: 4_000, estimated: 1 }), say, 'en'), '~34K tokens');
    assert.equal(tokensText(totals({ calls: 2, input: 30_000, output: 4_000, unreported: 1 }), say, 'en'), '~34K tokens');
    assert.equal(tokensText(totals({ calls: 2, unreported: 2 }), say, 'en'), null, 'unreported: calls only');
    assert.equal(tokenCell(totals({ calls: 2, unreported: 2 }), 'input', 'en'), '—');
    assert.equal(tokenCell(totals({ calls: 2, input: 12_345, estimated: 1 }), 'input', 'en'), '~12,345');
    assert.equal(tokenCell(totals({ calls: 2, input: 12_345 }), 'input', 'en'), '12,345');
  });

  it('says in words which numbers are estimated or missing, naming the source', () => {
    assert.deepEqual(accuracyNotes(totals({ calls: 3, input: 1 }), say), []);
    const name = (ref: string): string => ({ 'harness:claude-code': 'Claude Code', 'harness:copilot': 'GitHub Copilot' })[ref] ?? ref;
    const notes = accuracyNotes(totals({ calls: 5, input: 1, estimated: 2, unreported: 1, unreportedBy: ['harness:claude-code'] }), say, name);
    assert.equal(notes.length, 2);
    assert.match(notes[0]!, /2 of 5 calls are estimated/);
    assert.match(notes[1]!, /Claude Code reported no token numbers for 1 of 5 calls/);
    // Calls of several sources, or totals that do not say whose: nobody is named.
    const mixed = accuracyNotes(totals({ calls: 5, input: 1, unreported: 2, unreportedBy: ['harness:cursor', 'harness:copilot'] }), say, name);
    assert.match(mixed[0]!, /^No token numbers were reported for 2 of 5 calls/);
    assert.match(accuracyNotes(totals({ calls: 5, input: 1, unreported: 1 }), say, name)[0]!, /^No token numbers were reported/);
  });

  it('says each recent call without its content', () => {
    assert.equal(recordTokensText(record(), say, 'en'), '1.2K in · 340 out');
    assert.equal(recordTokensText(record({ tokens: 'estimated' }), say, 'en'), '1.2K in · 340 out · estimated');
    assert.equal(recordTokensText(record({ tokens: 'unreported', input: undefined, output: undefined }), say, 'en'), 'not reported');
    assert.equal(recordTokensText(record({ cached: true }), say, 'en'), 'from the cache');
  });
});

describe('the AI mark', () => {
  it('shows only for an artifact that called a model', () => {
    assert.equal(badgeOf(null, null), null);
    assert.equal(badgeOf(summary(), null), null, 'a summary of nothing');
    const fromSummary = badgeOf(summary({ total: totals({ calls: 1 }), recent: [record()] }), null, models);
    assert.equal(fromSummary?.source, 'Work OpenAI');
    assert.equal(fromSummary?.running, false);
    const fromEvent = badgeOf(null, used({ running: 1, phase: 'start' }));
    assert.equal(fromEvent?.source, 'Claude Code');
    assert.equal(fromEvent?.running, true);
  });

  it('the newest event wins over the summary read at load', () => {
    const badge = badgeOf(summary({ today: totals({ calls: 3 }), total: totals({ calls: 9 }) }), used());
    assert.equal(badge?.today.calls, 12);
  });

  it('says source, calls and tokens; a narrow bar says the count', () => {
    const text = badgeText(badgeOf(null, used())!, say, 'en');
    assert.equal(text.full, 'AI · Claude Code · 12 today · 34K tokens');
    assert.equal(text.short, 'AI · 12');
    assert.equal(text.count, '12');
    assert.equal(text.title, 'This page uses an AI model (Claude Code). Click for details.');
  });

  it('estimated tokens carry ~ and the tooltip says so', () => {
    const text = badgeText(badgeOf(null, used({ today: totals({ calls: 4, input: 3000, output: 400, estimated: 4 }) }))!, say, 'en');
    assert.equal(text.full, 'AI · Claude Code · 4 today · ~3.4K tokens');
    assert.match(text.title, /4 of 4 calls are estimated/);
  });

  it('unreported tokens: calls only, and the tooltip names who did not report', () => {
    const text = badgeText(badgeOf(null, used({ today: totals({ calls: 7, unreported: 7, unreportedBy: ['harness:claude-code'] }) }))!, say, 'en');
    assert.equal(text.full, 'AI · Claude Code · 7 today');
    assert.match(text.title, /Claude Code reported no token numbers for 7 of 7 calls/);
  });

  it('the source that did not report is named as itself, not as the newest call’s source', () => {
    // The newest call was Claude Code's; the one without numbers was a cancelled Codex call earlier today.
    const one = badgeText(badgeOf(null, used({ today: totals({ calls: 5, input: 10, unreported: 1, unreportedBy: ['harness:codex'] }) }), models)!, say, 'en');
    assert.match(one.title, /Codex reported no token numbers for 1 of 5 calls/);
    assert.doesNotMatch(one.title, /Claude Code reported/);
    const two = badgeText(badgeOf(null, used({ today: totals({ calls: 5, input: 10, unreported: 2, unreportedBy: ['harness:codex', 'work-openai'] }) }), models)!, say, 'en');
    assert.match(two.title, /No token numbers were reported for 2 of 5 calls/);
  });

  it('a running call says so', () => {
    const text = badgeText(badgeOf(null, used({ running: 2, phase: 'start' }))!, say, 'en');
    assert.equal(text.title, 'This page is using an AI model now (Claude Code). Click for details.');
  });

  it('Chinese', () => {
    const zh = (key: MessageKey, vars?: Record<string, string | number>): string => translate('zh-CN', key, vars);
    assert.equal(badgeText(badgeOf(null, used())!, zh, 'zh-CN').full, 'AI · Claude Code · 今天 12 次 · 3.4万 token');
  });

  it('an agent app: the tooltip says it answers through the app, its note, and why it cannot answer now', () => {
    const withApps = { ...models, harnesses: [{ provider: 'harness:claude-code', title: 'Claude Code', available: false, reason: 'Claude Code is not connected', note: 'Uses your Claude Code plan' }] };
    const badge = badgeOf(null, used(), withApps)!;
    assert.deepEqual(badge.harness, { available: false, note: 'Uses your Claude Code plan', reason: 'Claude Code is not connected' });
    assert.equal(
      badgeText(badge, say, 'en').title,
      'This page uses an AI model (Claude Code). Click for details. Claude Code answers through the app. Uses your Claude Code plan. Claude Code is not connected.',
    );
    assert.equal(badgeOf(null, used({ provider: 'work-openai', source: 'Work OpenAI' }), withApps)!.harness, undefined, 'a key source');
  });
});

describe('agent apps as sources', () => {
  it('finds an app by its ref and words what is said beside it', () => {
    assert.equal(harnessOf('harness:codex', models)?.title, 'Codex');
    assert.equal(harnessOf('work-openai', models), undefined);
    assert.equal(harnessOf('harness:codex', { harnesses: undefined as never }), undefined, 'no list of apps');
    assert.deepEqual(harnessDetailOf(harnessOf('harness:codex', models), say), ['through the app', 'Codex is not connected']);
    assert.deepEqual(harnessDetailOf({ provider: 'harness:x', title: 'X', available: false }, say), ['through the app', 'Not available now']);
    assert.deepEqual(harnessDetailOf({ provider: 'harness:x', title: 'X', available: true, note: 'Uses your X plan' }, say), ['through the app', 'Uses your X plan']);
    assert.deepEqual(harnessDetailOf(undefined, say), []);
  });

  it('says how the app answers: through the app, over MCP, or its command line (no way: through the app)', () => {
    const zh = (key: MessageKey, vars?: Record<string, string | number>): string => translate('zh-CN', key, vars);
    const app = (way?: 'adapter' | 'mcp' | 'cli') => ({ provider: 'harness:x' as const, title: 'X', available: true, ...(way ? { way } : {}) });
    assert.deepEqual(harnessDetailOf(app('adapter'), say), ['through the app']);
    assert.deepEqual(harnessDetailOf(app('mcp'), say), ['through the app (MCP)']);
    assert.deepEqual(harnessDetailOf(app('cli'), say), ['through its command line']);
    assert.deepEqual(harnessDetailOf(app(), say), ['through the app']);
    assert.deepEqual(harnessDetailOf(app('cli'), zh), ['通过它的命令行']);
    const withCli = { ...models, harnesses: [{ provider: 'harness:claude-code', title: 'Claude Code', available: true, way: 'cli' as const }] };
    const badge = badgeOf(null, used(), withCli)!;
    assert.equal(badge.harness?.way, 'cli');
    assert.match(badgeText(badge, say, 'en').title, /Claude Code answers through its command line\./);
    assert.match(badgeText(badge, zh, 'zh-CN').title, /由 Claude Code 的命令行作答。/);
    // The newest call's own way wins over how the app answers now.
    const summary = { today: totals({ calls: 1 }), month: totals({ calls: 1 }), total: totals({ calls: 1 }), hour: { calls: 1, limit: 60 }, recent: [{ at: 1, provider: 'harness:claude-code', model: '', input: 0, output: 0, tokens: 'unreported', ms: 1, code: 'ok', rounds: 1, way: 'mcp' }] } as never;
    assert.equal(badgeOf(summary, null, withCli)!.harness?.way, 'mcp');
  });

  it('a type by its short name: no description in brackets', () => {
    assert.equal(typeNameOf('Page (free HTML)', 'page'), 'Page');
    assert.equal(typeNameOf('页面（自由 HTML）', 'page'), '页面');
    assert.equal(typeNameOf('Slides', 'slides'), 'Slides');
    assert.equal(typeNameOf('', 'page'), 'page');
  });
});

describe('a view without the bar: the host hears about model use', () => {
  const notice = (patch: Partial<UsageNotice> = {}): UsageNotice => ({ artifactId: 'art_1', source: 'Claude Code', scope: 'type', state: 'shown', ...patch });

  it('model_use: today’s calls and tokens, null when none were reported, approx when some were estimated', () => {
    assert.deepEqual(modelUseMessage(used({ running: 1 })), { openArtifacts: 'model_use', artifact: '', source: 'Claude Code', running: 1, calls: 12, tokens: 34_000, approx: false });
    assert.equal(modelUseMessage(used({ today: totals({ calls: 3, unreported: 3 }) })).tokens, null);
    assert.equal(modelUseMessage(used({ today: totals({ calls: 3, input: 10, estimated: 1 }) })).approx, true);
    assert.equal(modelUseMessage(used({ today: totals({ calls: 3, input: 10, unreported: 1 }) })).approx, true, 'some calls count without tokens');
  });

  it('model_notice: when the notice opens for this artifact, once', () => {
    assert.deepEqual(modelNoticeMessage(null, notice(), 'art_1'), { openArtifacts: 'model_notice', artifact: '', source: 'Claude Code', scope: 'type' });
    assert.equal(modelNoticeMessage(notice(), notice({ state: 'busy' }), 'art_1'), null);
    assert.equal(modelNoticeMessage(notice(), notice(), 'art_1'), null, 'already said');
    assert.equal(modelNoticeMessage(null, notice({ artifactId: 'art_2' }), 'art_1'), null);
    assert.equal(modelNoticeMessage(notice(), null, 'art_1'), null);
  });

  it('only a declared host hears it, and only while the bar is hidden; else the notice shows in the page', () => {
    const host = (declared: boolean) => ({ origin: 'app://x', caps: {}, agentName: null, declared, via: 'frame' as const, theme: null, destinations: [], sidebar: null });
    const use = modelUseMessage(used());
    assert.deepEqual(toHostMessage(host(true), use), use);
    assert.equal(toHostMessage(host(false), use), null);
    assert.equal(toHostMessage(host(false), modelNoticeMessage(null, notice(), 'art_1')!), null);
    assert.equal(hostTakesUsage({ host: host(true) }, true), true);
    assert.equal(hostTakesUsage({ host: host(true) }, false), false);
    assert.equal(noticeInPage({ host: host(false) }, true), true);
    assert.equal(noticeInPage({ host: null }, true), true);
    assert.equal(noticeInPage({ host: host(true) }, true), false);
    assert.equal(noticeInPage({ host: null }, false), false, 'the bar shows it');
  });

  it('the page cannot take the focus while a dialog of the Shell covers it', () => {
    assert.equal(pageBehindDialog({ grantAsks: [], usagePanelOpen: false }), false);
    assert.equal(pageBehindDialog({ grantAsks: [], usagePanelOpen: true }), true);
    assert.equal(pageBehindDialog({ grantAsks: [{ type: 'grant/ask', ask: 'a', artifactId: 'art_1', cap: 'sample', images: false, title: '', choices: [] }], usagePanelOpen: false }), true);
  });
});

describe('the notice of a page that started unasked', () => {
  it('opens on firstUnasked for this artifact only, once', () => {
    assert.equal(noticeOnEvent(null, used(), 'art_1'), null, 'no firstUnasked');
    assert.equal(noticeOnEvent(null, used({ firstUnasked: 'all', artifactId: 'art_2' }), 'art_1'), null, 'another artifact');
    const shown = noticeOnEvent(null, used({ firstUnasked: 'type' }), 'art_1');
    assert.deepEqual(shown, { artifactId: 'art_1', source: 'Claude Code', scope: 'type', state: 'shown' });
    assert.equal(noticeOnEvent(shown, used({ firstUnasked: 'all', source: 'Other' }), 'art_1'), shown, 'one up stays');
  });

  it('Dismiss and Manage close it; Not this page confirms in place, or offers its actions again', () => {
    const shown: UsageNotice = { artifactId: 'art_1', source: 'Claude Code', scope: 'all', state: 'shown' };
    assert.equal(noticeAfter(shown, { kind: 'dismiss' }), null);
    assert.equal(noticeAfter(shown, { kind: 'manage' }), null);
    const busy = noticeAfter(shown, { kind: 'deny' })!;
    assert.equal(busy.state, 'busy');
    assert.equal(noticeAfter(busy, { kind: 'deny' }), busy, 'a second press while busy does nothing');
    const denied = noticeAfter(busy, { kind: 'denied' })!;
    assert.equal(denied.state, 'denied');
    assert.equal(noticeAfter(denied, { kind: 'dismiss' }), null);
    const failed = noticeAfter(busy, { kind: 'failed', error: 'nope' })!;
    assert.equal(failed.state, 'failed');
    assert.equal(failed.error, 'nope');
    assert.equal(noticeAfter(failed, { kind: 'deny' })!.state, 'busy', 'can try again');
    assert.equal(noticeAfter(null, { kind: 'denied' }), null);
  });

  it('the store opens it from a sample/used of this artifact', () => {
    useShell.setState({ sampleUsed: {}, usageNotice: null });
    useShell.getState().setBoot({ id: 'art_1', title: 'Weekly', type: 'page', typeTitle: 'Page' } as ShellBoot);
    useShell.getState().setSampleUsed(used({ artifactId: 'art_2', firstUnasked: 'all' }));
    assert.equal(useShell.getState().usageNotice, null);
    useShell.getState().setSampleUsed(used({ firstUnasked: 'all', phase: 'start', running: 1 }));
    assert.equal(useShell.getState().usageNotice?.scope, 'all');
    assert.equal(useShell.getState().sampleUsed.art_1?.running, 1);
  });
});

describe('which permission applies, and what Stop allowing takes back', () => {
  const target = { artifactId: 'art_1', typeId: 'sheets' };

  it('reads the effective lookup', () => {
    assert.deepEqual(tierOf(null), { kind: 'none' });
    assert.deepEqual(tierOf({ state: 'none' }), { kind: 'none' });
    assert.deepEqual(tierOf({ state: 'denied', at: 'x' }), { kind: 'denied' });
    assert.deepEqual(tierOf({ state: 'granted', scope: 'type', grant: { provider: 'p', at: 'x' } }), { kind: 'granted', scope: 'type', provider: 'p' });
  });

  it('revokes the tier that applies, and says which', () => {
    assert.equal(stopAllowingOf({ kind: 'none' }, target), null);
    assert.equal(stopAllowingOf({ kind: 'denied' }, target), null);
    assert.deepEqual(stopAllowingOf({ kind: 'granted', scope: 'artifact', provider: 'p' }, target), { request: { scope: 'artifact', artifactId: 'art_1' }, label: 'usageStopPage', hint: 'usageStopHintPage' });
    assert.deepEqual(stopAllowingOf({ kind: 'granted', scope: 'type', provider: 'p' }, target), { request: { scope: 'type', typeId: 'sheets' }, label: 'usageStopType', hint: 'usageStopHintType' });
    assert.deepEqual(stopAllowingOf({ kind: 'granted', scope: 'all', provider: 'p' }, target), { request: { scope: 'all' }, label: 'usageStopAll', hint: 'usageStopHintAll' });
    assert.equal(say('usageStopType', { type: 'Sheets' }), 'Stop allowing all Sheets artifacts');
  });

  it('Not this page denies; Change source records this page only', () => {
    assert.deepEqual(notThisPageOf('art_1'), { scope: 'artifact', artifactId: 'art_1', deny: true });
    assert.deepEqual(changeSourceOf('art_1', 'local'), { scope: 'artifact', artifactId: 'art_1', provider: 'local' });
  });

  it('names sources, offers the ones that can answer, and knows a subscription', () => {
    assert.equal(sourceLabelOf('work-openai', models), 'Work OpenAI');
    assert.equal(sourceLabelOf('local', models), 'local', 'no label: its name');
    assert.equal(sourceLabelOf('harness:claude-code', models), 'Claude Code');
    assert.equal(sourceLabelOf('harness:pi', null), 'pi');
    assert.equal(sourceLabelOf('gone', models), 'gone');
    assert.deepEqual(sourceOptions(models).map((o) => [o.value, !!o.disabled]), [['work-openai', false], ['local', false], ['harness:claude-code', false], ['harness:codex', true]]);
    assert.equal(sourceOptions(models)[0]!.label, 'Work OpenAI · api.openai.com');
    assert.equal(sourceOptions(models)[2]!.label, 'Claude Code', 'without words, an app by its name');
    assert.deepEqual(sourceOptions(models, say).slice(2).map((o) => o.label), ['Claude Code · through the app', 'Codex · through the app · Codex is not connected']);
    assert.deepEqual(sourceOptions({ providers: [], harnesses: undefined as never }), [], 'a list without harnesses');
    assert.equal(isSubscription('harness:claude-code'), true);
    assert.equal(isSubscription('work-openai'), false);
    assert.match(say('usageSubscription', { app: 'Claude Code' }), /shown in Claude Code, not here/);
  });
});

describe('the usage table', () => {
  const rows: UsageRow[] = usageRows(
    [
      summary({ artifactId: 'a', total: totals({ calls: 10, input: 100, output: 0 }), today: totals({ calls: 1, input: 5 }), recent: [record({ provider: 'harness:claude-code' })] }),
      summary({ artifactId: 'b', total: totals({ calls: 2, input: 5000, output: 1000 }), today: totals({ calls: 2, input: 5000 }) }),
      summary({ artifactId: 'c', total: totals({ calls: 10, input: 50, output: 0 }) }),
    ],
    new Map([['a', 'Alpha'], ['b', 'Beta, "the second"']]),
    models,
  );

  it('titles from the library; a deleted artifact has none; the newest source named', () => {
    assert.deepEqual(rows.map((r) => [r.artifactId, r.title, r.source]), [['a', 'Alpha', 'Claude Code'], ['b', 'Beta, "the second"', ''], ['c', '', '']]);
  });

  it('sorts by tokens or calls of a period, most first, ties by the other measure', () => {
    assert.deepEqual(sortUsageRows(rows, { by: 'tokens', period: 'total' }).map((r) => r.artifactId), ['b', 'a', 'c']);
    assert.deepEqual(sortUsageRows(rows, { by: 'calls', period: 'total' }).map((r) => r.artifactId), ['a', 'c', 'b']);
    assert.deepEqual(sortUsageRows(rows, { by: 'calls', period: 'today' }).map((r) => r.artifactId), ['b', 'a', 'c']);
    assert.deepEqual(rows.map((r) => r.artifactId), ['a', 'b', 'c'], 'the input is left as it was');
  });

  it('exports CSV with a header, quoting, and formulas defused', () => {
    const csv = usageCsv(rows);
    const lines = csv.trimEnd().split('\r\n');
    assert.equal(lines.length, 4);
    assert.equal(lines[0]!.split(',').slice(0, 5).join(','), 'artifact_id,title,source,today_calls,today_input');
    assert.equal(lines[0]!.split(',').length, 3 + 15);
    assert.ok(lines[2]!.startsWith('b,"Beta, ""the second""",,2,5000,'));
    assert.equal(csvField('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvField('-1'), "'-1");
    assert.equal(csvField(12), '12');
  });

  it('exports JSON with the time of export, and names the file by day', () => {
    const parsed = JSON.parse(usageJson(rows, '2026-11-28T12:00:00.000Z')) as { exportedAt: string; artifacts: UsageRow[] };
    assert.equal(parsed.exportedAt, '2026-11-28T12:00:00.000Z');
    assert.equal(parsed.artifacts.length, 3);
    assert.equal(parsed.artifacts[1]!.total.input, 5000);
    assert.equal(usageFileName('csv', new Date(2026, 10, 8)), 'open-artifacts-usage-2026-11-08.csv');
  });
});

describe('Settings → Models', () => {
  it('reads Always allow and the per-type allowances', () => {
    assert.deepEqual(alwaysAllowOf(null), { on: false });
    assert.deepEqual(alwaysAllowOf({ all: { sample: { provider: 'p', at: 'x' } } }), { on: true, provider: 'p' });
    const grants = { types: { sheets: { sample: { provider: 'p', at: 'x' } }, gone: { sample: { provider: 'q', at: 'x' } }, empty: {} } };
    assert.deepEqual(typeAllowancesOf(grants, new Map([['sheets', 'Sheets']])), [
      { typeId: 'gone', title: 'gone', provider: 'q' },
      { typeId: 'sheets', title: 'Sheets', provider: 'p' },
    ]);
  });

  it('turning Always allow on records a source; off takes it back', () => {
    assert.equal(alwaysSourceOf(models), 'work-openai');
    assert.equal(alwaysSourceOf({ ...models, default: null }), 'work-openai');
    assert.equal(alwaysSourceOf({ default: null, providers: [], harnesses: models.harnesses }), 'harness:claude-code');
    assert.equal(alwaysSourceOf({ default: null, providers: [], harnesses: [] }), null);
    assert.deepEqual(alwaysAllowRequest(true, 'p'), { scope: 'all', provider: 'p' });
    assert.equal(alwaysAllowRequest(true, null), null);
    assert.deepEqual(alwaysAllowRequest(false, 'p'), { scope: 'all' });
  });

  it('checks the limits', () => {
    assert.deepEqual(limitsRequestOf({ perArtifactPerHour: '0', maxOutputTokens: '8000' }), { request: { limits: { perArtifactPerHour: 0, maxOutputTokens: 8000 } } });
    assert.deepEqual(limitsRequestOf({ perArtifactPerHour: '-1', maxOutputTokens: '8000' }), { problem: 'perArtifactPerHour' });
    assert.deepEqual(limitsRequestOf({ perArtifactPerHour: '1.5', maxOutputTokens: '8000' }), { problem: 'perArtifactPerHour' });
    assert.deepEqual(limitsRequestOf({ perArtifactPerHour: '60', maxOutputTokens: '0' }), { problem: 'maxOutputTokens' });
    assert.deepEqual(limitsRequestOf({ perArtifactPerHour: '', maxOutputTokens: '1' }), { problem: 'perArtifactPerHour' });
  });

  it("the AI models panel's /#models lands on Settings → Models, on this computer's library page and on a site's", () => {
    assert.equal(settingsOfHash('#models'), 'models');
    // A site's page reads the hash the same way: nothing of its own to change for `#models`.
    assert.equal(siteSettingsHash('#models'), null);
    assert.equal(settingsOfHash('#types'), null);
  });
});

describe('words', () => {
  it('every word of model use is in Chinese too', () => {
    const keys = [
      'usageToday', 'usageTokens', 'usageTokensApprox', 'usageBadgeTitle', 'usageBadgeRunning', 'usageEstimatedNote', 'usageUnreportedNote',
      'usageNoticeText', 'usageNoticeWhyType', 'usageNoticeWhyAll', 'usageManage', 'usageNotThisPage', 'usageNoticeDenied', 'aiModelsMenu',
      'aiModelsTitle', 'usageTierArtifact', 'usageTierType', 'usageTierAll', 'usageSubscription', 'usageNever', 'usageHour', 'usageStopPage',
      'usageStopType', 'usageStopAll', 'usageChangeSource', 'settings', 'modelsHeading', 'modelsAlwaysAllow', 'modelsAlwaysOn', 'modelsAlwaysOff',
      'modelsExportCsv', 'modelsExportJson', 'modelsTypeAllowances', 'modelsPerHour', 'modelsMaxOutput', 'modelsUsage',
      'sourceViaApp', 'sourceViaAppMcp', 'sourceViaCli', 'usageBadgeViaApp', 'usageBadgeViaAppMcp', 'usageBadgeViaCli', 'modelsEdit', 'sourceFormEditTitle', 'sourceKeyKeepHint',
    ] as const satisfies readonly MessageKey[];
    for (const key of keys) assert.notEqual(translate('zh-CN', key), translate('en', key), key);
  });
});
