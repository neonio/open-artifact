/**
 * A folder of this computer's library and its sharing, as logic with no DOM: which sites a folder's sharing has a card
 * for and how each card stands, what is behind and why something did not go (in the page's words), the account's share
 * places, a live folder's access choices, what an artifact's menu offers inside a shared folder (its home page, leaving
 * it out of a share), the shares that wait to be sent, and the words of a move that joins or leaves a shared folder.
 * The rules of which share takes what are the protocol's (`folder-shares.ts`), not repeated here. It runs under
 * `node --test`.
 */
import {
  accessStanding,
  folderSharedWithin,
  folderSyncModesOf,
  LOCAL_SITE,
  roleStanding,
  type FolderGeneralAccess,
  type FolderMovePreview,
  type FolderShareEnded,
  type FolderShareFacts,
  type FolderShareProgress,
  type FolderShareRequest,
  type FolderShareStatus,
  type FolderShareView,
  type FolderSiteShare,
  type FolderSource,
  type OptionStanding,
  type ShareRole,
  type SitesView,
  type SiteView,
} from '@openartifactsai/protocol';
import { projectName } from './filters.ts';
import type { Key, Translate } from './i18n.ts';
import type { PageArtifact, PageFolder } from './library/routes.ts';

/**
 * Whether the folders are this computer's own library: its folders say what they do with their source's new artifacts
 * (`follow`, always there), a site's never do.
 */
export const isLocalLibrary = (folders: readonly Pick<PageFolder, 'follow'>[]): boolean => folders.some((f) => f.follow !== undefined);

// ---- the sites ---------------------------------------------------------------------------------------------------------

/** Whether a site takes library folders, one way or the other. */
export const takesFolders = (site: Pick<SiteView, 'caps'>): boolean => folderSyncModesOf(site.caps).length > 0;

/**
 * The sites a folder's sharing has a card for, in the sites' fixed order (this network shares no folder): each site
 * turned on that takes folders, and any site the folder is shared on or whose share ended, whatever it offers now.
 */
export function folderSiteCards(view: Pick<SitesView, 'sites'>, folder: Pick<PageFolder, 'shares' | 'ended'>): SiteView[] {
  const kept = new Set([...Object.keys(folder.shares ?? {}), ...Object.keys(folder.ended ?? {})]);
  return view.sites.filter((site) => site.id !== LOCAL_SITE && (kept.has(site.id) || (site.enabled && site.state !== 'unsupported' && takesFolders(site))));
}

// ---- a card ------------------------------------------------------------------------------------------------------------

/** How a folder's card on one site stands. */
export type ShareCardState =
  | { kind: 'off' }
  | { kind: 'ended'; ended: FolderShareEnded }
  | { kind: 'working'; progress: FolderShareProgress; share: FolderSiteShare | null }
  | {
      kind: 'on';
      share: FolderSiteShare;
      /** What people see there is older than the folder here ({@link FolderSiteShare.behind}). */
      behind: boolean;
      /** What is behind: the folder itself, and how many artifacts have a newer revision here. */
      behindBy: { list: boolean; members: number } | null;
      /** Artifacts the share takes that are not on the site yet. */
      unsent: number;
      /** Artifacts and subfolders left out of it. */
      excluded: string[];
      /** The last send left something out, or did not finish. */
      failed: FolderShareProgress | null;
    };

const running = (progress: FolderShareProgress | null | undefined): progress is FolderShareProgress => !!progress && (progress.phase === 'uploading' || progress.phase === 'listing');

/** Whether a send's progress says something did not go: it failed, or it finished with artifacts left out. */
const failedIn = (progress: FolderShareProgress | null | undefined): FolderShareProgress | null =>
  progress && (progress.phase === 'failed' || (progress.phase === 'done' && Array.isArray(progress.failures) && progress.failures.length > 0)) ? progress : null;

/**
 * A card's state, from the folder as the page has it and the progress of a send (the latest of the daemon's answer and
 * its events): a send under way, shared (with what is behind, what waits and what is left out), ended by the site, or
 * not shared.
 */
export function shareCardState(folder: Pick<PageFolder, 'shares' | 'ended'>, site: string, progress: FolderShareProgress | null | undefined): ShareCardState {
  const share = folder.shares?.[site] ?? null;
  if (running(progress)) return { kind: 'working', progress, share };
  if (!share) {
    const ended = folder.ended?.[site];
    return ended ? { kind: 'ended', ended } : { kind: 'off' };
  }
  const behind = share.behind === true;
  const by = share.behindBy;
  return {
    kind: 'on',
    share,
    behind,
    behindBy: behind && by ? { list: by.list === true, members: Array.isArray(by.members) ? by.members.length : 0 } : null,
    unsent: typeof share.unsent === 'number' && share.unsent > 0 ? share.unsent : 0,
    excluded: Array.isArray(share.excluded) ? share.excluded : [],
    failed: failedIn(progress),
  };
}

/** The progress a status answer and the events say for each site, the newest of the two kept. */
export function newerProgress(a: FolderShareProgress | undefined, b: FolderShareProgress | undefined): FolderShareProgress | undefined {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b.at) >= Date.parse(a.at) ? b : a;
}

/** What is behind, in words ("the folder itself and new revisions of 2 artifacts"); '' when it is not said. */
export function behindText(t: Translate, by: { list: boolean; members: number } | null): string {
  if (!by) return '';
  const parts = [by.list ? t('fs.behindList') : '', by.members === 1 ? t('fs.behindOne') : by.members > 1 ? t('fs.behindMany', { count: String(by.members) }) : ''].filter(Boolean);
  return parts.length ? t('fs.behindWhat', { what: parts.join(t('fs.and')) }) : '';
}

/** The page's words for why something is left out of a folder's share, by the daemon's code. */
const REASONS: Record<string, Key> = {
  excluded: 'fs.reason.excluded',
  missing: 'fs.reason.missing',
  conflict: 'fs.reason.conflict',
  quota_exceeded: 'fs.reason.quota',
  upgrade_required: 'fs.reason.upgrade',
  unsupported_type: 'fs.reason.unsupportedType',
  unsupported: 'fs.reason.unsupported',
  too_large: 'fs.reason.tooLarge',
  viewer_too_new: 'fs.reason.viewerTooNew',
  connect_failed: 'fs.reason.connectFailed',
};

/** Why something is left out, in the page's words; the daemon's own sentence for a code the page has no words for. */
export function leftOutReason(t: Translate, code: string, message: string): string {
  const key = REASONS[code];
  return key ? t(key) : message || code;
}

/** Each artifact a send could not take, with why; or the send's one failure when it names none. */
export function failureLines(t: Translate, progress: Pick<FolderShareProgress, 'failures' | 'error' | 'code'> | null, titleOf: (id: string) => string): Array<{ artifact: string; title: string; why: string }> {
  if (!progress) return [];
  const failures = Array.isArray(progress.failures) ? progress.failures : [];
  if (failures.length) return failures.map((failure) => ({ artifact: failure.artifact, title: failure.title ?? titleOf(failure.artifact), why: leftOutReason(t, failure.code ?? '', failure.message) }));
  return progress.error ? [{ artifact: '', title: '', why: progress.error }] : [];
}

/** The account's share places a send would use: whether it fits, and how many would be left after. */
export function placesOf(facts: Pick<FolderShareFacts, 'places'>): { needed: number; left: number | null; fits: boolean; after: number | null } | null {
  if (!facts.places) return null;
  const { needed, left } = facts.places;
  if (left === null) return { needed, left, fits: true, after: null };
  return { needed, left, fits: needed <= left, after: Math.max(0, left - needed) };
}

/** The bytes the uploads of a share send, all together. */
export const uploadBytes = (facts: Pick<FolderShareFacts, 'uploads'>): number => facts.uploads.reduce((sum, upload) => sum + (Number.isFinite(upload.bytes) ? upload.bytes : 0), 0);

/** A size in the page's language: bytes, KB, MB or GB, one decimal under ten. */
export function sizeText(bytes: number, lang: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = { maximumFractionDigits: unit === 0 || value >= 10 ? 0 : 1 };
  let format: Intl.NumberFormat;
  try {
    format = new Intl.NumberFormat(lang, digits);
  } catch {
    format = new Intl.NumberFormat('en', digits);
  }
  return `${format.format(value)} ${units[unit]}`;
}

// ---- a live folder's sharing ---------------------------------------------------------------------------------------------

/** An option of a live folder's sharing on a site: offered, or why not (`upgrade`, `upcoming`). */
export interface LiveChoice<T extends string> {
  value: T;
  standing: OptionStanding;
}

const shown = (choice: LiveChoice<string>) => choice.standing === 'available' || choice.standing === 'upgrade' || choice.standing === 'upcoming';

/** The general access a live folder can have on the site (a folder is never public), each with its standing. */
export function liveAccessChoices(site: Pick<SiteView, 'caps'>): LiveChoice<FolderGeneralAccess>[] {
  return (['restricted', 'link'] as const).map((value) => ({ value, standing: accessStanding(site.caps, 'live', value) })).filter(shown);
}

/** The roles a live folder's link can give on the site, each with its standing. */
export function liveRoleChoices(site: Pick<SiteView, 'caps'>): LiveChoice<ShareRole>[] {
  return (['viewer', 'commenter', 'editor'] as const).map((value) => ({ value, standing: roleStanding(site.caps, 'live', value) })).filter(shown);
}

/** The words for a general access: `link` reads "Anyone signed in with the link" where a folder's link needs a person signed in. */
export function accessKey(access: FolderGeneralAccess, site: Pick<SiteView, 'caps'>): Key {
  if (access === 'restricted') return 'fs.access.restricted';
  return site.caps.live?.folders?.sign_in || site.caps.live?.guests === false ? 'fs.access.linkSignedIn' : 'fs.access.link';
}

/** A choice's label with why it cannot be picked. */
export function choiceLabel(t: Translate, label: string, standing: OptionStanding): string {
  if (standing === 'upgrade') return `${label} · ${t('fs.lock.upgrade')}`;
  if (standing === 'upcoming') return `${label} · ${t('fs.lock.upcoming')}`;
  return label;
}

/** The sharing change that makes the link give `role`: its link on, the other roles' links the site offers off. */
export function linkRoleChange(site: Pick<SiteView, 'caps'>, role: ShareRole): Pick<FolderShareRequest, 'links'> {
  const links: Partial<Record<ShareRole, boolean>> = { [role]: true };
  for (const other of site.caps.live?.roles ?? []) if (other !== role) links[other] = false;
  return { links };
}

/** Whether the site lets a live folder be shared with people by email address. */
export const sharesByEmail = (site: Pick<SiteView, 'caps'>, sharing?: Pick<FolderShareView, 'people'> | null): boolean =>
  (sharing?.people ?? site.caps.live?.people ?? []).includes('email');

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Email addresses typed into the people field (split at commas, semicolons and spaces), and what is not one. */
export function parseEmails(text: string): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const entry of text.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean)) {
    if (EMAIL.test(entry)) {
      const email = entry.toLowerCase();
      if (!emails.includes(email)) emails.push(email);
    } else invalid.push(entry);
  }
  return { emails, invalid };
}

/** The progress each site of a status answer says, by site. */
export const progressOf = (status: Pick<FolderShareStatus, 'progress'> | null | undefined): Record<string, FolderShareProgress> => ({ ...(status?.progress ?? {}) });

// ---- the folder's page ---------------------------------------------------------------------------------------------------

/** A source's name: the project's folder name, or "its agent session". */
export function sourceName(source: FolderSource | undefined, t: Translate): string {
  if (!source) return '';
  return source.kind === 'project' ? projectName(source.project) : t('fs.sourceSession');
}

/**
 * The shares that wait on what is in a folder: its own with artifacts not sent yet, and those of the folders above it
 * that take it (`sharedBy`), each once, with the folder whose share it is (what Send now sends).
 */
export function waitingShares(folder: PageFolder, byId: ReadonlyMap<string, PageFolder>): Array<{ folder: string; site: string; unsent: number }> {
  const out: Array<{ folder: string; site: string; unsent: number }> = [];
  for (const [site, share] of Object.entries(folder.shares ?? {})) if ((share.unsent ?? 0) > 0) out.push({ folder: folder.id, site, unsent: share.unsent! });
  for (const above of folder.sharedBy ?? []) {
    if (out.some((one) => one.site === above.site)) continue;
    const share = byId.get(above.id)?.shares?.[above.site];
    if ((share?.unsent ?? 0) > 0) out.push({ folder: above.id, site: above.site, unsent: share!.unsent! });
  }
  return out;
}

/** One share of a folder an artifact is in: leaving the artifact out of it, or putting it back. */
export interface ArtifactShareAct {
  /** The shared folder (the artifact's own, or one above it). */
  folder: string;
  site: string;
  /** It is left out of that share now: the act puts it back. */
  excluded: boolean;
}

/**
 * The shares an artifact's menu can leave it out of, or put it back in: each share of its folder and of the folders
 * above, nearest first, but one that leaves out a folder between (that folder's own menu is where to change it).
 */
export function artifactShareActs(artifact: Pick<PageArtifact, 'id' | 'folderId'>, byId: ReadonlyMap<string, PageFolder>): ArtifactShareAct[] {
  const out: ArtifactShareAct[] = [];
  const between: string[] = [];
  const seen = new Set<string>();
  for (let at = artifact.folderId && byId.has(artifact.folderId) ? artifact.folderId : null; at !== null && !seen.has(at); ) {
    seen.add(at);
    const folder = byId.get(at)!;
    for (const [site, share] of Object.entries(folder.shares ?? {})) {
      const excluded = share.excluded ?? [];
      if (between.some((id) => excluded.includes(id))) continue;
      out.push({ folder: folder.id, site, excluded: excluded.includes(artifact.id) });
    }
    between.push(folder.id);
    const parent = folder.parentId;
    at = parent !== null && parent !== folder.id && byId.has(parent) ? parent : null;
  }
  return out;
}

/**
 * What an artifact's menu offers about the folder it is in: making it the folder's home page or not (`home`), to whoever
 * may rename the folder (anyone here; a site's owner of it); and on this computer's library (`local`), leaving it out
 * of the folder's shares or putting it back. Null when it offers nothing (no folder, or a site's viewer).
 */
export function folderItemActs(artifact: Pick<PageArtifact, 'id' | 'folderId'>, byId: ReadonlyMap<string, PageFolder>, local: boolean): { folder: PageFolder; home: 'set' | 'unset' | null; shares: ArtifactShareAct[] } | null {
  const folder = artifact.folderId ? byId.get(artifact.folderId) : undefined;
  if (!folder) return null;
  const shares = local ? artifactShareActs(artifact, byId) : [];
  const home = !folder.can.includes('rename') ? null : folder.home === artifact.id ? 'unset' : 'set';
  return home === null && shares.length === 0 ? null : { folder, home, shares };
}

/**
 * An artifact's mark on the page of the folder it is directly in: the folder's home page (here and on a site, for anyone
 * who can open it), or on this computer's library (`local`) left out of every share of the folder.
 */
export function folderItemMark(artifact: Pick<PageArtifact, 'id' | 'folderId'>, folder: PageFolder | undefined, byId: ReadonlyMap<string, PageFolder>, local: boolean): 'home' | 'excluded' | null {
  if (!folder || artifact.folderId !== folder.id) return null;
  if (folder.home === artifact.id) return 'home';
  if (!local) return null;
  const acts = artifactShareActs(artifact, byId);
  return acts.length > 0 && acts.every((act) => act.excluded) ? 'excluded' : null;
}

/** Whether a folder cannot be deleted because it, or a folder in it, is shared to a site. */
export const deleteBlocked = (folders: readonly PageFolder[], id: string): boolean => folderSharedWithin(folders, id);

// ---- a move ------------------------------------------------------------------------------------------------------------------

/** The words of a move that joins or leaves a shared folder of this computer's library ({@link FolderMovePreview.sites}). */
export interface SitePreviewWords {
  body: string[];
  /** Something joins a share: the person chooses Move and share, or Move only. */
  joins: boolean;
}

/** The dialog's words for a preview with `sites`: what joins a share where, what leaves one where, and what Move only does. */
export function sitePreviewWords(preview: FolderMovePreview, t: Translate): SitePreviewWords {
  const sites = preview.sites ?? [];
  const names = (list: typeof sites) => [...new Set(list.map((site) => site.name || site.site))].join(t('fs.listSep'));
  const joining = sites.filter((site) => !site.leaves);
  const leaving = sites.filter((site) => site.leaves);
  const body: string[] = [];
  if (joining.length) body.push(t('move.site.joins', { to: preview.to || t('folder.untitled'), sites: names(joining) }));
  if (leaving.length) body.push(t('move.site.leaves', { from: preview.from || t('folder.untitled'), sites: names(leaving) }));
  if (joining.length) body.push(t('move.site.only'));
  return { body, joins: joining.length > 0 };
}
