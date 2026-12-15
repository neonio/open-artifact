import type { AgentAppView, AgentGuideView, AgentResultView, AgentsAnswer, AgentsBusy, AgentsConfirm, AgentsQueue, AgentsReportView, AgentsRequest, AgentsView, SkillTargetView, SkillView } from '../../src/agent-apps.ts';
import type { WordsProps } from './types.ts';
import type { Translate } from './words.ts';
// Agent plugins (the home tab's page of that name, opened from the sidebar's row, the app menu or the notice of a new
// version): the agent apps on this computer and the Open Artifacts plugin in each (one main button per app, the rest in
// its ⋯ menu; Update all, a plain button with the version it goes to said beside it, is off once every plugin is up to
// date), the apps not found, the
// skill for any other agent as a list of places (every global skills folder, installed or not, any other folder with a
// whole copy, the projects with a copy, Update All), and the MCP server entry.
// Every app and place says where it is with a badge (not installed, up to date, an update available…), and what is under
// way on it (Installing…); how an action went is said under the row it was done on. The main process runs everything
// (`agent-apps.ts`) and decides what is asked first; this page names apps, actions, folders and copies only as the view
// gave them, shows the questions and the Steps dialog, and words every code of the engine's (its English when this app
// has no words for one yet).
import { Dialog, SettingsButton, SettingsGroup, SettingsNote, SettingsRow, SettingsSegmented, SettingsSelect, SettingsSwitch, fill } from '@openartifactsai/library-page';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Menu } from '../../../../packages/library-page/src/components/Menu.tsx';
import {
  AGENT_CODES,
  DEFAULT_PROJECT_DIR,
  DEFAULT_PROJECT_LINKS,
  MAX_PROJECT_LINKS,
  MCP_FORMATS,
  PROJECT_DIRS,
  errorArgs,
  mcpText,
  projectDirOf,
  rowActions,
  DANGER_ACTIONS,
  type McpFormat,
} from '../../src/agent-contract.ts';

const ENGLISH: Readonly<Record<string, string>> = AGENT_CODES;

/** The view, kept current. */
export function useAgents() {
  const [view, setView] = useState<AgentsView | null>(null);
  useEffect(() => {
    let live = true;
    const stop = window.desktop.agents.onChange((next) => live && setView(next));
    void window.desktop.agents.get(false).then((next) => live && setView((was) => was ?? next));
    return () => {
      live = false;
      stop();
    };
  }, []);
  return view;
}

/** What can be updated here: the apps' plugins and the copies of the skill (the sidebar's dot). */
export const agentsUpdates = (view: AgentsView | null) => (view?.updatable ?? 0) + (view?.skillUpdates ?? 0);

/** A refusal of the main process's, with its code (`agents_busy`, …) when it has one. */
class AgentsFailure extends Error {
  code: string | null;
  constructor(message: string, code: string | null) {
    super(message);
    this.code = code;
  }
}

async function agentsDo(request: AgentsRequest): Promise<AgentsAnswer> {
  const out = await window.desktop.agents.do(request);
  if (!out || out.ok !== true) throw new AgentsFailure(out?.error || 'no answer', out?.code ?? null);
  return out.value;
}

/** A sentence of the engine's in this app's words, else in the engine's English. */
export function agentSay(t: Translate, note: { code: string; args?: Record<string, string> }) {
  // A plugin folder in the app's own folder that Open Artifacts did not put there has no "installed from" to name.
  const key = `agents.code.${note.code}${note.code === 'replaces-other-source' && note.args?.source === 'copy' ? '.copy' : ''}`;
  const own = t(key, note.args);
  if (own !== key) return own;
  const english = ENGLISH[note.code];
  return english ? fill(english, note.args ?? {}) : note.code;
}

/** An action's error in this app's words when its English can be read back, else the engine's English. */
export function errorSay(t: Translate, error: NonNullable<AgentResultView['error']>) {
  if (!error.code) return error.message;
  const english = ENGLISH[error.code];
  const args = english ? errorArgs(english, error.message) : null;
  return args ? agentSay(t, { code: error.code, args }) : error.message;
}

/** A request's failure, in words. */
const failureSay = (t: Translate, failure: unknown) => {
  const code = failure instanceof AgentsFailure ? failure.code : null;
  const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(failure);
  const key = `agents.error.${code}`;
  const own = code ? t(key) : key;
  return t('agents.failed', { message: own !== key ? own : message });
};

/** The apps whose prepared plugin is a ZIP the person uploads (Doubao Work), not a folder. */
const ZIP_APPS: ReadonlySet<string> = new Set(['doubao']);

/** An action's name; Prepare names a ZIP for {@link ZIP_APPS}. */
const actionWord = (t: Translate, action: string, app?: { id: string }) => {
  const key = `agents.action.${action === 'prepare' && app && ZIP_APPS.has(app.id) ? 'prepareZip' : action}`;
  const word = t(key);
  return word !== key ? word : action;
};

/** What is under way, as the badge and its button say it ("Installing…"). */
const busyWord = (t: Translate, action: string) => {
  const key = `agents.busy.${action === 'remove' ? 'uninstall' : action === 'global' || action === 'project' ? 'install' : action}`;
  const word = t(key);
  return word !== key ? word : t('agents.busy.other');
};

/** How a badge looks: up to date, something to do, not working, not installed, or under way. */
type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'busy';
const TONES: Record<string, Tone> = { absent: 'neutral', current: 'success', outdated: 'warning', legacy: 'warning', newer: 'info', broken: 'danger', dev: 'neutral' };

/** Where an app or a copy is, in one or two words with its colour; what is under way on it instead, when something is. */
function Badge({ t, state, busy }: WordsProps & { state: string; busy: string | null }) {
  const tone: Tone = busy ? 'busy' : (TONES[state] ?? 'neutral');
  return (
    <span className="agents-badge" data-testid="agents-badge" data-tone={tone} data-state={busy ? 'busy' : state}>
      {busy ? <Spinner /> : <span className="agents-badge-dot" aria-hidden="true" />}
      {busy ? busyWord(t, busy) : t(`agents.badge.${state}`)}
    </span>
  );
}

/** An app's plugin's version, as the badge does not say it (null: nothing to add). */
export function stateText(t: Translate, app: AgentAppView, carried: string): string | null {
  const { state, version, legacy } = app.plugin;
  const v = version ?? t('agents.version.unknown');
  switch (state) {
    case 'absent':
      return null;
    case 'current':
      return t('agents.version', { version: v });
    case 'outdated':
      return t('agents.state.outdated', { version: v, carried });
    case 'newer':
      return t('agents.state.newer', { version: v });
    case 'legacy':
      return t('agents.state.legacy', { version: legacy?.version ?? version ?? t('agents.version.unknown'), carried });
    case 'broken':
      return version ? t('agents.version', { version }) : null;
    case 'dev':
      return version ? t('agents.state.devVersion', { version }) : t('agents.state.dev');
  }
}

/** A copy of the skill's version, as the badge does not say it (none: not installed there). */
function copyText(t: Translate, skill: SkillView | null, carried: string): string | null {
  if (!skill) return null;
  const v = skill.version ?? t('agents.version.unknown');
  return skill.state === 'outdated'
    ? t('agents.state.outdated', { version: v, carried })
    : skill.state === 'legacy'
      ? t('agents.state.legacy', { version: v, carried })
      : skill.state === 'dev'
        ? skill.version
          ? t('agents.state.devVersion', { version: v })
          : t('agents.state.dev')
        : skill.state === 'newer'
          ? t('agents.state.newer', { version: v })
          : t('agents.version', { version: v });
}
/** Update is the main button of a copy older than the one here (never a link's). */
const canUpdate = (skill: SkillView | null) => !!skill && (skill.state === 'outdated' || skill.state === 'legacy');

/** The app is shown with the detected ones: found, or with something of its plugin's here. */
const detected = (app: AgentAppView) => app.app.found || app.plugin.state !== 'absent';
/** The actions a menu shows in the danger colour (never an app's main button). */
const DANGER = DANGER_ACTIONS;
/** The main buttons that bring an older copy up to date: orange, like the badge that asks for them, not Install's blue. */
const UPDATES = new Set(['update', 'migrate']);
/** An app's main button and the actions of its ⋯ menu (`rowActions`). */
const split = (app: AgentAppView) => rowActions(app);

function Spinner() {
  return <span className="oa-spinner" aria-hidden="true" />;
}

const MoreIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
    <circle cx="8" cy="8" r="1.3" fill="currentColor" />
    <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
  </svg>
);
const CloseIcon = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);
const CheckIcon = () => (
  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2.5 6.3l2.4 2.4 4.6-5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** A menu item. */
function MenuItem({ testId, label, danger, onSelect }: { testId: string; label: string; danger?: boolean; onSelect(): void }) {
  return (
    <button type="button" role="menuitem" className="oa-menu-item agents-menu-item" data-testid={testId} data-danger={danger ? 'true' : undefined} onClick={onSelect}>
      <span className="oa-menu-label">{label}</span>
    </button>
  );
}

/** Copy: says "Copied" for a moment once the text is on the clipboard. `onCopy` answers whether it is. */
function CopyButton({ t, testId, variant = 'quiet', label, onCopy }: WordsProps & { testId: string; variant?: 'default' | 'quiet'; label?: string; onCopy(): Promise<boolean> }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <SettingsButton variant={variant} className="agents-copy" data-testid={testId} data-copied={copied ? 'true' : undefined} onClick={() => void onCopy().then((done) => done && setCopied(true))}>
      {copied && <CheckIcon />}
      {copied ? t('agents.copied') : (label ?? t('agents.copy'))}
    </SettingsButton>
  );
}

/** A row and what belongs under it: a bar while something is under way on it, then how its last action went. */
function Item({ busy, note, children, ...rest }: { busy: boolean; note?: ReactNode; children: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <div className="agents-item" data-busy={busy ? 'true' : undefined} {...rest}>
      {children}
      {busy && (
        <div className="agents-progress" aria-hidden="true">
          <span />
        </div>
      )}
      {note}
    </div>
  );
}

/**
 * How an action went, under the row it was done on: done with what the person still does, or the error with the step
 * that failed. It is brought into view when it appears, and goes when closed or when the next action is done.
 */
function ResultNote({
  t,
  result,
  onCopy,
  onDismiss,
  onSignIn,
}: WordsProps & { result: AgentResultView; onCopy(index: number): Promise<boolean>; onDismiss?(): void; onSignIn?(): void }) {
  const failed = result.ok ? -1 : result.steps.findIndex((step) => step.code !== 0);
  // A sign-in the action asks for first (Doubao's): the code its page shows, the page, and what to press after.
  const signIn = result.error?.code === 'doubao_sign_in' ? errorArgs(ENGLISH.doubao_sign_in!, result.error.message) : null;
  const step = failed >= 0 ? result.steps[failed] : null;
  const doneKey = `agents.done.${result.action}`;
  const done = t(doneKey, { title: result.subject, path: result.subject, version: result.version ?? '' });
  const box = useRef<HTMLDivElement>(null);
  // Not an arrow's value: scrolling answers a promise in some engines, which React would take for the cleanup.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [result.id]);
  return (
    <div ref={box} className="agents-result" data-testid="agents-result" data-result={result.id} data-ok={result.ok ? 'true' : 'false'} role="status">
      <div className="agents-result-head">
        <span className="agents-result-mark" aria-hidden="true">
          {result.ok ? <CheckIcon /> : '!'}
        </span>
        {result.ok ? (
          <SettingsNote tone="success">{done !== doneKey ? done : t('agents.done.other', { title: result.subject })}</SettingsNote>
        ) : signIn ? (
          <SettingsNote tone="warning" data-testid="agents-error">
            {t('agents.signIn.needed', { title: result.subject })}
          </SettingsNote>
        ) : (
          <SettingsNote tone="danger" data-testid="agents-error">
            {result.error ? t('agents.notDoneWhy', { title: result.subject, error: errorSay(t, result.error) }) : t('agents.notDone', { title: result.subject })}
          </SettingsNote>
        )}
        {onDismiss && (
          <button type="button" className="oa-set-icon-btn agents-dismiss" data-testid="agents-result-dismiss" aria-label={t('agents.dismiss')} title={t('agents.dismiss')} onClick={onDismiss}>
            <CloseIcon />
          </button>
        )}
      </div>
      {signIn && (
        <div className="agents-sign-in" data-testid="agents-sign-in">
          <span className="oa-set-hint">{t('agents.signIn.code', { code: signIn.code ?? '' })}</span>
          <code className="oa-set-code" data-testid="agents-sign-in-code">
            {signIn.code}
          </code>
          {onSignIn && (
            <SettingsButton variant="primary" data-testid="agents-sign-in-open" onClick={onSignIn}>
              {t('agents.signIn.open')}
            </SettingsButton>
          )}
          <span className="oa-set-hint" data-testid="agents-sign-in-again">
            {t('agents.signIn.again', { action: actionWord(t, result.action) })}
          </span>
        </div>
      )}
      {result.next.length > 0 && (
        <ul className="agents-next">
          {result.next.map((note, i) => (
            <li key={i} data-testid="agents-next">
              {agentSay(t, note)}
            </li>
          ))}
        </ul>
      )}
      {step && (
        <div className="agents-failed-step">
          <span className="oa-set-hint">
            {t('agents.failedStep', { label: agentSay(t, { code: step.label }) })}
            {step.code !== null ? ` · ${t('agents.exit', { code: String(step.code) })}` : ''}
          </span>
          {step.command && (
            <div className="agents-command">
              <code className="oa-set-code" data-testid="agents-step-command">
                {step.command}
              </code>
              <CopyButton t={t} testId="agents-step-copy" onCopy={() => onCopy(failed)} />
            </div>
          )}
          {step.tail && (
            <details className="agents-tail" data-testid="agents-step-tail">
              <summary>{t('agents.output')}</summary>
              <pre className="oa-set-pre">{step.tail}</pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

/** A request the main process refused, under the row it was asked from. */
function RequestError({ message, onDismiss, t }: WordsProps & { message: string; onDismiss(): void }) {
  return (
    <div className="agents-result" data-testid="agents-request-error" data-ok="false">
      <div className="agents-result-head">
        <span className="agents-result-mark" aria-hidden="true">
          !
        </span>
        <SettingsNote tone="danger">{message}</SettingsNote>
        <button type="button" className="oa-set-icon-btn agents-dismiss" aria-label={t('agents.dismiss')} title={t('agents.dismiss')} onClick={onDismiss}>
          <CloseIcon />
        </button>
      </div>
    </div>
  );
}

/** One detected app: its badge and version, its notes, its main button and its ⋯ menu. */
function AppRow({
  t,
  app,
  carried,
  busy,
  locked,
  onAct,
  onMenu,
}: WordsProps & { app: AgentAppView; carried: string; busy: string | null; locked: boolean; onAct(action: string): void; onMenu(anchor: HTMLElement): void }) {
  const { primary, rest } = split(app);
  const more = rest.length > 0 || !!app.plugin.path || !!app.plugin.legacy?.path;
  const version = stateText(t, app, carried);
  return (
    <SettingsRow
      className="agents-row"
      data-testid="agent-row"
      data-app={app.id}
      data-state={app.plugin.state}
      label={
        <>
          <span>{app.title}</span>
          <Badge t={t} state={app.plugin.state} busy={busy} />
        </>
      }
      hint={version && <span data-testid="agent-state">{version}</span>}
      detail={
        app.notes.length > 0 && (
          <div className="agents-notes">
            {app.notes.map((note, i) => (
              <SettingsNote key={i} tone={note.code.startsWith('broken') || note.code === 'cli-not-found' || note.code === 'opencode-needs-v2' ? 'warning' : 'info'} data-testid="agent-note" data-code={note.code}>
                {agentSay(t, note)}
              </SettingsNote>
            ))}
          </div>
        )
      }
    >
      {primary && (
        <SettingsButton
          variant={primary === 'guide' ? 'default' : 'primary'}
          data-testid="agent-primary"
          data-action={primary}
          data-tone={UPDATES.has(primary) ? 'warning' : undefined}
          disabled={locked}
          onClick={() => onAct(primary)}
        >
          {busy === primary && <Spinner />}
          {busy === primary ? busyWord(t, primary) : actionWord(t, primary, app)}
        </SettingsButton>
      )}
      {more && (
        <button
          type="button"
          className="oa-set-icon-btn agents-more"
          data-testid="agent-more"
          aria-haspopup="menu"
          aria-label={t('agents.more', { title: app.title })}
          title={t('agents.more', { title: app.title })}
          disabled={locked}
          onClick={(event) => onMenu(event.currentTarget)}
        >
          <MoreIcon />
        </button>
      )}
    </SettingsRow>
  );
}

/**
 * A place for the skill: a global folder (`target`, with or without a copy) or a copy elsewhere. Its folder with its
 * badge, then whose it is and the copy's version; Install where there is none, Update where it is older, the rest (Show
 * in Finder, Uninstall) in its ⋯ menu. A link is never changed: only shown.
 */
function PlaceRow({
  t,
  kind,
  target,
  skill,
  label,
  owner,
  carried,
  busy,
  locked,
  onInstall,
  onUpdate,
  onMenu,
}: WordsProps & {
  kind: 'global' | 'other' | 'project';
  target: SkillTargetView | null;
  skill: SkillView | null;
  label: string;
  owner: string[];
  carried: string;
  /** What is under way on it (`install`, `update`, `remove`), or null. */
  busy: string | null;
  locked: boolean;
  onInstall(): void;
  onUpdate(): void;
  onMenu(anchor: HTMLElement): void;
}) {
  const full = skill?.path ?? target?.dir ?? label;
  const version = copyText(t, skill, carried);
  const words = [...owner, ...(version ? [version] : []), ...(skill && !skill.managed ? [t('agents.skill.unmanaged')] : [])];
  return (
    <SettingsRow
      className="agents-row agents-place"
      data-testid="agent-skill-place"
      data-kind={kind}
      data-target={target?.id}
      data-state={skill?.state ?? 'absent'}
      data-form={skill?.form}
      data-scope={skill?.scope}
      label={
        <>
          <span className="agents-path" title={full}>
            {label}
          </span>
          <Badge t={t} state={skill?.state ?? 'absent'} busy={busy} />
        </>
      }
      hint={words.length > 0 && <span data-testid="agent-skill-state">{words.join(' · ')}</span>}
    >
      {!skill && (
        <SettingsButton data-testid="agent-skill-install" disabled={locked} onClick={onInstall}>
          {busy === 'install' && <Spinner />}
          {busy === 'install' ? busyWord(t, 'install') : t('agents.action.install')}
        </SettingsButton>
      )}
      {canUpdate(skill) && (
        <SettingsButton variant="primary" data-testid="agent-skill-update" data-tone="warning" disabled={locked} onClick={onUpdate}>
          {busy === 'update' && <Spinner />}
          {busy === 'update' ? busyWord(t, 'update') : t('agents.action.update')}
        </SettingsButton>
      )}
      {skill && (
        <button
          type="button"
          className="oa-set-icon-btn agents-more"
          data-testid="agent-skill-more"
          aria-haspopup="menu"
          aria-label={t('agents.more', { title: label })}
          title={t('agents.more', { title: label })}
          disabled={locked}
          onClick={(event) => onMenu(event.currentTarget)}
        >
          <MoreIcon />
        </button>
      )}
    </SettingsRow>
  );
}

/** A folder the skill is going into that has no row yet (a project, or a folder picked): its path and Installing…. */
function PendingRow({ t, kind, label }: WordsProps & { kind: 'global' | 'project'; label: string }) {
  return (
    <SettingsRow
      className="agents-row agents-place"
      data-testid="agent-skill-pending"
      data-kind={kind}
      label={
        <>
          <span className="agents-path">{label}</span>
          <Badge t={t} state="absent" busy="install" />
        </>
      }
    />
  );
}

/** How a queue went (several projects, Update All): how many were done, then each folder with its result. */
function BatchNote({ t, kind, results, onCopy, onDismiss }: WordsProps & { kind: 'projects' | 'update-all' | 'update-apps'; results: AgentResultView[]; onCopy(result: AgentResultView, index: number): Promise<boolean>; onDismiss(): void }) {
  if (results.length === 1) return <ResultNote t={t} result={results[0]} onCopy={(index) => onCopy(results[0], index)} onDismiss={onDismiss} />;
  const done = results.filter((result) => result.ok).length;
  const next = new Map<string, AgentResultView['next'][number]>();
  for (const result of results) for (const note of result.next) next.set(`${note.code} ${JSON.stringify(note.args)}`, note);
  const all = done === results.length;
  return (
    <div className="agents-result" data-testid="agents-batch" data-ok={all ? 'true' : 'false'} role="status">
      <div className="agents-result-head">
        <span className="agents-result-mark" aria-hidden="true">
          {all ? <CheckIcon /> : '!'}
        </span>
        <SettingsNote tone={all ? 'success' : done ? 'warning' : 'danger'}>{t(`agents.batch.${kind}`, { done: String(done), total: String(results.length) })}</SettingsNote>
        <button type="button" className="oa-set-icon-btn agents-dismiss" data-testid="agents-result-dismiss" aria-label={t('agents.dismiss')} title={t('agents.dismiss')} onClick={onDismiss}>
          <CloseIcon />
        </button>
      </div>
      <ul className="agents-batch">
        {results.map((result) => (
          <li key={result.id} data-testid="agents-batch-item" data-ok={result.ok ? 'true' : 'false'}>
            <span className="agents-path">{result.subject}</span>
            <span className="agents-batch-said" data-tone={result.ok ? 'success' : 'danger'}>
              {result.ok
                ? t(kind === 'projects' ? 'agents.batch.installed' : 'agents.batch.updated', { version: result.version ?? t('agents.version.unknown') })
                : result.error
                  ? t('agents.batch.failed', { error: errorSay(t, result.error) })
                  : t('agents.batch.notDone')}
            </span>
          </li>
        ))}
      </ul>
      {next.size > 0 && (
        <ul className="agents-next">
          {[...next.values()].map((note, i) => (
            <li key={i} data-testid="agents-next">
              {agentSay(t, note)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The question before an action: what it changes, and the person's yes. */
function ConfirmDialog({ t, confirm, onYes, onClose }: WordsProps & { confirm: AgentsConfirm; onYes(): void; onClose(): void }) {
  const first = confirm.reasons[0]?.code ?? 'restart';
  const subject: Record<string, string> =
    confirm.subject.kind === 'app'
      ? { title: confirm.subject.title }
      : confirm.subject.kind === 'skill'
        ? { title: confirm.subject.path, path: confirm.subject.path }
        : { title: '', path: '' };
  const danger = first === 'uninstall' || first === 'remove-legacy' || first === 'remove-skill';
  const title = t(`agents.confirm.title.${first}`, { ...subject, ...(confirm.reasons[0]?.args ?? {}) });
  return (
    <Dialog label={title} onClose={onClose} testId="agents-confirm">
      <h2>{title}</h2>
      {confirm.reasons.map((reason, i) => {
        const args = { ...subject, ...reason.args };
        const known = (reason.code !== 'replace' && reason.code !== 'restart') || !!args.path;
        const word = reason.code === 'replace' && args.source === 'copy' && args.path ? 'replaceCopy' : known ? reason.code : `${reason.code}Unknown`;
        return (
          <p key={i} data-testid="agents-confirm-reason" data-code={reason.code}>
            {t(`agents.confirm.${word}`, { source: '', ...args })}
          </p>
        );
      })}
      <div className="oa-dialog-actions">
        <button type="button" className="oa-btn" data-testid="agents-confirm-cancel" onClick={onClose}>
          {t('agents.cancel')}
        </button>
        <button type="button" className="oa-btn" data-primary={danger ? undefined : 'true'} data-danger={danger ? 'true' : undefined} data-testid="agents-confirm-yes" onClick={onYes}>
          {t(`agents.confirm.yes.${first}`)}
        </button>
      </div>
    </Dialog>
  );
}

/** The prompt step of an app's guide (`guide-<app>-prompt`): a message for the app's own agent. */
const isPrompt = (app: AgentAppView, step: { code: string }) => step.code === `guide-${app.id}-prompt`;
/** The prompt in this app's words (the engine's English when it has none), running the step's command. */
const promptSay = (t: Translate, app: AgentAppView, step: AgentGuideView['steps'][number]) => {
  const key = `agents.prompt.${app.id}`;
  const own = step.args.command ? t(key, { command: step.args.command }) : key;
  return own !== key ? own : (step.command ?? '');
};

/**
 * The Steps dialog of an app that installs its plugin itself: numbered steps, Copy and Show in Finder; Prepare. For an
 * app given a ZIP (Doubao Work): Download the ZIP (made first when needed) and Copy the prompt, instead of Prepare.
 */
function StepsDialog({
  t,
  app,
  guide,
  error,
  locked,
  busy,
  result,
  saved,
  onPrepare,
  onDownload,
  onShowZip,
  onCopyPrompt,
  onCopy,
  onReveal,
  onClose,
}: WordsProps & {
  app: AgentAppView;
  guide: AgentGuideView | null;
  error: string;
  locked: boolean;
  busy: boolean;
  /** How Prepare (or Install, Update) went, shown here because the dialog covers the list's result. */
  result: ReactNode;
  /** Where Download the ZIP saved it last. */
  saved: string | null;
  onPrepare(): void;
  onDownload(): void;
  onShowZip(): void;
  onCopyPrompt(): Promise<boolean>;
  onCopy(index: number): Promise<boolean>;
  onReveal(index: number): void;
  onClose(): void;
}) {
  const title = t('agents.steps.title', { title: app.title });
  const zip = ZIP_APPS.has(app.id) && app.app.found && !!app.prepared?.zip;
  const prompt = guide?.steps.some((step) => isPrompt(app, step)) ?? false;
  return (
    <Dialog label={title} onClose={onClose} testId="agents-steps" wide>
      <h2>{title}</h2>
      {zip && (
        <div className="oa-set-well agents-prepare" data-testid="agents-zip">
          <span className="oa-set-hint">{t('agents.zip.hint')}</span>
          <div className="agents-zip-actions">
            <SettingsButton variant="primary" data-testid="agents-zip-download" disabled={locked} onClick={onDownload}>
              {busy && <Spinner />}
              {busy ? busyWord(t, 'prepare') : t('agents.zip.download')}
            </SettingsButton>
            {prompt && <CopyButton t={t} testId="agents-prompt-copy" variant="default" label={t('agents.prompt.copy')} onCopy={onCopyPrompt} />}
          </div>
          {saved && (
            <div className="agents-command" data-testid="agents-zip-saved">
              <span className="oa-set-hint">{t('agents.zip.saved', { path: saved })}</span>
              <SettingsButton variant="quiet" data-testid="agents-zip-show" onClick={onShowZip}>
                {t('agents.reveal')}
              </SettingsButton>
            </div>
          )}
        </div>
      )}
      {!zip && app.actions.includes('prepare') && (
        <div className="oa-set-well agents-prepare">
          <span className="oa-set-hint">{t(ZIP_APPS.has(app.id) ? 'agents.prepareZipHint' : 'agents.prepareHint')}</span>
          <SettingsButton variant="primary" data-testid="agents-prepare" disabled={locked} onClick={onPrepare}>
            {busy && <Spinner />}
            {busy ? busyWord(t, 'prepare') : actionWord(t, 'prepare', app)}
          </SettingsButton>
        </div>
      )}
      {result}
      {error && <p data-kind="error">{error}</p>}
      {!guide && !error && (
        <p className="oa-set-loading">
          <Spinner />
          {t('agents.steps.loading')}
        </p>
      )}
      {guide && guide.steps.length === 0 && <p>{t('agents.steps.none')}</p>}
      {guide && guide.steps.length > 0 && (
        <ol className="agents-steps">
          {guide.steps.map((step, i) => (
            <li key={i} data-testid="agents-step" data-code={step.code}>
              <span>{agentSay(t, step)}</span>
              {isPrompt(app, step) ? (
                <div className="agents-command agents-prompt">
                  <pre className="oa-set-pre" data-testid="agents-prompt">
                    {promptSay(t, app, step)}
                  </pre>
                  <CopyButton t={t} testId="agents-guide-copy" onCopy={onCopyPrompt} />
                </div>
              ) : step.command && (
                <div className="agents-command">
                  <code className="oa-set-code">{step.command}</code>
                  <CopyButton t={t} testId="agents-guide-copy" onCopy={() => onCopy(i)} />
                </div>
              )}
              {step.path && (
                <div className="agents-command">
                  <code className="oa-set-code">{step.path}</code>
                  <SettingsButton variant="quiet" data-testid="agents-guide-reveal" onClick={() => onReveal(i)}>
                    {t('agents.reveal')}
                  </SettingsButton>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="oa-dialog-actions">
        <button type="button" className="oa-btn" data-testid="agents-steps-close" onClick={onClose}>
          {t('agents.close')}
        </button>
      </div>
    </Dialog>
  );
}

/** What "Add Projects…" was set to last: where the copy goes, the folders linked to it, the folders added. */
interface ProjectChoice {
  subdir: string;
  links: string[];
  added: string[];
}
const PROJECT_KEY = 'openartifacts.agents.project';
const KNOWN_DIRS = PROJECT_DIRS.map((entry) => entry.dir);

/** The choice kept from last time (each folder checked again), else the defaults. */
function readChoice(): ProjectChoice {
  const fallback: ProjectChoice = { subdir: DEFAULT_PROJECT_DIR, links: [...DEFAULT_PROJECT_LINKS], added: [] };
  try {
    const kept = JSON.parse(window.localStorage.getItem(PROJECT_KEY) ?? 'null') as Partial<ProjectChoice> | null;
    if (!kept || typeof kept !== 'object') return fallback;
    const dirs = (value: unknown) => [...new Set((Array.isArray(value) ? value : []).map(projectDirOf).filter((dir): dir is string => !!dir))];
    const added = dirs(kept.added).filter((dir) => !KNOWN_DIRS.includes(dir)).slice(0, MAX_PROJECT_LINKS);
    const known = [...KNOWN_DIRS, ...added];
    const subdir = projectDirOf(kept.subdir);
    return {
      subdir: subdir && known.includes(subdir) ? subdir : DEFAULT_PROJECT_DIR,
      links: Array.isArray(kept.links) ? dirs(kept.links).filter((dir) => known.includes(dir)) : fallback.links,
      added,
    };
  } catch {
    return fallback;
  }
}

/**
 * "Add Projects…": a whole copy of the skill in each project (`--full`). The skills folder it goes in (`.agents/skills`
 * by default), the other skills folders linked to it (`.claude/skills` by default; any can be left out, and others
 * added), then the folders in the system's dialog. What was chosen is kept for next time.
 */
function ProjectDialog({ t, onChoose, onClose }: WordsProps & { onChoose(subdir: string, links: string[]): void; onClose(): void }) {
  const [choice, setChoice] = useState(readChoice);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const dirs = [...KNOWN_DIRS, ...choice.added];
  const owner = (dir: string) => {
    const known = PROJECT_DIRS.find((entry) => entry.dir === dir);
    return known ? (known.owner ?? t('agents.target.default')) : t('agents.dir.added');
  };
  const linkable = dirs.filter((dir) => dir !== choice.subdir);
  const linked = choice.links.filter((dir) => linkable.includes(dir));
  const change = (next: Partial<ProjectChoice>) => setChoice((was) => ({ ...was, ...next }));
  const add = () => {
    const dir = projectDirOf(draft);
    if (!dir) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft('');
    setChoice((was) => ({
      ...was,
      added: dirs.includes(dir) || was.added.length >= MAX_PROJECT_LINKS ? was.added : [...was.added, dir],
      links: dir === was.subdir || was.links.includes(dir) ? was.links : [...was.links, dir],
    }));
  };
  const choose = () => {
    try {
      window.localStorage.setItem(PROJECT_KEY, JSON.stringify({ ...choice, links: linked }));
    } catch {
      // kept for this time only
    }
    onChoose(choice.subdir, linked.slice(0, MAX_PROJECT_LINKS));
  };
  return (
    <Dialog label={t('agents.projectTitle')} onClose={onClose} testId="agents-project-dialog">
      <h2>{t('agents.projectTitle')}</h2>
      <div className="agents-form">
        <div className="oa-set-field">
          <label className="oa-set-field-label" htmlFor="agents-project-subdir">
            {t('agents.subdir')}
          </label>
          <SettingsSelect
            id="agents-project-subdir"
            data-testid="agents-project-subdir"
            value={choice.subdir}
            options={dirs.map((dir) => ({ value: dir, label: `${dir}/open-artifacts · ${owner(dir)}` }))}
            onChange={(next) => change({ subdir: dirs.includes(next) ? next : DEFAULT_PROJECT_DIR })}
          />
          <SettingsNote data-testid="agents-project-size">{t('agents.projectSize')}</SettingsNote>
        </div>
        <fieldset className="oa-set-field agents-links" data-testid="agents-project-links">
          <legend className="oa-set-field-label">{t('agents.links')}</legend>
          <div className="agents-checks">
            {linkable.map((dir) => (
              <label key={dir} className="agents-check" data-testid="agents-project-link" data-dir={dir}>
                <input
                  type="checkbox"
                  checked={linked.includes(dir)}
                  onChange={(event) => change({ links: event.target.checked ? [...choice.links.filter((other) => other !== dir), dir] : choice.links.filter((other) => other !== dir) })}
                />
                <span className="agents-path">{dir}</span>
                <span className="agents-check-owner">{owner(dir)}</span>
                {choice.added.includes(dir) && (
                  <button
                    type="button"
                    className="oa-set-icon-btn agents-dismiss"
                    data-testid="agents-project-link-remove"
                    aria-label={t('agents.dir.remove', { dir })}
                    title={t('agents.dir.remove', { dir })}
                    onClick={(event) => {
                      event.preventDefault();
                      change({ added: choice.added.filter((other) => other !== dir), links: choice.links.filter((other) => other !== dir) });
                    }}
                  >
                    <CloseIcon />
                  </button>
                )}
              </label>
            ))}
          </div>
          <div className="agents-add-dir">
            <input
              className="oa-set-input"
              data-testid="agents-project-dir-input"
              aria-label={t('agents.dir.add')}
              aria-invalid={invalid ? 'true' : undefined}
              placeholder={t('agents.dir.placeholder')}
              value={draft}
              spellCheck={false}
              onChange={(event) => {
                setDraft(event.target.value);
                setInvalid(false);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                add();
              }}
            />
            <SettingsButton data-testid="agents-project-dir-add" disabled={!draft.trim()} onClick={add}>
              {t('agents.dir.add')}
            </SettingsButton>
          </div>
          <SettingsNote tone={invalid ? 'danger' : 'info'} data-testid="agents-project-links-note">
            {invalid ? t('agents.dir.invalid') : linked.length ? t('agents.links.hint', { dir: choice.subdir }) : t('agents.links.none', { dir: choice.subdir })}
          </SettingsNote>
        </fieldset>
      </div>
      <div className="oa-dialog-actions">
        <button type="button" className="oa-btn" data-testid="agents-project-cancel" onClick={onClose}>
          {t('agents.cancel')}
        </button>
        <button type="button" className="oa-btn" data-primary="true" data-testid="agents-project-choose" onClick={choose}>
          {t('agents.chooseProject')}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * The MCP server entry, for agents that take one: written the way the agent reads it (`mcpServers` JSON, VS Code, Codex,
 * a command line), with where it goes; Node by name or by the full path the list found. Before there is a global copy
 * for it to run, Install puts one in `~/.agents/skills`.
 */
function McpGroup({
  t,
  mcp,
  node,
  windows,
  busy,
  locked,
  note,
  onCopy,
  onInstall,
}: WordsProps & {
  mcp: AgentsReportView['mcp'];
  node: string | null;
  windows: boolean;
  busy: boolean;
  locked: boolean;
  note: ReactNode;
  onCopy(format: McpFormat, fullNode: boolean): Promise<boolean>;
  onInstall(): void;
}) {
  const [format, setFormat] = useState<McpFormat>('json');
  const [fullNode, setFullNode] = useState(false);
  const entry = mcp;
  const text = entry ? (format === 'json' && !(fullNode && node) ? entry.json : mcpText(format, fullNode && node ? node : entry.command, entry.args, windows)) : '';
  return (
    <SettingsGroup title={t('agents.mcp')} data-testid="agents-mcp-group">
      {entry ? (
        <>
          <div className="agents-mcp-body" data-testid="agents-mcp">
            <p className="oa-set-hint agents-mcp-hint">{t('agents.mcpHint')}</p>
            <SettingsSegmented
              aria-label={t('agents.mcp.format')}
              data-testid="agents-mcp-format"
              value={format}
              options={MCP_FORMATS.map((value) => ({ value, label: t(`agents.mcp.format.${value}`) }))}
              onChange={(next) => setFormat(MCP_FORMATS.find((value) => value === next) ?? 'json')}
            />
            <p className="oa-set-hint" data-testid="agents-mcp-where">
              {t(`agents.mcp.where.${format}`)}
            </p>
            <div className="agents-mcp-snippet">
              <pre className="oa-set-pre agents-snippet" data-testid="agents-mcp-text" data-format={format}>
                {text}
              </pre>
              <CopyButton t={t} variant="default" testId="agents-mcp-copy" onCopy={() => onCopy(format, fullNode && !!node)} />
            </div>
            {note}
          </div>
          {node && (
            <SettingsRow label={t('agents.mcp.node')} hint={t('agents.mcp.nodeHint', { path: node })} labelId="agents-mcp-node-label">
              <SettingsSwitch checked={fullNode} aria-labelledby="agents-mcp-node-label" data-testid="agents-mcp-node" onChange={setFullNode} />
            </SettingsRow>
          )}
        </>
      ) : (
        <Item busy={busy} note={note}>
          <SettingsRow label={t('agents.mcp.needsSkill')} hint={t('agents.mcp.needsSkillHint')} data-testid="agents-mcp-missing">
            <SettingsButton data-testid="agents-mcp-install" disabled={locked} onClick={onInstall}>
              {busy && <Spinner />}
              {busy ? busyWord(t, 'install') : t('agents.mcp.installSkill')}
            </SettingsButton>
          </SettingsRow>
        </Item>
      )}
    </SettingsGroup>
  );
}

/**
 * The page: its heading (the title, then `tools`, the window's own heading tools) and the list at the library's width,
 * with the library page's look. `onDialog(open)`: a dialog of the page's is open (the overlay).
 */
export function AgentAppsPage({
  t,
  agents,
  theme,
  platform,
  tools,
  onDialog,
}: WordsProps & { agents: AgentsView | null; theme: 'light' | 'dark'; platform: string; tools: ReactNode; onDialog(open: boolean): void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Opened: the keyboard starts at the top of the page.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <section className="oa-page agents-page" aria-labelledby="agents-page-title" data-testid="agents-page" data-theme={theme} data-platform={platform}>
      <div className="oa-scroll">
        <div className="oa-content">
          <div className="oa-heading agents-page-heading">
            <div className="oa-title">
              <h1 id="agents-page-title" ref={heading} tabIndex={-1}>
                {t('nav.agents')}
              </h1>
            </div>
            <div className="oa-tools">{tools}</div>
          </div>
          <p className="agents-page-sub">{t('agents.sub')}</p>
          <div className="oa-set">
            <AgentAppsList t={t} agents={agents} windows={platform === 'win32'} onDialog={onDialog} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** What is under way on a copy of the skill, by its folder (`install` into a global folder or a project). */
const busyOn = (busy: readonly AgentsBusy[], skill: SkillView | null, dir: string | null): string | null => {
  for (const one of busy) {
    if (one.kind === 'skill' && skill && one.path === skill.path) return one.action;
    if (one.kind === 'skill-install' && dir !== null && one.path === dir) return 'install';
  }
  return null;
};
/** What is under way on an app. */
const busyApp = (busy: readonly AgentsBusy[], id: string): string | null => busy.find((one) => one.kind === 'app' && one.id === id)?.action ?? null;

/**
 * The page's list. `agents`: the view (`useAgents`); `windows`: the MCP command line is written for cmd; `onDialog(open)`:
 * a dialog of the list's is open (the overlay).
 */
function AgentAppsList({ t, agents, windows, onDialog }: WordsProps & { agents: AgentsView | null; windows: boolean; onDialog(open: boolean): void }) {
  /** The question showing, and the row its request was asked from. */
  const [asking, setAsking] = useState<{ confirm: AgentsConfirm; row: string | null } | null>(null);
  const confirm = asking?.confirm ?? null;
  /** Results shown under another row than their own: an install asked from the MCP group is said there. */
  const [moved, setMoved] = useState<Record<number, string>>({});
  const [steps, setSteps] = useState<{ id: string; guide: AgentGuideView | null; error: string } | null>(null);
  const [project, setProject] = useState(false);
  /** The requests refused, by the row each was asked from ('' : the page's). */
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setError = (row: string | null, message: string | null) =>
    setErrors((was) => {
      const next = { ...was };
      if (message === null) delete next[row ?? ''];
      else next[row ?? ''] = message;
      return next;
    });
  /** The results from before the page was opened are not shown (but the newest one: it may be the one just asked). */
  const since = useRef<number | null>(null);
  if (since.current === null && agents) since.current = (agents.last ?? 1) - 1;
  /** The results closed by the person. */
  const [dismissed, setDismissed] = useState<number[]>([]);
  const [missingOpen, setMissingOpen] = useState(false);
  const [menu, setMenu] = useState<{ kind: 'app'; id: string; anchor: HTMLElement } | { kind: 'skill'; index: number; row: string; anchor: HTMLElement } | null>(null);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;

  // On screen: the list is read again (and again when the window comes back to the front, from now on).
  useEffect(() => {
    void window.desktop.agents.get(true);
  }, []);
  const dialog = !!confirm || !!steps || project;
  useEffect(() => {
    onDialog(dialog);
  }, [dialog, onDialog]);
  useEffect(() => () => onDialog(false), [onDialog]);

  const report = agents?.report ?? null;
  const carried = report?.version ?? '';
  const busy = agents?.busy ?? [];
  // Each app and each folder runs its own action; a queue (Add Projects, Update All) holds every one of the skill's, and
  // the apps' Update All holds every app. One queue runs at a time.
  const appsQueue = agents?.queue?.kind === 'update-apps';
  const anyQueue = !!agents?.queue;
  const skillLocked = anyQueue && !appsQueue;
  const appsBusy = busy.some((one) => one.kind === 'app');
  const skillBusy = busy.some((one) => one.kind !== 'app');
  const apps = useMemo(() => report?.apps ?? [], [report]);
  const found = apps.filter(detected);
  const missing = apps.filter((app) => !detected(app));
  const appOf = (id: string) => apps.find((app) => app.id === id) ?? null;

  /** Reads the Steps dialog's guide again (after Prepare, the folder it names is there). */
  const loadGuide = async (id: string) => {
    try {
      const answer = await agentsDo({ act: 'guide', id });
      if (answer.kind === 'guide' && stepsRef.current?.id === id) setSteps({ id, guide: answer.guide, error: '' });
    } catch (failure) {
      if (stepsRef.current?.id === id) setSteps({ id, guide: null, error: failureSay(t, failure) });
    }
  };

  /** A request (`row`: the row it is asked from); a question it comes back with is shown, and a guide opens the Steps dialog. */
  const act = async (request: AgentsRequest, row: string | null = null) => {
    setError(row, null);
    try {
      const answer = await agentsDo(request);
      if (answer.kind === 'confirm') setAsking({ confirm: answer.confirm, row });
      if (answer.kind === 'done' && row === 'mcp') setMoved((was) => ({ ...was, [answer.result.id]: row }));
      // An action from the Steps dialog (Prepare, Download the ZIP) changes what its steps say.
      if ((answer.kind === 'done' || answer.kind === 'saved') && stepsRef.current) void loadGuide(stepsRef.current.id);
      return answer;
    } catch (failure) {
      const said = failureSay(t, failure);
      if (stepsRef.current && request.act !== 'copy' && request.act !== 'reveal') setSteps({ ...stepsRef.current, error: said });
      else setError(row, said);
      return null;
    }
  };
  const copied = async (request: AgentsRequest, row: string | null) => !!(await act(request, row));

  const runApp = (app: AgentAppView, action: string) => {
    if (action === 'guide') {
      setSteps({ id: app.id, guide: null, error: '' });
      void loadGuide(app.id);
      return;
    }
    void act({ act: 'run', id: app.id, action }, `app:${app.id}`);
  };

  const menuApp = menu?.kind === 'app' ? appOf(menu.id) : null;
  const menuSkill = menu?.kind === 'skill' && report ? (report.skills[menu.index] ?? null) : null;
  const closeMenu = () => setMenu(null);
  const stepsApp = steps ? appOf(steps.id) : null;
  const generation = agents?.generation ?? 0;

  // The skill's places: the global folders' copies are on their folders' rows; any other whole copy, then the projects'.
  const skills = report?.skills ?? [];
  const inTargets = new Set((report?.skillTargets ?? []).map((target) => target.skill));
  const placed = skills.map((skill, index) => ({ skill, index })).filter(({ index }) => !inTargets.has(index));
  const others = placed.filter(({ skill }) => skill.scope === 'global');
  const projects = placed.filter(({ skill }) => skill.scope === 'project');
  const updatableCopies = skills.filter(canUpdate).length;
  // What the apps' Update All does, and what it leaves to the apps' own buttons (a move to the new name is asked about).
  const appUpdates = agents?.appUpdates ?? 0;
  const appOthers = Math.max(0, (agents?.updatable ?? 0) - appUpdates);
  // Beside the button: how many it updates and to which version, or that there is nothing to update.
  const appsHint =
    appUpdates > 0
      ? t('agents.apps.toUpdate', { count: String(appUpdates), version: carried })
      : appOthers > 0
        ? t('agents.apps.othersOnly', { count: String(appOthers) })
        : t('agents.apps.upToDate', { version: carried });
  const copyStep = (result: AgentResultView, index: number) => copied({ act: 'copy', what: 'step', result: result.id, index }, result.row);

  // The folders the skill is going into that have no row yet: a project, or a global folder picked.
  const pending = busy.filter(
    (one): one is Extract<AgentsBusy, { kind: 'skill-install' }> =>
      one.kind === 'skill-install' &&
      !(one.action === 'global'
        ? (report?.skillTargets ?? []).some((target) => target.dir === one.path) || others.some(({ skill }) => skill.path.startsWith(one.path))
        : projects.some(({ skill }) => skill.project?.dir === one.path)),
  );

  // The rows on the page, by the key a result names its row by.
  const rows = new Set<string>([
    ...found.map((app) => `app:${app.id}`),
    ...(report?.skillTargets ?? []).map((target) => `target:${target.id}`),
    ...placed.map(({ skill }) => `copy:${skill.path}`),
    'mcp',
  ]);
  // How each action went since the page was opened, under its row (or under the heading of its part of the page when
  // that row is not there); a queue's results together, under its heading.
  const fresh = (id: number) => id > (since.current ?? 0) && !dismissed.includes(id);
  const batch = agents?.batch ?? null;
  const batchResults = batch ? batch.results.map((id) => agents?.results.find((result) => result.id === id)).filter((result): result is AgentResultView => !!result) : [];
  const batchId = batchResults.at(-1)?.id ?? -1;
  const shownBatch = batch && batchResults.length > 0 && fresh(batchId) ? batch : null;
  const rowOf = (result: AgentResultView) => moved[result.id] ?? result.row;
  // A queue of one (a single project picked) says how it went under its row, as one action does.
  const solo = shownBatch && batchResults.length === 1 && rows.has(rowOf(batchResults[0])) ? batchResults[0] : null;
  const inBatch = new Set(shownBatch && !solo ? batchResults.map((result) => result.id) : []);
  /** The newest result of each row (results come oldest first). */
  const byRow = new Map<string, AgentResultView>();
  for (const result of agents?.results ?? []) if (fresh(result.id) && !inBatch.has(result.id) && !(batch?.results.includes(result.id) && !shownBatch)) byRow.set(rowOf(result), result);
  const dismiss = (id: number) => setDismissed((was) => [...was, id]);
  /** The sign-in page an app's result asks for, opened by the main process (which checks it is Doubao's). */
  const signInFor = (result: AgentResultView) =>
    result.error?.code === 'doubao_sign_in' && result.row.startsWith('app:') ? () => void act({ act: 'link', to: 'sign-in', id: result.row.slice(4) }, result.row) : undefined;
  const resultNote = (result: AgentResultView) => (
    <ResultNote key={`r${result.id}`} t={t} result={result} onCopy={(index) => copyStep(result, index)} onDismiss={() => dismiss(result.id)} onSignIn={signInFor(result)} />
  );
  const errorNote = (row: string | null) =>
    errors[row ?? ''] !== undefined ? <RequestError key={`e${row ?? ''}`} t={t} message={errors[row ?? '']!} onDismiss={() => setError(row, null)} /> : null;
  /** What goes under a row: how its action went, or the refusal of a request asked from it. */
  const noteFor = (row: string): ReactNode => {
    const result = byRow.get(row);
    const parts = [result ? resultNote(result) : null, errorNote(row)].filter(Boolean);
    return parts.length ? parts : null;
  };
  /**
   * What goes under a heading: the results of its part of the page whose rows are not there (`section`), the refusals
   * of requests asked from it (`asked`: the rows its buttons ask from start so), and a queue's results (`kind`).
   */
  const headingNote = (section: AgentResultView['section'] | null, asked: string | null, kind: AgentsQueue['kind'] | null): ReactNode => {
    const parts = [
      ...(section ? [...byRow.entries()].filter(([row, result]) => result.section === section && !rows.has(row)).map(([, result]) => resultNote(result)) : []),
      ...(asked ? Object.keys(errors).filter((row) => row.startsWith(asked)).map((row) => errorNote(row)) : []),
      kind && !solo && shownBatch?.kind === kind ? <BatchNote key="batch" t={t} kind={kind} results={batchResults} onCopy={copyStep} onDismiss={() => dismiss(batchId)} /> : null,
    ].filter(Boolean);
    return parts.length ? parts : null;
  };

  if (!agents || (!report && agents.reading)) {
    return (
      <div className="oa-set-stack" data-testid="agents-list">
        <p className="oa-set-loading" data-testid="agents-loading">
          <Spinner />
          {t('agents.detecting')}
        </p>
      </div>
    );
  }

  const appsHeading = headingNote('apps', 'apps:', 'update-apps');
  const globalsHeading = headingNote('globals', 'globals:add', null);
  const projectsHeading = headingNote('projects', 'projects:', 'projects');
  const allHeading = headingNote(null, 'globals:update-all', 'update-all');
  // Prepare (or Download the ZIP), and Install or Update while the Steps dialog is open: their result shows there.
  const stepsResult = stepsApp ? (byRow.get(`app:${stepsApp.id}`) ?? null) : null;
  const shownSteps = stepsResult && ['prepare', 'install', 'update'].includes(stepsResult.action) ? stepsResult : null;
  const mcpInstalling = !!report?.skillTargets[0] && busyOn(busy, null, report.skillTargets[0].dir) === 'install';

  return (
    <div className="oa-set-stack" data-testid="agents-list" data-busy={busy.length ? 'true' : undefined}>
      <SettingsGroup>
        <SettingsRow
          label={<span data-testid="agents-version">{t('agents.carried', { version: carried || '…' })}</span>}
          hint={t('agents.carriedHint')}
          detail={
            <>
              {agents.failure && (
                <SettingsNote tone="danger" data-testid="agents-read-failed">
                  {t('agents.readFailed', { message: agents.failure })}
                </SettingsNote>
              )}
              {report && !report.node.ok && (
                <div className="agents-node">
                  <SettingsNote tone="warning" data-testid="agents-node">
                    {report.node.path ? t('agents.node.old', { version: report.node.version ?? '?', path: report.node.path }) : t('agents.node.missing')}
                  </SettingsNote>
                  <SettingsButton variant="quiet" data-testid="agents-node-help" onClick={() => void act({ act: 'link', to: 'node' })}>
                    {t('agents.node.help')}
                  </SettingsButton>
                </div>
              )}
            </>
          }
        >
          <SettingsButton data-testid="agents-redetect" disabled={agents.reading} onClick={() => void window.desktop.agents.get(true)}>
            {agents.reading && <Spinner />}
            {t('agents.redetect')}
          </SettingsButton>
        </SettingsRow>
      </SettingsGroup>

      {errorNote(null)}

      {report && (
        <div className="agents-block">
          <SettingsGroup
            title={t('agents.detected')}
            data-testid="agents-detected"
            action={
              <div className="agents-group-action">
                <span className="oa-set-hint" data-testid="agents-apps-hint" data-state={appsQueue ? 'busy' : appUpdates > 0 ? 'outdated' : 'current'}>
                  {appsQueue && <Spinner />}
                  {appsQueue && agents.queue ? t('agents.queue.apps', { done: String(Math.min(agents.queue.done + 1, agents.queue.total)), total: String(agents.queue.total) }) : appsHint}
                </span>
                <SettingsButton
                  data-testid="agents-apps-update-all"
                  title={appUpdates > 0 && !appsQueue ? t('agents.apps.updateAllTitle', { count: String(appUpdates), version: carried }) : appsHint}
                  disabled={appUpdates === 0 || anyQueue || appsBusy}
                  onClick={() => void act({ act: 'apps-update-all', generation }, 'apps:update-all')}
                >
                  {appsQueue && <Spinner />}
                  {appsQueue ? busyWord(t, 'update') : t('agents.apps.updateAll')}
                </SettingsButton>
              </div>
            }
          >
            {found.length === 0 && <SettingsRow hint={t('agents.noneDetected')} />}
            {found.map((app) => {
              const appBusy = busyApp(busy, app.id);
              return (
                <Item key={app.id} busy={!!appBusy} note={noteFor(`app:${app.id}`)}>
                  <AppRow
                    t={t}
                    app={app}
                    carried={carried}
                    busy={appBusy}
                    locked={!!appBusy || appsQueue}
                    onAct={(action) => runApp(app, action)}
                    onMenu={(anchor) => setMenu({ kind: 'app', id: app.id, anchor })}
                  />
                </Item>
              );
            })}
          </SettingsGroup>
          {appsHeading}
        </div>
      )}

      {report && missing.length > 0 && (
        <SettingsGroup
          data-testid="agents-not-detected"
          data-open={missingOpen ? 'true' : 'false'}
          className="agents-missing"
          title={
            <button type="button" className="agents-toggle" data-testid="agents-not-detected-toggle" aria-expanded={missingOpen} onClick={() => setMissingOpen(!missingOpen)}>
              <svg aria-hidden="true" viewBox="0 0 16 16" width="11" height="11" className="agents-chevron">
                <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {t('agents.notDetected', { count: String(missing.length) })}
            </button>
          }
        >
          {missingOpen ? (
            missing.map((app) => (
              <SettingsRow key={app.id} data-testid="agent-missing" data-app={app.id} label={app.title} hint={t('agents.notFoundHint')}>
                <SettingsButton variant="quiet" data-testid="agent-docs" onClick={() => void act({ act: 'link', to: 'app', id: app.id })}>
                  {t('agents.docs')}
                </SettingsButton>
              </SettingsRow>
            ))
          ) : (
            <SettingsRow hint={missing.map((app) => app.title).join(t('agents.list'))} />
          )}
        </SettingsGroup>
      )}

      {report && (
        <div className="agents-block">
          <SettingsGroup
            title={t('agents.other')}
            data-testid="agents-other"
            action={
              ((agents.queue && !appsQueue) || updatableCopies > 1) && (
                <div className="agents-group-action">
                  {agents.queue && !appsQueue && (
                    <span className="oa-set-hint" data-testid="agents-queue">
                      <Spinner />
                      {t(agents.queue.kind === 'projects' ? 'agents.queue.projects' : 'agents.queue', {
                        done: String(Math.min(agents.queue.done + 1, agents.queue.total)),
                        total: String(agents.queue.total),
                      })}
                    </span>
                  )}
                  {updatableCopies > 1 && (
                    <SettingsButton data-testid="agents-update-all" disabled={anyQueue || skillBusy} onClick={() => void act({ act: 'skill-update-all', generation }, 'globals:update-all')}>
                      {agents.queue?.kind === 'update-all' && <Spinner />}
                      {agents.queue?.kind === 'update-all' ? busyWord(t, 'update') : t('agents.updateAll')}
                    </SettingsButton>
                  )}
                </div>
              )
            }
          >
            {allHeading && <div className="agents-heading-note">{allHeading}</div>}
            <Item busy={false} note={globalsHeading}>
              <SettingsRow className="agents-subhead" label={t('agents.globalFolders')} hint={t('agents.globalHint')}>
                <SettingsButton data-testid="agents-add-folder" disabled={skillLocked} onClick={() => void act({ act: 'skill-global', target: 'other' }, 'globals:add')}>
                  {t('agents.addFolder')}
                </SettingsButton>
              </SettingsRow>
            </Item>
            {report.skillTargets.map((target) => {
              const skill = target.skill === null ? null : (report.skills[target.skill] ?? null);
              const row = `target:${target.id}`;
              const doing = busyOn(busy, skill, skill ? null : target.dir);
              return (
                <Item key={target.id} busy={!!doing} note={noteFor(row)}>
                  <PlaceRow
                    t={t}
                    kind="global"
                    target={target}
                    skill={skill}
                    label={target.display}
                    owner={[target.title ?? t('agents.target.default')]}
                    carried={carried}
                    busy={doing}
                    locked={skillLocked || !!doing}
                    onInstall={() => void act({ act: 'skill-global', target: target.id }, row)}
                    onUpdate={() => target.skill !== null && void act({ act: 'skill', index: target.skill, generation, action: 'update' }, row)}
                    onMenu={(anchor) => target.skill !== null && setMenu({ kind: 'skill', index: target.skill, row, anchor })}
                  />
                </Item>
              );
            })}
            {others.map(({ skill, index }) => {
              const row = `copy:${skill.path}`;
              const doing = busyOn(busy, skill, null);
              return (
                <Item key={skill.path} busy={!!doing} note={noteFor(row)}>
                  <PlaceRow
                    t={t}
                    kind="other"
                    target={null}
                    skill={skill}
                    label={skill.display}
                    owner={[t('agents.place.other')]}
                    carried={carried}
                    busy={doing}
                    locked={skillLocked || !!doing}
                    onInstall={() => {}}
                    onUpdate={() => void act({ act: 'skill', index, generation, action: 'update' }, row)}
                    onMenu={(anchor) => setMenu({ kind: 'skill', index, row, anchor })}
                  />
                </Item>
              );
            })}
            {pending
              .filter((one) => one.action === 'global')
              .map((one) => (
                <Item key={one.path} busy>
                  <PendingRow t={t} kind="global" label={one.display} />
                </Item>
              ))}
            <Item busy={false} note={projectsHeading}>
              <SettingsRow className="agents-subhead" label={t('agents.projects')} hint={t('agents.projectHint')}>
                <SettingsButton data-testid="agents-add-projects" disabled={anyQueue} onClick={() => setProject(true)}>
                  {t('agents.addProjects')}
                </SettingsButton>
              </SettingsRow>
            </Item>
            {projects.length === 0 && !pending.some((one) => one.action === 'project') && <SettingsRow className="agents-place" hint={t('agents.noProjects')} data-testid="agents-no-projects" />}
            {projects.map(({ skill, index }) => {
              const row = `copy:${skill.path}`;
              const doing = busyOn(busy, skill, skill.project?.dir ?? null);
              // Desktop puts a whole copy in a project; a light one (from the command line, or before) says so.
              const owner = [
                ...(skill.form === 'light' ? [t('agents.skill.light')] : []),
                ...(skill.project?.subdir ? [skill.project.subdir] : []),
                ...(skill.links.length ? [t('agents.linkedFrom', { dirs: skill.links.join(t('agents.list')) })] : []),
              ];
              return (
                <Item key={skill.path} busy={!!doing} note={noteFor(row)} data-links={skill.links.join(' ') || undefined}>
                  <PlaceRow
                    t={t}
                    kind="project"
                    target={null}
                    skill={skill}
                    label={skill.project?.display ?? skill.display}
                    owner={owner}
                    carried={carried}
                    busy={doing}
                    locked={skillLocked || !!doing}
                    onInstall={() => {}}
                    onUpdate={() => void act({ act: 'skill', index, generation, action: 'update' }, row)}
                    onMenu={(anchor) => setMenu({ kind: 'skill', index, row, anchor })}
                  />
                </Item>
              );
            })}
            {pending
              .filter((one) => one.action === 'project')
              .map((one) => (
                <Item key={one.path} busy>
                  <PendingRow t={t} kind="project" label={one.display} />
                </Item>
              ))}
          </SettingsGroup>
        </div>
      )}

      {report && (
        <McpGroup
          t={t}
          mcp={report.mcp}
          node={report.node.path}
          windows={windows}
          busy={mcpInstalling}
          locked={skillLocked || mcpInstalling}
          note={noteFor('mcp')}
          onCopy={(format, node) => copied({ act: 'copy', what: 'mcp', format, node }, 'mcp')}
          onInstall={() => void act({ act: 'skill-global', target: 'default' }, 'mcp')}
        />
      )}

      {menu && menuApp && (
        <Menu anchor={menu.anchor} label={t('agents.more', { title: menuApp.title })} onClose={closeMenu}>
          {split(menuApp).rest.map((action) => (
            <MenuItem
              key={action}
              testId={`agent-menu-${action}`}
              label={action === 'guide' ? t('agents.action.guide') : actionWord(t, action)}
              danger={DANGER.has(action)}
              onSelect={() => {
                closeMenu();
                runApp(menuApp, action);
              }}
            />
          ))}
          {(menuApp.plugin.path || menuApp.plugin.legacy?.path) && (
            <>
              {split(menuApp).rest.length > 0 && <div className="oa-menu-rule" role="separator" />}
              <MenuItem
                testId="agent-menu-reveal"
                label={t('agents.reveal')}
                onSelect={() => {
                  closeMenu();
                  void act({ act: 'reveal', what: 'app', id: menuApp.id }, `app:${menuApp.id}`);
                }}
              />
            </>
          )}
        </Menu>
      )}
      {menu && menuSkill && menu.kind === 'skill' && (
        <Menu anchor={menu.anchor} label={t('agents.more', { title: menuSkill.display })} onClose={closeMenu}>
          <MenuItem
            testId="agent-skill-reveal"
            label={t('agents.reveal')}
            onSelect={() => {
              closeMenu();
              void act({ act: 'reveal', what: 'skill', index: menu.index, generation }, menu.row);
            }}
          />
          {menuSkill.state !== 'dev' && (
            <>
              <div className="oa-menu-rule" role="separator" />
              <MenuItem
                testId="agent-skill-remove"
                label={t('agents.action.uninstall')}
                danger
                onSelect={() => {
                  closeMenu();
                  void act({ act: 'skill', index: menu.index, generation, action: 'remove' }, menu.row);
                }}
              />
            </>
          )}
        </Menu>
      )}

      {steps && stepsApp && (
        <StepsDialog
          t={t}
          app={stepsApp}
          guide={steps.guide}
          error={steps.error}
          locked={!!busyApp(busy, stepsApp.id)}
          busy={!!busyApp(busy, stepsApp.id)}
          result={shownSteps ? <ResultNote t={t} result={shownSteps} onCopy={(index) => copyStep(shownSteps, index)} onSignIn={signInFor(shownSteps)} /> : null}
          saved={agents?.zips?.[stepsApp.id] ?? null}
          onPrepare={() => void act({ act: 'run', id: stepsApp.id, action: 'prepare' }, `app:${stepsApp.id}`)}
          onDownload={() => void act({ act: 'zip', id: stepsApp.id }, `app:${stepsApp.id}`)}
          onShowZip={() => void act({ act: 'reveal', what: 'zip', id: stepsApp.id })}
          onCopyPrompt={() => copied({ act: 'copy', what: 'prompt', id: stepsApp.id }, null)}
          onCopy={(index) => copied({ act: 'copy', what: 'guide', id: stepsApp.id, index }, null)}
          onReveal={(index) => void act({ act: 'reveal', what: 'guide', id: stepsApp.id, index })}
          onClose={() => setSteps(null)}
        />
      )}
      {project && (
        <ProjectDialog
          t={t}
          onClose={() => setProject(false)}
          onChoose={(subdir, links) => {
            setProject(false);
            void act({ act: 'skill-project', subdir, links }, 'projects:add');
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          t={t}
          confirm={confirm}
          onClose={() => setAsking(null)}
          onYes={() => {
            const { ticket } = confirm;
            const row = asking?.row ?? null;
            setAsking(null);
            void act({ act: 'confirm', ticket }, row);
          }}
        />
      )}
    </div>
  );
}
