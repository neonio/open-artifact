// Open Artifacts' panel in Orca's right sidebar: the artifacts of the workspace in front, which of them have
// messages waiting for an agent, and buttons to open a page in Orca or in the system browser.
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Code,
  EmptyState,
  IconButton,
  on,
  plugin,
  read,
  Row,
  set,
  shell,
  Spinner,
  Stack,
  Text,
  type PanelContext,
} from 'orca';

type Status = {
  daemon: { url: string; version: string | null } | null;
  error: string | null;
  cli: boolean;
  connected: string[];
  sessions: number;
  waiting: number;
};

type Artifact = {
  id: string;
  url: string;
  title: string;
  type: string;
  viewUrl: string;
  updatedAt: string;
  owner: { harness: string; status: string | null; agent: string | null } | null;
  waiting: number;
  terminalId: string | null;
  canNudge: boolean;
};

type Remote = { kind: 'ssh' | 'runtime' | 'wsl' };

type Listing = {
  daemon: boolean;
  /** `path` is null for a workspace on a paired Orca server: Orca does not list it on this computer. */
  workspace: { id: string; name: string | null; path: string | null } | null;
  /** The workspace runs on another computer: its agents use the Open Artifacts there, and nothing is listed. */
  remote?: Remote | null;
  artifacts: Artifact[];
  error?: string;
};

/** Where a remote workspace runs, as the panel says it. */
const ELSEWHERE: Record<Remote['kind'], string> = {
  runtime: 'is on a paired Orca server',
  ssh: 'is on an SSH host',
  wsl: 'runs in WSL',
};

/** The README section on remote workspaces. */
const REMOTE_GUIDE = 'https://github.com/openartifactsai/open-artifacts/blob/main/plugins/orca/README.md#remote-orca-servers-ssh-and-wsl';

const status = atom<Status | null>(null);
const listing = atom<Listing | null>(null);
const busy = atom<string | null>(null);
const note = atom<{ tone: 'danger' | 'neutral'; text: string } | null>(null);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

let loading: Promise<void> | null = null;
let again = false;

/** Reads the status and the workspace's artifacts; asked while it reads, it reads once more after. */
async function load(): Promise<void> {
  if (loading) {
    again = true;
    return loading;
  }
  loading = (async () => {
    do {
      again = false;
      try {
        set(status, (await plugin.request('oa.status', {}, { timeoutMs: 15_000 })) as Status);
        set(listing, (await plugin.request('oa.list', {}, { timeoutMs: 15_000 })) as Listing);
      } catch (error) {
        set(note, { tone: 'danger', text: message(error) });
      }
    } while (again);
  })();
  try {
    await loading;
  } finally {
    loading = null;
  }
}

async function run(key: string, work: () => Promise<void>): Promise<void> {
  set(busy, key);
  set(note, null);
  try {
    await work();
  } catch (error) {
    set(note, { tone: 'danger', text: message(error) });
  } finally {
    set(busy, null);
  }
}

const start = () =>
  run('start', async () => {
    const next = (await plugin.request('oa.start', {}, { timeoutMs: 60_000 })) as Status;
    set(status, next);
    if (!next.daemon) set(note, { tone: 'danger', text: next.error ?? 'The Open Artifacts runtime did not start.' });
    await load();
  });

const openInOrca = (artifact: Artifact) =>
  run(`open:${artifact.id}`, async () => {
    const result = (await plugin.request('oa.open', { id: artifact.id, where: 'orca' }, { timeoutMs: 30_000 })) as {
      opened: boolean;
      reason?: string;
    };
    if (!result.opened) set(note, { tone: 'danger', text: result.reason === 'no-cli' ? 'Orca’s command line was not found: use the system browser, or set its path in the plugin settings.' : `Could not open the page (${result.reason ?? 'unknown'}).` });
  });

// The press is the user gesture that `shell.openExternal` needs: call it at once, with the address the list gave.
const openInBrowser = (artifact: Artifact) => {
  void shell.openExternal(artifact.viewUrl).catch((error: unknown) => set(note, { tone: 'danger', text: message(error) }));
};

const openGuide = () => {
  void shell.openExternal(REMOTE_GUIDE).catch((error: unknown) => set(note, { tone: 'danger', text: message(error) }));
};

const nudge = (artifact: Artifact) =>
  run(`nudge:${artifact.id}`, async () => {
    const result = (await plugin.request('oa.nudge', { terminalId: artifact.terminalId }, { timeoutMs: 15_000 })) as { ok: boolean; reason?: string };
    set(note, result.ok ? { tone: 'neutral', text: 'Asked the agent to read its messages.' } : { tone: 'danger', text: `The agent was not asked (${result.reason ?? 'not idle'}).` });
    await load();
  });

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('oa.changed', () => void load()),
    plugin.on('oa.waiting', () => void load()),
    plugin.on('oa.status', (next: Status) => set(status, next)),
    // Another workspace came to the front (or its terminals changed): its artifacts, or that it is elsewhere.
    on('workspace.changed', () => void load()),
  );
  void load();
}

function Header() {
  const current = read(status);
  const waiting = current?.waiting ?? 0;
  return (
    <Row justify="between" align="center">
      <Row gap="xs" align="center">
        {current?.daemon ? <Badge tone="success">Running</Badge> : current ? <Badge tone="neutral">Not running</Badge> : null}
        {waiting > 0 ? <Badge tone="warning">{waiting === 1 ? '1 waiting' : `${waiting} waiting`}</Badge> : null}
      </Row>
      <IconButton icon="refresh" label="Refresh" variant="ghost" size="sm" onPress={() => void load()} />
    </Row>
  );
}

function NoDaemon() {
  const current = read(status);
  const starting = read(busy) === 'start';
  return (
    <EmptyState icon="layers" title="Open Artifacts is not running" description={current?.error ? `It could not start: ${current.error}` : 'Start it to see this workspace’s artifacts.'}>
      <Button variant="solid" tone="accent" disabled={starting} onPress={() => void start()}>
        {starting ? 'Starting…' : 'Start Open Artifacts'}
      </Button>
    </EmptyState>
  );
}

function Install() {
  return (
    <Callout tone="neutral" title="Not installed?">
      <Stack gap="xs">
        <Text size="sm">The panel needs the Open Artifacts command line. Install it, then start it here:</Text>
        <Code block>npm i -g @openartifactsai/cli</Code>
      </Stack>
    </Callout>
  );
}

function Elsewhere({ remote, name }: { remote: Remote; name: string | null }) {
  return (
    <Callout tone="neutral" icon="info" title="This workspace runs on another computer">
      <Stack gap="sm">
        <Text size="sm">
          {`${name ?? 'This workspace'} ${ELSEWHERE[remote.kind] ?? ELSEWHERE.runtime}. Its agents use the Open Artifacts installed there, not this computer’s, so this panel cannot list its artifacts or wake its agents.`}
        </Text>
        {remote.kind === 'runtime' ? <Text size="sm">Once Open Artifacts is installed on the server, the pages its agents open still come up here, in Orca’s browser.</Text> : null}
        <Row>
          <Button size="sm" variant="outline" icon="open-external" onPress={openGuide}>
            How to set it up
          </Button>
        </Row>
      </Stack>
    </Callout>
  );
}

function Item({ artifact }: { artifact: Artifact }) {
  const working = read(busy);
  const cli = read(status)?.cli ?? false;
  const owner = artifact.owner ? `${artifact.owner.agent ?? artifact.owner.harness}${artifact.owner.status ? ` · ${artifact.owner.status}` : ''}` : 'No agent';
  return (
    <Card title={artifact.title || artifact.id} description={`${artifact.type} · ${owner}`}>
      <Row gap="xs" wrap align="center">
        {artifact.waiting ? <Badge tone="warning">Messages waiting</Badge> : null}
        {cli ? (
          <Button size="sm" variant="outline" icon="globe" disabled={working === `open:${artifact.id}`} onPress={() => void openInOrca(artifact)}>
            Open in Orca
          </Button>
        ) : null}
        <IconButton size="sm" variant="ghost" icon="open-external" label="Open in the system browser" onPress={() => openInBrowser(artifact)} />
        {artifact.canNudge && artifact.terminalId ? (
          <Button size="sm" variant="ghost" tone="warning" icon="play" disabled={working === `nudge:${artifact.id}`} onPress={() => void nudge(artifact)}>
            Ask the agent
          </Button>
        ) : null}
      </Row>
    </Card>
  );
}

export default function Panel() {
  const current = read(status);
  const list = read(listing);
  const shown = read(note);
  if (!current && !list) return <Spinner label="Loading Open Artifacts" />;
  return (
    <Stack gap="md">
      <Header />
      {shown ? <Text tone={shown.tone === 'danger' ? 'danger' : undefined} muted={shown.tone !== 'danger'} size="sm">{shown.text}</Text> : null}
      {list?.remote ? (
        <Elsewhere remote={list.remote} name={list.workspace?.name ?? null} />
      ) : !current?.daemon ? (
        <Stack gap="md">
          <NoDaemon />
          <Install />
        </Stack>
      ) : !list?.artifacts.length ? (
        <EmptyState
          icon="layers"
          title="No artifacts here yet"
          description={list?.workspace ? `Ask an agent in ${list.workspace.name} to make a deck, a design, a doc or a dashboard.` : 'Ask an agent to make a deck, a design, a doc or a dashboard.'}
        />
      ) : (
        <Stack gap="sm">
          {list.workspace ? (
            <Text muted size="xs" truncate>
              {list.workspace.name}
            </Text>
          ) : null}
          {list.artifacts.map((artifact) => (
            <Item key={artifact.id} artifact={artifact} />
          ))}
        </Stack>
      )}
      {list?.error ? <Text tone="danger" size="sm">{list.error}</Text> : null}
    </Stack>
  );
}
