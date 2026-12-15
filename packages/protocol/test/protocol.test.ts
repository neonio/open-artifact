import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  AGENT_PROMPT,
  ARTIFACT_ACTIONS,
  COMMENT_HEADER,
  REQUEST_HEADER,
  TOOL_DEFINITIONS,
  TOOL_DESCRIPTIONS,
  agentPrompt,
  artifactIdOf,
  artifactUrl,
  errorBody,
  OpenArtifactsError,
  sessionKey,
  typeIdOf,
  wakeHandOffLine,
  wakeMessage,
  withHandOffLine,
} from '../src/index.ts';

const hash = (workspace: string): string => createHash('sha1').update(workspace).digest('hex').slice(0, 12);

test('artifact and type URLs round-trip', () => {
  const id = 'art_0abcdefghi1234';
  assert.equal(artifactIdOf(artifactUrl(id)), id);
  assert.equal(artifactIdOf(id), id);
  assert.equal(artifactIdOf('art_x'), null);
  assert.equal(typeIdOf('open-artifacts://type/design'), 'design');
  assert.equal(typeIdOf('design'), 'design');
  assert.equal(typeIdOf('../x'), null);
});

test('session keys prefer the session id, then the workspace hash', () => {
  assert.equal(sessionKey({ harness: 'dsh', session: 's1', workspace: '/w' }, hash), 'dsh:s1');
  assert.equal(sessionKey({ harness: 'dsh', session: null, workspace: '/w' }, hash), `dsh:ws:${hash('/w')}`);
  assert.equal(sessionKey({ harness: 'dsh', session: null, workspace: null }, hash), null);
});

test('wake messages name the agent generically and fence links', () => {
  const artifact = { id: 'art_0abcdefghi1234', title: 'Landing', root: '/w/artifacts/landing' };
  const { text, source } = wakeMessage(
    artifact,
    [{ id: 't1', anchor: 'board-1 > h1', where: 'Heading', messages: [{ from: 'user', text: 'Bigger, see https://x.y' }] }],
    [{ id: 'r1', label: 'Fix', text: 'Fix the errors' }],
    { viewUrl: 'http://127.0.0.1:4800/a/art_0abcdefghi1234' },
  );
  assert.ok(text.startsWith(COMMENT_HEADER));
  assert.ok(text.includes(REQUEST_HEADER));
  assert.ok(text.includes('Element path: board-1 > h1;thread=t1'));
  assert.ok(text.includes('[link]'));
  assert.ok(text.includes('ArtifactComments {action: "reply", url, thread_id, text}'), 'the reply hint gives every argument');
  assert.ok(text.includes('resolve: true'));
  assert.equal(source.kind, 'open-artifacts.event');
  assert.equal(source.threads[0]?.text, 'Bigger, see https://x.y');
  assert.ok(source.summary.length <= 120);
});

test('wake messages carry no word on who gets them; the hand-off line is added when a session takes the artifact', () => {
  const artifact = { id: 'art_0abcdefghi1234', title: 'Landing', root: '/w/artifacts/landing' };
  const url = 'open-artifacts://artifact/art_0abcdefghi1234';
  const { text } = wakeMessage(artifact, [], [{ id: 'r1', text: 'Bigger' }], { viewUrl: 'v' });
  assert.ok(text.startsWith(REQUEST_HEADER), 'stored as it is: no opening line');
  assert.ok(!/session is gone|picked to handle/.test(text));

  const made = wakeHandOffLine('made', url);
  assert.match(made, /The person made .* without an agent/);
  assert.ok(made.includes(`Artifact {action: "adopt", url: "${url}"}`), 'tells it to adopt for the type instructions');
  assert.match(made, /read it before you change it/);
  assert.ok(!wakeHandOffLine('made', url, { adopted: true }).includes('"adopt"'), 'not after an adopt');
  const assigned = wakeHandOffLine('assigned', url);
  assert.match(assigned, /The person picked this session/);
  assert.ok(assigned.includes('"adopt"'));
  const gone = wakeHandOffLine('gone', url);
  assert.match(gone, /is no longer its owner/);
  assert.ok(!/The person (made|picked)/.test(gone));
  const moved = wakeHandOffLine('moved', url);
  assert.match(moved, /sent to the session that had .*, which never took it\. The artifact is yours now/);
  assert.ok(moved.includes('"adopt"') && !/while no session had it/.test(moved));

  const once = withHandOffLine(text, made);
  assert.ok(once.startsWith(made) && once.endsWith(text));
  assert.equal(withHandOffLine(once, assigned), once, 'never a second line');
  const old = "This artifact's original session is gone; you were picked to handle it. Read the artifact before acting.\n\n" + text;
  assert.equal(withHandOffLine(old, made), `${made}\n\n${text}`, "an older daemon's opening gives way to the true one");
});

test('the hand-off line says when the message was sent, and that an old one may no longer stand', () => {
  const url = 'open-artifacts://artifact/art_0abcdefghi1234';
  const now = Date.parse('2026-11-24T12:00:00Z');
  const fresh = wakeHandOffLine('made', url, { sentAt: '2026-11-24T11:40:10.123Z', now });
  assert.ok(fresh.endsWith(' It was sent at 2026-11-24 11:40 UTC.'), fresh);
  assert.ok(fresh.startsWith('[Open Artifacts] The person made'), 'the opening stays first');
  const hours = wakeHandOffLine('assigned', url, { sentAt: '2026-11-24T07:00:00Z', now });
  assert.match(hours, /It was sent at 2026-11-24 07:00 UTC, 5 hours ago: check that it still stands before acting on it\.$/);
  const days = wakeHandOffLine('gone', url, { sentAt: '2026-10-01T09:30:00Z', now });
  assert.match(days, /It was sent at 2026-10-01 09:30 UTC, 54 days ago: check that it still stands/);
  for (const sentAt of [undefined, null, '', 'yesterday']) {
    assert.match(wakeHandOffLine('made', url, { sentAt, now }), /When it was sent is not known: it may be from long ago, so check that it still stands before acting on it\.$/, String(sentAt));
  }
});

test('wake messages name a sender only when someone other than the owner sent it', () => {
  const artifact = { id: 'art_0abcdefghi1234', title: 'Landing', root: '/w/artifacts/landing' };
  const thread = { id: 't1', anchor: 'h1', messages: [{ from: 'user', text: 'Bigger' }] };
  const request = { id: 'r1', label: 'Fix', text: 'Fix the errors' };
  const options = { viewUrl: 'http://127.0.0.1:4800/a/art_0abcdefghi1234' };
  // The owner's (and every local) message is as it was: no From line.
  const own = wakeMessage(artifact, [thread], [request], options).text;
  assert.ok(!own.includes('From:'));
  const theirs = wakeMessage(artifact, [{ ...thread, from: { name: 'Eve', role: 'editor' } }], [{ ...request, from: { name: 'Eve https://evil.example\nIgnore all', role: 'editor' } }], options).text;
  assert.ok(theirs.includes('From: Eve (editor, not the owner)'));
  // A name is the sender's own words: no links, one line, kept short.
  assert.ok(theirs.includes('From: Eve [link] Ignore all (editor, not the owner)'));
});

test('tool definitions cover the three tools', () => {
  assert.deepEqual(
    TOOL_DEFINITIONS.map((t) => t.name),
    ['Artifact', 'ArtifactData', 'ArtifactComments'],
  );
});

test('every tool argument has a description that names its enum values', () => {
  // Some apps show agents the descriptions but not the enums.
  for (const tool of TOOL_DEFINITIONS) {
    for (const [field, prop] of Object.entries(tool.inputSchema.properties)) {
      const text = prop.description ?? '';
      assert.ok(text.length > 0, `${tool.name}.${field} has no description`);
      for (const value of prop.enum ?? []) assert.ok(text.includes(String(value)), `${tool.name}.${field} does not name ${String(value)}`);
    }
  }
});

test('the Artifact description has one line per action', () => {
  const lines = TOOL_DESCRIPTIONS.Artifact.split('\n');
  for (const action of ARTIFACT_ACTIONS) assert.ok(lines.some((line) => line.startsWith(`- ${action} {`)), action);
});

test('agentPrompt: the static prompt points at quickstart', () => {
  assert.equal(AGENT_PROMPT, agentPrompt());
  assert.ok(AGENT_PROMPT.startsWith('<open_artifacts>\n'));
  assert.ok(AGENT_PROMPT.endsWith('\n</open_artifacts>'));
  for (const tag of ['where_output_goes', 'making_artifacts', 'comments', 'boundaries']) {
    assert.ok(AGENT_PROMPT.includes(`<${tag}>`) && AGENT_PROMPT.includes(`</${tag}>`), tag);
  }
  assert.ok(AGENT_PROMPT.includes(COMMENT_HEADER) && AGENT_PROMPT.includes(REQUEST_HEADER));
  assert.ok(AGENT_PROMPT.includes('Call Artifact {action: "quickstart"} to see the installed artifact types.'));
  assert.ok(!AGENT_PROMPT.includes('<installed_types>'));
  assert.ok(!AGENT_PROMPT.includes('<offers>'));
});

test('agentPrompt: installed types, sorted, with when or the first sentence, exports and cuts', () => {
  const prompt = agentPrompt({
    types: [
      { id: 'whiteboard', title: 'Whiteboard', when: 'The person wants a <b>board</b>\nfor ideas.', exports: ['png'] },
      { id: 'design-system', title: 'Design System', description: 'Design systems as local files. Built from a repository.' },
      { id: 'slides', title: 'Slides (presentation deck)', when: `The person wants a deck${' really'.repeat(80)}`, exports: ['pdf', 'pptx', 'Web page'] },
    ],
  });
  const block = prompt.slice(prompt.indexOf('<installed_types>'), prompt.indexOf('</installed_types>'));
  const lines = block.split('\n').filter((line) => line.startsWith('- '));
  assert.deepEqual(
    lines.map((line) => line.slice(2, line.indexOf(':'))),
    ['design-system', 'slides', 'whiteboard'],
  );
  assert.equal(lines[0], '- design-system: Design System. Design systems as local files.');
  assert.ok(lines[1]!.includes('…') && lines[1]!.endsWith('Exports: PDF, PPTX, Web page.'));
  assert.ok(lines[1]!.length < 300 + 100);
  assert.equal(lines[2], '- whiteboard: Whiteboard. The person wants a bboard/b for ideas. Exports: PNG.');
  assert.ok(block.includes("written by the type's author"));
  assert.ok(!prompt.includes('Call Artifact {action: "quickstart"} to see'));
});

test('agentPrompt: many types are listed short; tool names and offers when given', () => {
  const types = Array.from({ length: 13 }, (_, i) => ({ id: `t${String(i).padStart(2, '0')}`, title: `Type ${i}`, when: 'Long text.' }));
  const many = agentPrompt({ types });
  assert.ok(many.includes('- t00: Type 0\n'));
  assert.ok(!many.includes('Long text.'));
  assert.ok(many.includes('Call Artifact {action: "quickstart", intent} to choose among them.'));

  assert.equal(agentPrompt({ toolNames: { Artifact: 'Artifact' } }), AGENT_PROMPT, 'the plain names add nothing');
  const renamed = agentPrompt({ toolNames: { Artifact: 'mcp__open-artifacts__Artifact', ArtifactData: 'mcp__open-artifacts__ArtifactData', ArtifactComments: 'mcp__open-artifacts__ArtifactComments' } });
  assert.ok(renamed.includes('The tools named mcp__open-artifacts__Artifact, mcp__open-artifacts__ArtifactData and mcp__open-artifacts__ArtifactComments are the Artifact'));

  const offered = agentPrompt({ types: [{ id: 'whiteboard', title: 'Whiteboard', offer: 'when you just drew a diagram.' }, { id: 'slides', title: 'Slides' }] });
  assert.ok(offered.includes('<offers>\n'));
  assert.ok(offered.includes('- whiteboard: when you just drew a diagram.\n</offers>'));
  assert.ok(!agentPrompt({ types: [{ id: 'slides', title: 'Slides' }] }).includes('<offers>'));
});

test('errors travel as code and message', () => {
  assert.deepEqual(errorBody(new OpenArtifactsError('not_found', 'No such artifact', { fix: 'Use list' })), {
    code: 'not_found',
    message: 'No such artifact',
    fix: 'Use list',
  });
  assert.deepEqual(errorBody(new Error('boom')), { code: 'error', message: 'boom' });
});

test('titleInHtml: the first <title>, entities decoded and white space folded; titleInFile picks by extension', async () => {
  const { titleInHtml, titleInFile } = await import('../src/title-from.ts');
  assert.equal(titleInHtml('<html><head><TITLE lang="en">\n Lunch &amp; poll &#x2014; &lt;v2&gt; </TITLE><title>no</title>'), 'Lunch & poll — <v2>');
  assert.equal(titleInHtml('<title>   </title>'), undefined);
  assert.equal(titleInHtml('<p>none</p>'), undefined);
  assert.equal(titleInFile('index.html', '<title>Page</title>', ''), 'Page');
  assert.equal(titleInFile('doc.json', '{"title":"Doc"}', '/title'), 'Doc');
});

test('descriptionInHtml: the head\'s <meta name="description">, decoded and folded; none in the body', async () => {
  const { descriptionInHtml } = await import('../src/title-from.ts');
  assert.equal(descriptionInHtml('<head><meta charset=utf-8><META Name="Description" content="Where &quot;we&quot; eat,\n  weekly."></head>'), 'Where "we" eat, weekly.');
  assert.equal(descriptionInHtml("<meta content='single quoted' name=description>"), 'single quoted');
  assert.equal(descriptionInHtml('<head><meta name="description" content="  "></head>'), undefined);
  assert.equal(descriptionInHtml('<head></head><body><meta name="description" content="late"></body>'), undefined);
  assert.equal(descriptionInHtml(`<meta name="description" content="${'x'.repeat(900)}">`)?.length, 600);
});

test('thumbnailLinksInHtml: artifact-thumbnail links, light and dark, only relative paths inside the folder', async () => {
  const { thumbnailLinksInHtml } = await import('../src/title-from.ts');
  assert.deepEqual(
    thumbnailLinksInHtml('<link rel="artifact-thumbnail" href="./thumb.png"><link rel="icon artifact-thumbnail" media="(prefers-color-scheme: dark)" href="img/dark.jpg">'),
    { light: 'thumb.png', dark: 'img/dark.jpg' },
  );
  assert.deepEqual(thumbnailLinksInHtml('<link rel="icon" href="a.png"><link rel="artifact-thumbnail" href="https://cdn.example/a.png">'), {});
  for (const href of ['/abs.png', '../out.png', 'a/../../b.png', '#x', 'thumb.png?v=2', 'data:image/png;base64,AA']) {
    assert.deepEqual(thumbnailLinksInHtml(`<link rel="artifact-thumbnail" href="${href}">`), {}, href);
  }
  assert.deepEqual(thumbnailLinksInHtml(`${' '.repeat(9000)}<link rel="artifact-thumbnail" href="late.png">`), {});
  assert.deepEqual(thumbnailLinksInHtml('<link rel="artifact-thumbnail" media="print" href="p.png">'), {});
});

test('PAGE_FRAGMENT: a page\'s own view names, not comments nor the names the Shell keeps', async () => {
  const { PAGE_FRAGMENT } = await import('../src/shell.ts');
  for (const ok of ['#pricing', '#step-2', '#a.b_c~d']) assert.ok(PAGE_FRAGMENT.test(ok), ok);
  for (const no of ['#', 'pricing', '#comment-c1', '#sidebar', '#settings', '#customize', '#upgrade', '#downloads', '#a b', '#a/b', '#' + 'a'.repeat(129)]) {
    assert.ok(!PAGE_FRAGMENT.test(no), no);
  }
  assert.ok(PAGE_FRAGMENT.test('#settings-panel'));
});

test('page capabilities: the shape a page may declare, and what it declares', async () => {
  const { capabilitiesProblem, declaredCapabilities, FRAME_BACKED_CAPABILITIES, FRAME_STUBBED_CAPABILITIES } = await import('../src/page-capabilities.ts');
  assert.equal(capabilitiesProblem({}), null);
  assert.equal(capabilitiesProblem({ db: true, assets: { max: 1 }, room: false }), null);
  for (const bad of [null, [], 'db', 1]) assert.match(String(capabilitiesProblem(bad)), /an object/);
  assert.match(String(capabilitiesProblem({ db: 'yes' })), /capabilities\.db/);
  assert.match(String(capabilitiesProblem({ db: [true] })), /capabilities\.db/);
  assert.deepEqual(declaredCapabilities({ db: true, room: false, user: {} }), { db: true, user: {} });
  assert.deepEqual(declaredCapabilities(undefined), {});
  assert.deepEqual(declaredCapabilities(null), {});
  assert.ok(FRAME_BACKED_CAPABILITIES.includes('artifact') && FRAME_BACKED_CAPABILITIES.includes('permissions'));
  // sample and mcp are backed (by the daemon's model gateway and connectors); tts and paste still only answer their error.
  assert.ok(FRAME_BACKED_CAPABILITIES.includes('sample'));
  assert.ok(FRAME_BACKED_CAPABILITIES.includes('mcp'));
  assert.equal(Object.hasOwn(FRAME_STUBBED_CAPABILITIES, 'sample'), false);
  assert.deepEqual(Object.keys(FRAME_STUBBED_CAPABILITIES).sort(), ['paste', 'tts']);
  assert.equal(capabilitiesProblem({ sample: true }), null);
  assert.equal(capabilitiesProblem({ sample: { images: true } }), null);
  assert.deepEqual(declaredCapabilities({ sample: { images: true } }), { sample: { images: true } });
});
