/**
 * What the Shell's controls do: Library API calls and host messages, with
 * their results written to the store and failures shown as toasts.
 */

import { artifactIdOf, type ArtifactDetail, type ArtifactRequest, type ArtifactView, type FrameDeniedReason, type GrantAskEvent, type HostDestination, type ShareView, type ShareRequest, type ShellBoot, type WebShareStatusView } from '@openartifactsai/protocol';
import { errorToast, toast } from '@openartifactsai/ui';
import { ApiError, answerOf, api, errorText, subscribeLibraryEvents } from '../lib/api.ts';
import { folderListHref, openingFolder, readingFolder } from '../home/folder-address.ts';
import { rememberTrash } from '../lib/trash-notice.ts';
import { archiveName, archiveSummary, ARCHIVE_BUFFER, readArchive } from '../lib/archive.ts';
import { bytesText, copyText, fileNameOf } from '../lib/format.ts';
import { t, type MessageKey } from '../lib/i18n.ts';
import { thumbnailProblem, wordsProblem } from '../lib/thumbnail-picture.ts';
import {
  ASK_BESIDE_MIN,
  ASK_CLOSED_KEY,
  afterFrameDenied,
  appendSent,
  askOpensByItself,
  deliveryOf,
  destinationRequest,
  devBoot,
  finishedBoot,
  parseSent,
  pendingBoot,
  sentAfterRequests,
  takenSent,
  type SentMessage,
  problemBoot,
} from './model.ts';
import { applyCloudChange, cloudSentLine, isCloud, latestDetailReader, roleOf } from '../lib/cloud.ts';
import { checkHostAddress, checkName, connectFailure, publishFailure, publishedOf, unpublishFailure, type Failure, type Said } from '../lib/publish.ts';
import { offersWebShare, webShareFailureText, type WebShareFailure } from '../lib/web-share.ts';
import { answerOf as grantAnswerOf, coveredAsks, isRequestAsk, withPending, type GrantAnswer } from './grant.ts';
import { answerRequestAsk } from './sample-permission.ts';
import { installVitals, mark, takePrefetch, type Phase } from './preboot.ts';
import { expectRemoval } from './broker.ts';
import { filesChanged, openExternal, renameInPage, toHost } from './bridge.ts';
import { hostPickThumbnail, hostRename } from './details-host.ts';
import { useShell, type WebShareState } from './store.ts';
import { sharedPlace } from './place.ts';
import { onSampleUsed } from './usage-actions.ts';
import { refreshShares, showSnapshotProgress } from './share-actions.ts';
import { models as modelRoutes, modelsServed, onSiteModelEvent, siteModels, siteModelsLoaded } from '../lib/models-backend.ts';

const notify = (title: string): void => {
  toast.add({ title });
};

const bootOf = (): ShellBoot => {
  const boot = useShell.getState().boot;
  if (!boot) throw new Error('No boot.');
  return boot;
};

/** The Shell's own address for this artifact. */
export function shellLink(fragment = location.hash): string {
  const boot = bootOf();
  const base = boot.typeServer ? location.origin + location.pathname : `${location.origin}/a/${encodeURIComponent(boot.id)}`;
  return base + sharedPlace(boot.type, fragment);
}

/** Records a load phase (`window.__OPEN_ARTIFACTS_VITALS__`). */
export function markPhase(phase: Phase): void {
  installVitals(window);
  mark(window, phase);
}

/**
 * The boot: the one the daemon injected, or, in development (no daemon
 * page), one built from `?id=` through the Library API. An injected
 * `pending` boot draws the Shell at once; its finished boot follows.
 */
export async function loadBoot(): Promise<void> {
  const injected = (window as { __OPEN_ARTIFACTS_BOOT__?: ShellBoot | null }).__OPEN_ARTIFACTS_BOOT__;
  const store = useShell.getState();
  if (injected) {
    store.setBoot(injected);
    if (injected.pending) await finishBoot(injected, false);
    else markPhase('oa:boot');
    return;
  }
  const id = artifactIdOf(new URLSearchParams(location.search).get('id'));
  if (!id) return store.setBoot(null, t('noBoot'));
  try {
    const detail = await api.artifact(id);
    let page: { page: string; page_url: string } | null = null;
    let problem: string | null = null;
    try {
      page = await api.open(id);
    } catch (error) {
      problem = errorText(error);
    }
    store.setBoot(devBoot(detail, page, problem));
    markPhase('oa:boot');
  } catch (error) {
    store.setBoot(null, errorText(error));
  }
}

/** Asks for the finished boot: the request the page's inline script started, else (or when it failed) a new one. */
async function bootFor(pending: ShellBoot, fresh: boolean): Promise<ShellBoot> {
  const prefetch = fresh ? null : takePrefetch(window, pending.id);
  if (prefetch) {
    let response: Response | null = null;
    try {
      response = await prefetch.res;
    } catch {
      // It did not reach the daemon (or timed out): ask again below.
    }
    if (response) return finishedBoot(await answerOf<unknown>(response), pending);
  }
  return finishedBoot(await api.boot(pending.id, { fresh }), pending);
}

/** Replaces a pending boot with the finished one, or with the problem and a way to try again. */
async function finishBoot(pending: ShellBoot, fresh: boolean): Promise<void> {
  try {
    const boot = await bootFor(pending, fresh);
    useShell.getState().setBoot(boot);
    markPhase('oa:boot');
    // The record read while the boot was pending belongs to that boot and is dropped with it (`readDetail`): without
    // this read, the Ask pane says no session owns the artifact until something else changes.
    if (!boot.typeServer) void refreshArtifact();
  } catch (error) {
    useShell.getState().setBoot(problemBoot(pending, t('bootFailed', { error: errorText(error) })), null, true);
  }
}

/** The problem state's Try again: the page's address asked for anew (a type server's own Shell loads again). */
export async function retryBoot(): Promise<void> {
  const boot = useShell.getState().boot;
  if (!boot) return;
  if (boot.typeServer) return location.reload();
  const pending = pendingBoot(boot);
  useShell.getState().setBoot(pending);
  await finishBoot(pending, true);
}

/** One look at a time ({@link checkWritten}). */
let lookingForContent = false;

/**
 * An empty artifact may have been written since (the session it was handed to wrote its first file): asks for the
 * boot again, and the page shows in place of the empty state once there is one. Nothing while it is still empty.
 */
export async function checkWritten(): Promise<void> {
  const boot = useShell.getState().boot;
  if (!boot?.empty || boot.pending || boot.typeServer || lookingForContent) return;
  lookingForContent = true;
  try {
    const next = await api.boot(boot.id);
    const now = useShell.getState().boot;
    if (now?.id === boot.id && now.empty && !now.pending && !next.empty) useShell.getState().setBoot(finishedBoot(next, pendingBoot(boot)));
  } catch {
    // Still the empty state: the next look asks again.
  } finally {
    lookingForContent = false;
  }
}

/**
 * The empty state's Start blank: the type server writes the type's starting files (`artifacts.blank`), then the
 * finished boot is asked for again and the editor opens. Resolves with an error message, or `null`.
 */
export async function startBlank(): Promise<string | null> {
  const boot = useShell.getState().boot;
  if (!boot) return null;
  try {
    await api.blank(boot.id);
  } catch (error) {
    return t('couldNotStartBlank', { error: errorText(error) });
  }
  await retryBoot();
  return null;
}

/** The frame was refused once already and has not shown its page since. */
let deniedAgain = false;

/**
 * The page's server refused the frame (`frame_denied`): its address is stale (the server restarted) or no longer
 * this visitor's. Asks for the address again once; refused again, the problem shows.
 */
export function frameDenied(reason: FrameDeniedReason): void {
  const boot = useShell.getState().boot;
  if (!boot || boot.pending) return;
  if (afterFrameDenied(boot, deniedAgain) === 'problem') {
    useShell.getState().setBoot(problemBoot(boot, t(reason === 'not_granted' ? 'frameNotGranted' : 'frameNotOpen')), null, true);
    return;
  }
  deniedAgain = true;
  void retryBoot();
}

/** The frame's page showed: a later refusal asks for its address again. */
export function frameShown(): void {
  deniedAgain = false;
  markPhase('oa:frame-ready');
}

let titleWrite = 0;
const latestDetail = latestDetailReader<ArtifactDetail>();

async function readDetail(): Promise<ArtifactDetail | null> {
  const { boot, bootGen } = useShell.getState();
  if (!boot) return null;
  const detail = await latestDetail(api.artifact(boot.id), (artifact) => {
    const current = useShell.getState();
    if (bootGen !== current.bootGen || artifact.id !== boot.id) return;
    current.setArtifact(artifact);
    followSent(artifact.requests);
  });
  return bootGen === useShell.getState().bootGen && detail?.id === boot.id ? detail : null;
}

/** Reload the library record and current permissions even when the Share panel is closed. */
export async function refreshArtifact(): Promise<ArtifactDetail | null> {
  return readDetail();
}

/** Loads every artifact for Switch artifact. */
export async function loadLibrary(): Promise<void> {
  // Guests can use the reading view's own tree, but have no personal library.
  const cloud = useShell.getState().boot?.cloud;
  if (cloud && !cloud.user) return;
  try {
    useShell.getState().setLibrary(await api.artifacts());
  } catch {
    if (!useShell.getState().library) useShell.getState().setLibrary([]);
  }
}

/** Pins or unpins the artifact. */
export async function togglePin(): Promise<void> {
  const pinned = !useShell.getState().artifact?.pinned;
  try {
    useShell.getState().mergeArtifact(await api.update({ id: bootOf().id, pinned }));
    notify(t(pinned ? 'pinned' : 'unpinned'));
  } catch (error) {
    notify(t(pinned ? 'couldNotPin' : 'couldNotUnpin', { error: errorText(error) }));
  }
}

/** What Edit details saves: a new title, and a new thumbnail (a JPEG `data:` URL, or `''` for the captured one again). */
export interface DetailsChange {
  title?: string;
  picture?: string;
  /** The picture is made from the person's own image (a file they chose, dropped or pasted). */
  uploaded?: boolean;
}

const WORDS_PROBLEM: Record<ReturnType<typeof wordsProblem>, MessageKey> = {
  sessionExpired: 'detailsSessionExpired',
  refused: 'detailsRefused',
  failed: 'detailsFailed',
};

const THUMBNAIL_PROBLEM: Record<ReturnType<typeof thumbnailProblem>, MessageKey> = {
  unreadable: 'detailsUnreadable',
  noThumbnail: 'detailsNoThumbnail',
  sessionExpired: 'detailsSessionExpired',
  refused: 'detailsRefused',
  thumbnailFailed: 'detailsThumbnailFailed',
};

const statusOf = (error: unknown): number => (error instanceof ApiError ? error.status : 0);

/**
 * Saves a rename from the title menu or Edit details, then the thumbnail, if given. Says what failed in an error
 * toast, and whether the rest was saved before it; `false` when something was not saved.
 */
export async function saveDetails(change: DetailsChange): Promise<boolean> {
  const store = useShell.getState();
  const boot = bootOf();
  let saved = false;
  const failed = (key: MessageKey): false => {
    const problem = t(key);
    errorToast(saved ? t('detailsRestSaved', { problem }) : problem);
    return false;
  };
  // A type server's own Shell has no Library: the page that mounts it keeps the details (`setDetailsHost`).
  const hosted = !!boot.typeServer;
  if (change.title !== undefined) {
    // The document editor checks the lock and acknowledges a saved name. If its name is already right and
    // only the card is wrong, ask the library to reconcile the two instead of requesting a no-op page edit.
    const cardOnly = !hosted && change.title === store.report.title && change.title !== store.artifact?.title;
    if (boot.type === 'docs' && !cardOnly) {
      const state = await renameInPage(change.title);
      if (state !== 'done') return failed(state === 'refused' ? 'detailsRefused' : 'detailsFailed');
    } else {
      // With a library, one request also saves the title in the artifact. Standalone hosts still need the page.
      if (hosted && (boot.type === 'whiteboard' || boot.type === 'motion')) {
        const state = await renameInPage(change.title);
        if (state !== 'done') return failed(state === 'refused' ? 'detailsRefused' : 'detailsFailed');
      }
      const write = ++titleWrite;
      try {
        if (hosted) await hostRename(change.title);
        else {
          const result = await api.update({ id: boot.id, title: change.title });
          if (write !== titleWrite || boot.id !== useShell.getState().boot?.id) return false;
          if (useShell.getState().artifact) store.mergeArtifact({ title: result.title });
          // Supersede reads started before the rename. An export waiting on one follows this fresh decision too.
          void refreshArtifact();
        }
      } catch (error) {
        if (write !== titleWrite) return false;
        if (statusOf(error) === 423) {
          errorToast(t('couldNotRename', { error: errorText(error) }));
          return false;
        }
        return failed(WORDS_PROBLEM[wordsProblem(statusOf(error))]);
      }
    }
    saved = true;
  }
  if (change.picture !== undefined) {
    try {
      if (hosted) await hostPickThumbnail(change.picture || null);
      else {
        const view = await api.pickThumbnail(boot.id, change.picture || null);
        store.mergeArtifact({ ...view, thumbnailPicked: view.thumbnailPicked ?? false });
      }
    } catch (error) {
      return failed(THUMBNAIL_PROBLEM[thumbnailProblem(statusOf(error), !!change.uploaded)]);
    }
  }
  return true;
}

/** Duplicates the artifact and opens the copy. */
export async function duplicate(): Promise<void> {
  try {
    const copy = await api.duplicate(bootOf().id);
    notify(t('duplicated'));
    location.href = `/a/${encodeURIComponent(copy.id)}${location.search}`;
  } catch (error) {
    notify(t('couldNotDuplicate', { error: errorText(error) }));
  }
}

/** Return to the folder that opened this view, even if the artifact was moved or deleted in the meantime. */
export async function returnToLibrary(): Promise<void> {
  const boot = bootOf();
  const from = (boot.cloud && readingFolder(location.pathname, boot.id)) ?? openingFolder(history, boot.id);
  if (from) {
    try {
      const { folders } = await api.folders();
      if (folders.some((folder) => folder.id === from)) {
        location.assign(folderListHref(from, !!boot.cloud));
        return;
      }
    } catch {
      // Access may have changed, or the folders route may not be available.
    }
  }
  location.assign('/');
}

/** Hands the Shell back to the host, or goes back to the library. */
export function closeShell(): void {
  const { host, report } = useShell.getState();
  if (host) {
    // The host removes the Shell without unloading it: ask here (standalone, `beforeunload` asks).
    if (report.leaveLosesWork && !window.confirm(t('leaveLosesWork'))) return;
    toHost({ openArtifacts: 'close' });
  } else void returnToLibrary();
}

/** The host of an embedded Shell handles closing it. In the browser the library can offer Undo. */
export async function deleteArtifact(title: string): Promise<void> {
  const boot = bootOf();
  try {
    const standalone = !useShell.getState().host && window === window.top;
    const request = api.remove(boot.id);
    if (standalone && boot.cloud) expectRemoval(request);
    const { deleted } = await request;
    if (standalone) rememberTrash(deleted, title, boot.cloud?.user?.id ?? null);
    closeShell();
  } catch (error) {
    notify(t('couldNotDelete', { error: errorText(error) }));
  }
}

/** Asks the host to show the owner session. */
export function openSession(): void {
  const owner = useShell.getState().artifact?.owner;
  if (!owner) return;
  toHost({ openArtifacts: 'open_session', session: owner.session, harness: owner.harness });
}

/** Asks the host to start a session with this prompt. */
export function newSession(prompt: string): void {
  toHost({ openArtifacts: 'new_session', prompt, artifact: bootOf().url });
}

/**
 * Sends the export to one of the declared host's destinations: a page request to the owner's agent that names it
 * (the agent exports and hands the file to the host's destination its own way).
 */
export async function sendToDestination(destination: HostDestination, agent: string): Promise<void> {
  const host = useShell.getState().host;
  if (!host?.declared || !host.destinations.some((d) => d.id === destination.id)) return;
  const title = useShell.getState().artifact?.title || bootOf().title;
  try {
    await api.ask({ id: bootOf().id, text: destinationRequest(destination, title), label: t('destinationRequestLabel', { label: destination.label }) });
    notify(t('destinationSent', { label: destination.label, agent }));
  } catch (error) {
    notify(t('notSent', { error: errorText(error) }));
  }
}

/** Copies the Shell's link; says it failed when the clipboard would not take it. */
export async function copyShellLink(fragment?: string): Promise<void> {
  if (await copyText(shellLink(fragment))) notify(t('linkCopied'));
  else errorToast(t('linkNotCopied'));
}

/** Copies the artifact's folder path; says it failed when the clipboard would not take it. */
export async function copyPath(): Promise<void> {
  if (await copyText(bootOf().root)) notify(t('pathCopied'));
  else errorToast(t('pathNotCopied'));
}

// ---- sharing -----------------------------------------------------------------------------------------------------

let shareRead: Promise<boolean> | null = null;

/** Loads the sharing state, or changes it first when `change` is given. Resolves `false` when that failed. */
export function refreshShare(change?: Omit<ShareRequest, 'id'>): Promise<boolean> {
  if (change) return readShare(change);
  // The panel polls every 4 s: while a read is still out, the next one shares it instead of piling up.
  shareRead ??= readShare().finally(() => (shareRead = null));
  return shareRead;
}

async function readShare(change?: Omit<ShareRequest, 'id'>): Promise<boolean> {
  const store = useShell.getState();
  try {
    const boot = bootOf();
    let view: ShareView;
    if (boot.typeServer?.sharePath) {
      const response = await fetch(boot.typeServer.sharePath, change && {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change),
      });
      if (!response.ok) throw new Error((await response.json()).error?.message ?? response.statusText);
      view = await response.json() as ShareView;
    } else {
      view = change ? await api.setShare({ id: boot.id, ...change }) : await api.share(boot.id);
    }
    store.patchShare({ view, error: '', unsupported: false });
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unsupported') store.patchShare({ view: null, unsupported: true, error: '' });
    else if (error instanceof ApiError && error.status === 0) store.patchShare({ error: t('shareNoAnswer') });
    else store.patchShare({ error: t('shareError', { error: errorText(error) }) });
    return false;
  }
}

let copiedTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Copy the address or invitation the person picked. Only a button explicitly offering to start LAN
 * sharing may do that, after the clipboard succeeds.
 */
export async function copyShareLink(which: string, url: string, openNetwork = false): Promise<void> {
  const fragment = location.hash;
  const store = useShell.getState();
  const page = which === 'page' ? '' : sharedPlace(store.boot?.type, fragment);
  if (!(await copyText(url + page))) {
    errorToast(t('linkNotCopied'));
    return;
  }
  store.patchShare({ copied: which });
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    if (useShell.getState().share.copied === which) useShell.getState().patchShare({ copied: null });
  }, 1600);
  if (openNetwork && !(await refreshShare({ lan: true }))) {
    store.patchShare({ copied: null });
    errorToast(useShell.getState().share.error || t('shareNoAnswer'));
  }
}

/**
 * Changes a cloud host's sharing: shown at once ({@link applyCloudChange}), then the host's answer replaces it; when
 * the host refuses, the panel goes back to what it showed and says why.
 */
export async function changeCloudShare(change: Omit<ShareRequest, 'id'>): Promise<boolean> {
  const store = useShell.getState();
  const before = store.share.view;
  const shown = before ? applyCloudChange(before, change) : null;
  if (shown) store.patchShare({ view: shown });
  const ok = await refreshShare(change);
  if (!ok && shown && useShell.getState().share.view === shown) useShell.getState().patchShare({ view: before });
  return ok;
}

/**
 * Check at the start of an export and again at delivery. The boot and panel are only display hints: the user might
 * have changed role while this tab was open, or missed the site's settings event while offline.
 */
export async function cloudMayExport(): Promise<boolean> {
  const { boot, bootGen } = useShell.getState();
  if (!boot?.cloud) return false;
  const detail = await readDetail();
  if (bootGen !== useShell.getState().bootGen) return false;
  if (!detail?.permissions) throw new Error(t('exportCheckFailed'));
  return detail.permissions.export;
}

// ---- publishing to the web ----------------------------------------------------------------------------------------

const said = (what: Said): string => t(what.key, what.vars);

/** An error's `{code, message, status}` (a thrown value that is not an `ApiError` reads as a failure to answer). */
const failureOf = (error: unknown): Failure =>
  error instanceof ApiError ? { code: error.code, message: error.message, status: error.status } : { code: 'error', message: errorText(error), status: 0 };

/** Whether publishing applies: the local daemon's Shell (not a cloud host's, not a type server's own). */
function publishable(): boolean {
  const boot = useShell.getState().boot;
  return !!boot && !isCloud(boot) && !boot.typeServer;
}

let remotesReading = false;
/** Counts connect attempts: a newer one (or Cancel) stops an older one's waiting. */
let connectGen = 0;

/** Loads the sites this computer publishes to (and so whether this artifact is published). */
export async function refreshRemotes(): Promise<void> {
  if (!publishable() || remotesReading) return;
  remotesReading = true;
  try {
    const { remotes, cloud } = await api.remotes();
    useShell.getState().patchPublish({ remotes, cloud, missing: false });
    void refreshDataPublish();
  } catch (error) {
    // An older daemon has no `remotes`: the panel leaves publishing out. Otherwise keep what was shown.
    if (error instanceof ApiError && error.code === 'not_found') useShell.getState().patchPublish({ remotes: [], missing: true });
  } finally {
    remotesReading = false;
  }
}

/** A Data dashboard's live data on its site, for the publish section (nothing for other types or an older daemon). */
export async function refreshDataPublish(): Promise<void> {
  const boot = useShell.getState().boot;
  if (!boot || boot.type !== 'data' || !publishable()) return;
  try {
    useShell.getState().patchPublish({ data: await api.dataPublish(boot.id) });
  } catch {
    useShell.getState().patchPublish({ data: null });
  }
}

/** Confirms (or takes back) that the dashboard's live data is published with it: a person's choice, never an agent's. */
export async function setDataPublish(on: boolean): Promise<void> {
  const store = useShell.getState();
  if (store.publish.busy) return;
  store.patchPublish({ busy: 'data', error: '' });
  try {
    useShell.getState().patchPublish({ data: await api.dataPublish(bootOf().id, { publish: on }) });
  } catch (error) {
    useShell.getState().patchPublish({ error: failureOf(error).message });
  } finally {
    useShell.getState().patchPublish({ busy: null });
  }
}

/** Runs a published dashboard's live queries on this computer now and puts the rows on its site ("Refresh now"). */
export async function refreshDataHere(): Promise<void> {
  const store = useShell.getState();
  if (store.publish.busy) return;
  store.patchPublish({ busy: 'data-refresh', error: '' });
  try {
    useShell.getState().patchPublish({ data: await api.dataPublish(bootOf().id, { refresh: true }) });
  } catch (error) {
    useShell.getState().patchPublish({ error: failureOf(error).message });
  } finally {
    useShell.getState().patchPublish({ busy: null });
  }
}

/** Opens the connect form, filled in when connecting a known site again. */
export function openConnect(prefill?: { host: string; name: string }): void {
  connectGen++;
  useShell.getState().patchPublish({ connect: { step: 'form', host: prefill?.host ?? '', name: prefill?.name ?? '', error: '' } });
}

/** Closes the connect form, or cancels a connect waiting for approval (the daemon stops asking the site). */
export function closeConnect(): void {
  const { connect } = useShell.getState().publish;
  const waiting = connect.step === 'code' ? connect.start.name : connect.step === 'starting' ? connect.name : null;
  connectGen++;
  useShell.getState().patchPublish({ connect: { step: 'closed' } });
  // An older daemon has no such route: its sign-in then runs out by itself, as before.
  if (waiting) void api.connectCancel(waiting).catch(() => undefined);
}

/** The panel closed: a finished or failed connect is not shown again; one waiting for approval goes on. */
export function publishPanelClosed(): void {
  const { connect } = useShell.getState().publish;
  if (connect.step === 'done' || connect.step === 'failed' || connect.step === 'form') useShell.getState().patchPublish({ connect: { step: 'closed' } });
  useShell.getState().patchPublish({ error: '' });
}

/**
 * Connects a site: checks the address and name, starts the daemon's sign-in (`remotes.add`: a code to approve on the
 * site), then waits for the approval (`remotes.add.wait`, 25 s at a time) until it is approved, refused or runs out.
 */
export async function connectSite(rawHost: string, rawName: string): Promise<void> {
  const store = useShell.getState();
  const checked = checkHostAddress(rawHost);
  const name = rawName.trim();
  if (!checked.ok) return store.patchPublish({ connect: { step: 'form', host: rawHost, name: rawName, error: said(checked.reason) } });
  const badName = checkName(name);
  if (badName) return store.patchPublish({ connect: { step: 'form', host: rawHost, name: rawName, error: said(badName) } });
  const host = checked.host;
  const gen = ++connectGen;
  const current = (): boolean => gen === connectGen;
  const fail = (error: unknown): void => {
    if (current()) useShell.getState().patchPublish({ connect: { step: 'failed', host, name, error: said(connectFailure(failureOf(error), host)) } });
  };
  store.patchPublish({ connect: { step: 'starting', host, name } });
  let start;
  try {
    start = await api.connect(name, host);
  } catch (error) {
    return fail(error);
  }
  if (!current()) {
    // Cancelled while the daemon was starting it: nobody waits for this code, so the daemon stops asking.
    if (useShell.getState().publish.connect.step === 'closed') void api.connectCancel(name).catch(() => undefined);
    return;
  }
  useShell.getState().patchPublish({ connect: { step: 'code', start } });
  let misses = 0;
  while (current()) {
    try {
      const out = await api.connectWait(name, 25_000);
      misses = 0;
      if (out.status === 'done') {
        if (!current()) return;
        useShell.getState().patchPublish({ connect: { step: 'done', host, user: out.user.name || out.user.email || out.user.id } });
        await refreshRemotes();
        return;
      }
    } catch (error) {
      // The daemon did not answer (a moment's hiccup): ask again a few times before giving up.
      if (error instanceof ApiError && error.status === 0 && ++misses < 4) {
        await new Promise((done) => setTimeout(done, 2000));
        continue;
      }
      return fail(error);
    }
  }
}

/** Publishes this artifact to a site; the panel then shows its web address. */
export async function publishTo(remote: string): Promise<void> {
  const store = useShell.getState();
  if (store.publish.busy) return;
  const host = store.publish.remotes?.find((r) => r.name === remote)?.host ?? remote;
  store.patchPublish({ busy: `publish:${remote}`, error: '' });
  try {
    // A dashboard with live data: the panel says beside Publish that its data goes too, so Publish confirms it.
    await api.publish(bootOf().id, remote, { data: store.publish.data?.live === true });
    await refreshRemotes();
    void refreshArtifact();
  } catch (error) {
    useShell.getState().patchPublish({ error: said(publishFailure(failureOf(error), host)) });
    void refreshRemotes();
  } finally {
    useShell.getState().patchPublish({ busy: null });
  }
}

/**
 * Turns publishing new artifacts by themselves on or off (a person's choice: the daemon's `cloud.settings`, which no
 * agent tool reaches). Artifacts made before are left as they are.
 */
export async function setAutoPublish(on: boolean): Promise<void> {
  const store = useShell.getState();
  if (store.publish.busy) return;
  store.patchPublish({ busy: 'cloud', error: '' });
  try {
    const { cloud } = await api.cloudSettings({ publish: on ? 'auto' : 'manual' });
    useShell.getState().patchPublish({ cloud });
    await refreshRemotes();
  } catch (error) {
    useShell.getState().patchPublish({ error: said({ key: 'pubCloudSettingsFailed', vars: { error: failureOf(error).message } }) });
  } finally {
    useShell.getState().patchPublish({ busy: null });
  }
}

/** Chooses the site used when none is picked, and for publishing by itself. */
export async function setDefaultSite(name: string): Promise<void> {
  const store = useShell.getState();
  if (store.publish.busy) return;
  store.patchPublish({ busy: 'cloud', error: '' });
  try {
    const { cloud } = await api.cloudSettings({ default: name });
    useShell.getState().patchPublish({ cloud });
    await refreshRemotes();
  } catch (error) {
    useShell.getState().patchPublish({ error: said({ key: 'pubCloudSettingsFailed', vars: { error: failureOf(error).message } }) });
  } finally {
    useShell.getState().patchPublish({ busy: null });
  }
}

/** Takes this artifact off its site (its folder stays, with the site's latest version). */
export async function unpublish(): Promise<void> {
  const store = useShell.getState();
  if (store.publish.busy) return;
  const host = publishedOf(store.publish.remotes, bootOf().id)?.remote.host ?? '';
  store.patchPublish({ busy: 'unpublish', error: '' });
  try {
    await api.unpublish(bootOf().id);
    await refreshRemotes();
    void refreshArtifact();
  } catch (error) {
    useShell.getState().patchPublish({ error: said(unpublishFailure(failureOf(error), host)) });
  } finally {
    useShell.getState().patchPublish({ busy: null });
  }
}

// ---- sharing to the web through the share service ("Anyone with the link") ---------------------------------------

/** An error's fields, with what the daemon sent beside the code (a limit, when to retry). */
const webShareFailureOf = (error: unknown): WebShareFailure =>
  error instanceof ApiError
    ? { code: error.code, message: error.message, status: error.status, ...(error.current ? { current: error.current } : {}) }
    : { code: 'error', message: errorText(error), status: 0 };

/** A failure as the sentence the section shows. */
const webShareSaid = (error: unknown): string => webShareFailureText(webShareFailureOf(error), useShell.getState().webShare.account?.endpoint ?? '', said);

let webShareRead: Promise<void> | null = null;
/** Counts sign-ins from the panel: a newer one (or Cancel) stops an older one's waiting. */
let webSignInGen = 0;

/** Reads the account and this artifact's share (the panel polls it while open: progress, "behind", a share ended). */
export function refreshWebShare(): Promise<void> {
  if (!offersWebShare(useShell.getState().boot)) return Promise.resolve();
  webShareRead ??= readWebShare().finally(() => (webShareRead = null));
  return webShareRead;
}

async function readWebShare(): Promise<void> {
  try {
    const id = bootOf().id;
    const [account, status] = await Promise.all([api.webShareAccount(), api.webShareStatus(id)]);
    useShell.getState().patchWebShare({ account, status });
  } catch {
    // Kept as shown: the next poll tries again.
  }
}

/** Asks the service how the share stands (stopped elsewhere, taken down): once when the panel opens on a shared artifact. */
export async function checkWebShare(): Promise<void> {
  const { webShare, boot } = useShell.getState();
  if (!offersWebShare(boot) || !webShare.status?.share || !webShare.account?.signedIn || webShare.busy) return;
  try {
    useShell.getState().patchWebShare({ status: await api.webShareRefresh(bootOf().id) });
  } catch {
    // Offline or signed out: the link shows as it was; an action says why it failed.
  }
}

/**
 * Signs this computer in to the share service: the daemon starts the device sign-in (a code to approve), the
 * approval page opens in the browser, and the panel waits for the approval (25 s at a time) until it is approved,
 * refused or runs out.
 */
export async function signInWebShare(): Promise<void> {
  const gen = ++webSignInGen;
  const current = (): boolean => gen === webSignInGen;
  const fail = (error: unknown): void => {
    if (current()) useShell.getState().patchWebShare({ signIn: { step: 'failed', error: webShareSaid(error) } });
  };
  useShell.getState().patchWebShare({ signIn: { step: 'starting' }, error: '' });
  let start;
  try {
    start = await api.webShareSignIn();
  } catch (error) {
    return fail(error);
  }
  if (!current()) {
    void api.webShareSignInCancel().catch(() => undefined);
    return;
  }
  useShell.getState().patchWebShare({ signIn: { step: 'code', start } });
  openExternal(start.verification_uri_complete);
  let misses = 0;
  while (current()) {
    try {
      const out = await api.webShareSignInWait(25_000);
      misses = 0;
      if (out.status === 'done') {
        if (!current()) return;
        useShell.getState().patchWebShare({ signIn: { step: 'idle' } });
        await refreshWebShare();
        return;
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 0 && ++misses < 4) {
        await new Promise((done) => setTimeout(done, 2000));
        continue;
      }
      return fail(error);
    }
  }
}

/** Cancels a sign-in waiting for approval, or closes a failed one. */
export function cancelWebShareSignIn(): void {
  const waiting = useShell.getState().webShare.signIn.step;
  webSignInGen++;
  useShell.getState().patchWebShare({ signIn: { step: 'idle' } });
  if (waiting === 'code' || waiting === 'starting') void api.webShareSignInCancel().catch(() => undefined);
}

/** Opens the confirmation before a first share: what goes, what stays here, and whether it can go. */
export async function openWebShareConfirm(): Promise<void> {
  const store = useShell.getState();
  store.patchWebShare({ confirm: { step: 'loading' }, error: '' });
  try {
    const facts = await api.webShareFacts(bootOf().id);
    if (useShell.getState().webShare.confirm.step === 'loading') useShell.getState().patchWebShare({ confirm: { step: 'open', facts } });
  } catch (error) {
    useShell.getState().patchWebShare({ confirm: { step: 'closed' }, error: webShareSaid(error) });
    if (error instanceof ApiError && error.code === 'unauthorized') void refreshWebShare();
  }
}

export function closeWebShareConfirm(): void {
  useShell.getState().patchWebShare({ confirm: { step: 'closed' } });
}

/** Runs one change of the share; the answer (the share's status) replaces what is shown. */
async function webShareRun(busy: NonNullable<WebShareState['busy']>, run: (id: string) => Promise<WebShareStatusView>): Promise<boolean> {
  const store = useShell.getState();
  if (store.webShare.busy) return false;
  store.patchWebShare({ busy, error: '' });
  try {
    const status = await run(bootOf().id);
    useShell.getState().patchWebShare({ status });
    void refreshArtifact();
    return true;
  } catch (error) {
    useShell.getState().patchWebShare({ error: webShareSaid(error) });
    // Signed out at the service, or the share ended there: show it as it is now.
    void refreshWebShare();
    return false;
  } finally {
    useShell.getState().patchWebShare({ busy: null });
  }
}

/** Shares it to the web (the person said yes in the confirmation). */
export async function startWebShare(allowCopy: boolean): Promise<void> {
  useShell.getState().patchWebShare({ confirm: { step: 'closed' } });
  await webShareRun('start', (id) => api.webShareStart(id, allowCopy));
}

/** Sends what changed now. */
export function updateWebShare(): Promise<boolean> {
  return webShareRun('update', (id) => api.webShareUpdate(id));
}

/** Stops sharing: the link stops working for everyone. */
export function stopWebShare(): Promise<boolean> {
  return webShareRun('stop', (id) => api.webShareStop(id));
}

/** Updates by itself, or the copy button. */
export function setWebShareSetting(patch: { auto?: boolean; allow_copy?: boolean }): Promise<boolean> {
  return webShareRun('settings', (id) => api.webShareSettings(id, patch));
}

/** Signs this computer out of the share service (its shares stay up). */
export async function signOutWebShare(): Promise<void> {
  const store = useShell.getState();
  if (store.webShare.busy) return;
  store.patchWebShare({ busy: 'signout', error: '' });
  try {
    await api.webShareSignOut();
  } catch (error) {
    useShell.getState().patchWebShare({ error: webShareSaid(error) });
  } finally {
    useShell.getState().patchWebShare({ busy: null });
    await refreshWebShare();
  }
}

/** The panel closed: a failed sign-in and the confirmation are not shown again; an upload or a sign-in waiting goes on. */
export function webSharePanelClosed(): void {
  const { signIn } = useShell.getState().webShare;
  useShell.getState().patchWebShare({ confirm: { step: 'closed' }, error: '', ...(signIn.step === 'failed' ? { signIn: { step: 'idle' } } : {}) });
}

// ---- the folder as a zip ------------------------------------------------------------------------------------------

let zipping = false;

/** The archive was refused for a reason the person can act on (too large, a type that has none, the site's rule). */
class ArchiveRefused extends Error {}

/**
 * Downloads the artifact's folder as a zip (the Export tab's last row): a
 * `HEAD` first, so a folder that will not zip (too large, or a type that
 * cannot) says so here instead of in the browser's download list; then a
 * plain link for large folders, with progress and cancellation while a
 * bounded design system archive is being prepared.
 */
export async function downloadArchive(): Promise<void> {
  if (zipping) return;
  zipping = true;
  const boot = bootOf();
  const url = api.archiveUrl(boot.id);
  const control = new AbortController();
  const signal = control.signal;
  const progress = boot.type === 'design-system' ? toast.add({
    title: t('archivePreparing'), timeout: 0,
    actionProps: { children: t('archiveCancel'), onClick: () => control.abort() },
  }) : null;
  try {
    let head: Response;
    try {
      head = await fetch(url, { method: 'HEAD', cache: 'no-store', signal });
    } catch (error) {
      throw new Error(t('archiveFailed', { error: errorText(error) }));
    }
    if (!head.ok) {
      if (head.status === 413) throw new ArchiveRefused(t('archiveTooLarge'));
      if (head.status === 409) throw new ArchiveRefused(t('archiveUnsupported', { type: boot.typeTitle }));
      // A HEAD has no body: the site's refusal (a plugin's sentence) is read from a GET, refused just as early.
      if (head.status === 403) {
        const refusal = await fetch(url, { cache: 'no-store', signal }).then((response) => response.json() as Promise<{ message?: unknown }>).catch(() => null);
        if (typeof refusal?.message === 'string' && refusal.message) throw new ArchiveRefused(refusal.message);
      }
      throw new Error(t('archiveFailed', { error: `HTTP ${head.status}` }));
    }
    const name = archiveName(fileNameOf(head.headers.get('Content-Disposition')));
    const estimate = progress ? archiveSummary(head.headers) : null;
    let blob: Blob | undefined;
    let count: number | undefined;
    let omitted = estimate?.omitted ?? 0;
    if (progress && estimate && estimate.bound <= ARCHIVE_BUFFER) {
      const answer = await fetch(url, { cache: 'no-store', signal });
      if (!answer.ok) throw new Error(t('archiveFailed', { error: `HTTP ${answer.status}` }));
      const latest = archiveSummary(answer.headers) ?? estimate;
      let next = 0;
      const result = await readArchive(answer, (bytes) => {
        const now = performance.now();
        if (now < next) return;
        next = now + 150;
        toast.update(progress, { title: t('archiveReceiving', { size: bytesText(bytes) }) });
      });
      if (!result) throw new Error(t('archiveIncomplete'));
      count = result.files;
      omitted = latest.omitted + Math.max(0, latest.files - result.files);
      blob = result.blob;
    }
    signal.throwIfAborted();
    const link = document.createElement('a');
    const href = blob ? URL.createObjectURL(blob) : url;
    link.href = href;
    link.download = blob ? name : '';
    link.style.display = 'none';
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      if (blob) setTimeout(() => URL.revokeObjectURL(href), 60_000);
    }
    const description = [
      count === undefined ? '' : t('archiveFiles', { count }),
      omitted ? t('archiveOmitted', { count: omitted }) : t('archiveHint'),
    ].filter(Boolean).join(' ');
    toast.add({ title: t('archiveStarted', { name }), description, ...(omitted ? { type: 'warning', timeout: 0 } : {}) });
  } catch (error) {
    if (signal.aborted) return notify(t('archiveCancelled'));
    // A refusal says why and what to do instead; anything else is a download that broke.
    if (error instanceof ArchiveRefused) notify(error.message);
    else toast.add({ title: errorText(error), type: 'error' });
  } finally {
    if (progress) toast.close(progress);
    zipping = false;
  }
}

// ---- asking the agent ----------------------------------------------------------------------------------------------

const sentKey = (): string => `open-artifacts-ask-${bootOf().id}`;

/** Restores the messages sent from this tab. */
export function restoreSent(): void {
  try {
    useShell.getState().setSent(parseSent(sessionStorage.getItem(sentKey())));
  } catch {
    // No session storage: start empty.
  }
}

/** Keeps this tab's sent messages as `next`, here and in session storage; nothing when `next` is the list it has. */
function keepSent(next: SentMessage[]): void {
  const store = useShell.getState();
  if (next === store.sent) return;
  store.setSent(next);
  try {
    sessionStorage.setItem(sentKey(), JSON.stringify(next));
  } catch {
    // Not kept across reloads; fine.
  }
}

/** Marks this tab's waiting messages delivered: those the host does not follow by id. */
function markSentTaken(): void {
  keepSent(takenSent(useShell.getState().sent));
}

/** Shows each sent message as the host says its request stands, by its id (with any agent reply). */
function followSent(
  requests: ReadonlyArray<Pick<ArtifactRequest, 'id' | 'state'> & Partial<Pick<ArtifactRequest, 'kind' | 'at' | 'text' | 'reply' | 'repliedAt'>>> | undefined,
): void {
  if (requests?.length) keepSent(sentAfterRequests(useShell.getState().sent, requests));
}

/** What goes with a message besides its words: the images the daemon kept for it, and their names for the pane's log. */
export interface SentImages {
  ids: string[];
  names: string[];
}

/** Sends a message to the owner agent, with any `images` the person added. Resolves `true` when it was sent. */
export async function ask(text: string, agent: string, images?: SentImages): Promise<boolean> {
  const body = text.trim();
  if (!body) return false;
  const store = useShell.getState();
  store.setAskStatus(t('sending'));
  try {
    const out = await api.ask({ id: bootOf().id, text: body, ...(images?.ids.length ? { attachments: images.ids } : {}) });
    const delivery = deliveryOf(out.via, out.status);
    const sent = appendSent(useShell.getState().sent, { text: body, at: new Date().toISOString(), delivery, ...(out.id ? { id: out.id } : {}), ...(images?.names.length ? { images: images.names } : {}) });
    store.setSent(sent);
    try {
      sessionStorage.setItem(sentKey(), JSON.stringify(sent));
    } catch {
      // Not kept across reloads; fine.
    }
    // A cloud host says whether the owner's computer has it now; the words follow what the pane knew of the agent.
    const state = useShell.getState();
    const cloudAgent = state.boot?.cloud ? (state.artifact?.agent ?? state.boot.cloud.agent) : undefined;
    if (cloudAgent && delivery !== 'failed') {
      const said = cloudSentLine(out.status, cloudAgent);
      store.setAskStatus(t(said.key, said.vars));
    } else {
      const wakes = out.nudged === true || state.artifact?.owner?.wakes === true;
      store.setAskStatus(
        delivery === 'inbox'
          ? wakes
            ? t('sent')
            : t('sentInbox', { agent })
          : delivery === 'drafted'
            ? t('sentDrafted', { agent })
            : delivery === 'delivered'
              ? t('sent')
              : t('notDelivered'),
      );
    }
    toHost({ openArtifacts: 'comment_summon', text: body });
    return true;
  } catch (error) {
    store.setAskStatus(t('notSent', { error: errorText(error) }));
    return false;
  }
}

// ---- handing the artifact to an agent ------------------------------------------------------------------------------

/**
 * Who the person hands the artifact to: a session online now, or a connected app that starts a new session, on the
 * `model` and reasoning `effort` they picked where the app lists its models.
 */
export type HandOverTo = { session: string; label: string } | { adapter: string; label: string; model?: string; effort?: string };

/** The request that waits after a hand-over failed past it: the next try does not send it a second time. */
let waitingRequest: string | null = null;

/** The artifact after a hand-over: its owner shows at once, and the rest of its record is read again. */
function owned(artifact: ArtifactView): void {
  useShell.getState().mergeArtifact(artifact);
  void refreshArtifact();
}

/** Keeps a request the person handed over with the artifact in the pane's log. */
function logHandOver(shown: string, delivery: SentMessage['delivery'], id?: string, images?: SentImages): void {
  keepSent(appendSent(useShell.getState().sent, { text: shown, at: new Date().toISOString(), delivery, ...(id ? { id } : {}), ...(images?.names.length ? { images: images.names } : {}) }));
}

/**
 * Hands the artifact to `to`: a session (`artifacts.assign`: one online now, or one the daemon wakes) or an app that
 * starts a new session for it (`artifacts.start`). `text` reaches the session with the artifact (an empty artifact's
 * request and take-over prompt): for a session it is sent first, so it waits for the artifact and is delivered as the
 * session gets it; a new session starts with it. `shown` is what the pane's log says was sent. `move`: the artifact has
 * an owner session and leaves it; it moves first, so what is written goes to the session picked, not the one it
 * leaves. `images` go with `text` (the person's words). The pane then shows the new owner, beside the page where there
 * is room. Resolves an error to show, or `null`.
 */
export async function handOver(to: HandOverTo, text: string | null, shown?: string, move = false, images?: SentImages): Promise<string | null> {
  const store = useShell.getState();
  const { id, prompt } = bootOf();
  const body = text?.trim() || null;
  const attachments = body && images?.ids.length ? images.ids : undefined;
  // The agent needs the prompt too, but the Ask history shows only what the person wrote.
  const send = (text: string) => api.ask({ id, text, ...(prompt && { userText: text === prompt ? '' : shown }), ...(attachments ? { attachments } : {}) });
  try {
    if ('adapter' in to) {
      const out = await api.start(id, to.adapter, body ?? undefined, { model: to.model, effort: to.effort, move, ...(attachments ? { attachments } : {}) });
      if (body) logHandOver(shown || body, 'delivered', undefined, images);
      owned(out.artifact);
      store.setAskStatus(t(out.session ? 'startedSession' : 'startedSessionAdopts', { app: to.label }));
    } else if (move) {
      const out = await api.assign(id, to.session, true);
      owned(out.artifact);
      store.setAskStatus(t('movedTo', { session: to.label }));
      if (body) {
        try {
          const sent = await send(body);
          logHandOver(shown || body, deliveryOf(sent.via, sent.status), sent.id, images);
        } catch (error) {
          // It moved; what was written did not go: the box keeps it, to send to the new owner.
          return t('notSent', { error: errorText(error) });
        }
      }
    } else {
      if (body && waitingRequest !== body) {
        const sent = await send(body);
        waitingRequest = body;
        logHandOver(shown || body, deliveryOf(sent.via, sent.status), sent.id, images);
      }
      const out = await api.assign(id, to.session);
      waitingRequest = null;
      owned(out.artifact);
      store.setAskStatus(t('assigned', { session: to.label }));
    }
  } catch (error) {
    return t('adapter' in to ? 'couldNotStart' : 'couldNotAssign', { app: to.label, error: errorText(error) });
  }
  if (!useShell.getState().barHidden && !useShell.getState().boot?.hideAsk && window.innerWidth >= ASK_BESIDE_MIN) useShell.getState().setAskOpen(true);
  return null;
}

/**
 * The person opens or closes the Ask pane. Closing it on an empty artifact no session owns, where it opens by itself,
 * is remembered: it stays closed on the next one too, until they open it on one again.
 */
export function showAsk(open: boolean): void {
  const state = useShell.getState();
  if (open && state.boot?.hideAsk) return;
  state.setAskOpen(open, { byPerson: true });
  const boot = state.boot;
  if (!boot?.empty || state.artifact?.owner || boot.cloud || boot.typeServer) return;
  try {
    if (open) localStorage.removeItem(ASK_CLOSED_KEY);
    else localStorage.setItem(ASK_CLOSED_KEY, '1');
  } catch {
    // No storage: the choice lasts this page.
  }
}

/** The Ask pane as the Shell starts (`barHidden`: it shows no bar): open by itself where {@link askOpensByItself} says. */
export function openAskByItself(barHidden: boolean): void {
  const state = useShell.getState();
  if (!state.boot || state.boot.hideAsk) return;
  let closed = false;
  try {
    closed = localStorage.getItem(ASK_CLOSED_KEY) === '1';
  } catch {
    // No storage: as if never closed.
  }
  if (askOpensByItself(state.boot, { width: window.innerWidth, barHidden, closed })) state.setAskOpen(true);
}

// ---- the consent dialog --------------------------------------------------------------------------------------------

/**
 * The person's answer to the dialog's ask (`grants.answer`): allowed with a source in a tier, or not. The other asks
 * of the artifact waiting behind it that the answer covers ({@link coveredAsks}) get the same answer, so they do not
 * open one after the other. Resolves an error to show in the dialog, or `null` once it is answered (or the daemon no
 * longer has the ask: it was answered elsewhere or dropped).
 */
export async function answerGrant(ask: GrantAskEvent, answer: GrantAnswer): Promise<string | null> {
  // A page's permissions.request("sample"): no call waits on it, the Shell records the answer itself.
  if (isRequestAsk(ask)) return answerRequestAsk(ask, answer);
  const body = grantAnswerOf(ask, answer);
  const covered = coveredAsks(useShell.getState().grantAsks, ask, body);
  try {
    await modelRoutes.grantsAnswer(body);
  } catch (error) {
    if (!(error instanceof ApiError && error.code === 'not_found')) return t('grantCouldNotAnswer', { error: errorText(error) });
  }
  useShell.getState().removeGrantAsks([ask.ask, ...covered.map((other) => other.ask)]);
  // Asks the daemon already settled with the first answer refuse this one: nothing to say.
  for (const other of covered) void modelRoutes.grantsAnswer(grantAnswerOf(other, answer)).catch(() => undefined);
  return null;
}

// ---- live updates --------------------------------------------------------------------------------------------------

/** Follows `/api/open-artifacts.events`: refreshes the artifact, forgets the library, passes file changes to the page. */
export function startEvents(): () => void {
  const refreshSite = (): void => {
    if (useShell.getState().boot?.cloud) void refreshArtifact();
  };
  const visible = (): void => { if (!document.hidden) refreshSite(); };
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('online', refreshSite);
  const stop = subscribeLibraryEvents((event) => {
    const boot = useShell.getState().boot;
    if (!boot) return;
    switch (event.type) {
      case 'artifacts/changed':
        useShell.getState().setLibrary(null);
        if (event.id !== boot.id) return;
        void refreshArtifact();
        // Handed to a session and written since: the page takes the empty state's place.
        void checkWritten();
        // Published or unpublished (here, from the command line, or the site removed it).
        void refreshRemotes();
        // Shared to the web or stopped (here or from the command line).
        if (useShell.getState().webShare.status) void refreshWebShare();
        // The Share tab's site cards, while they show.
        if (useShell.getState().shareOpen && useShell.getState().sharing.view) void refreshShares();
        // A static entry's files changed: the page applies them itself or the frame loads again.
        if (event.paths?.length && boot.pageKind === 'static') filesChanged(event.paths);
        break;
      case 'harness/changed':
        void refreshArtifact();
        break;
      case 'wake/state':
        if (event.artifactId !== boot.id) return;
        // The owner session took what waited for it: what this tab sent is no longer waiting.
        if (event.via === 'taken') markSentTaken();
        void refreshArtifact();
        break;
      case 'request/state':
        // Where one request stands now, by its id: the message this tab sent with that id says the same.
        if (event.artifactId === boot.id) followSent([event]);
        break;
      case 'grant/ask':
        // The store keeps only this artifact's (the dialog opens for it).
        useShell.getState().addGrantAsk(event);
        break;
      case 'grant/answered':
        // Answered in another tab, or dropped: its dialog closes here.
        useShell.getState().removeGrantAsks([event.ask]);
        break;
      case 'sample/used':
        // The AI mark's numbers, the notice of a page that started unasked, the panel read again (`usage-actions.ts`).
        onSampleUsed(event);
        break;
      case 'webshare/progress': {
        // An upload to the share service: the section shows how far it is, open or not (and after it opens again).
        if (event.id !== boot.id) return;
        const status = useShell.getState().webShare.status;
        if (status) useShell.getState().patchWebShare({ status: { ...status, progress: event.progress } });
        // The site card that shows the snapshot.
        showSnapshotProgress(event.progress);
        if (event.progress.phase === 'done' || event.progress.phase === 'failed') {
          void refreshWebShare();
          void refreshShares();
        }
        break;
      }
      case 'webshare/account':
        // Signed in or out (here, in another tab, or from the command line).
        void refreshWebShare();
        void refreshShares();
        break;
      default:
        break;
    }
  }, { onOpen: refreshSite });
  // On a site, this browser's own calls (`lib/models-backend.ts`): the same three events, from this window.
  const stopSite = onSiteModelEvent((event) => {
    if (event.type === 'grant/ask') useShell.getState().addGrantAsk(event);
    else if (event.type === 'grant/answered') useShell.getState().removeGrantAsks([event.ask]);
    else if (event.type === 'sample/used') onSampleUsed(event);
  });
  void loadPendingAsks();
  return () => {
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('online', refreshSite);
    stop();
    stopSite();
  };
}

/**
 * Opens the dialog for a question that went out before this Shell listened (`grants.list`'s `pending`): the stream
 * this tab shares with the others does not replay it.
 */
async function loadPendingAsks(): Promise<void> {
  const boot = useShell.getState().boot;
  // No model service behind this Shell (a type server's own, a site with `sample` off): nothing to ask.
  if (!boot || !modelsServed(boot)) return;
  // A site's questions are this window's own: none waits before its gateway loads.
  if (siteModels() && !siteModelsLoaded()) return;
  try {
    const { pending } = await modelRoutes.grantsList(boot.id);
    useShell.setState((state) => {
      const grantAsks = withPending(state.grantAsks, pending, boot.id);
      return grantAsks === state.grantAsks ? {} : { grantAsks };
    });
  } catch {
    // No model service (an older daemon, a cloud host): nothing waits.
  }
}
