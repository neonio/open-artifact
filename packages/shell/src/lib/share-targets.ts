/**
 * The Share panel's site cards, as data: from what the daemon says of an artifact's shares (`GET shares`, the protocol's
 * `SharesView`) to what each card shows. Pure: no DOM, no store, so it runs under `node --test`.
 *
 * Every card has the same blocks (people with access, general access, links, content, footer); whether a block is
 * drawn, and which of its options can be used and why not, is read from the site's `SiteCaps` and the card's
 * `ShareTarget` only, never from which site it is. A site that starts offering something needs no new panel.
 */

import {
  LOCAL_SITE,
  OFFICIAL_SITE,
  OFFICIAL_SITE_URL,
  SHARE_ROLES_WIDEST_FIRST,
  accessStanding,
  roleStanding,
  syncModesOf,
  syncStanding,
  type GeneralAccess,
  type OptionStanding,
  type ShareConvertFacts,
  type ShareLiveDetail,
  type ShareRole,
  type ShareTarget,
  type ShareSiteView,
  type ShareTargetSummary,
  type SharesView,
  type ShareView,
  type SiteView,
  type SyncMode,
} from '@openartifactsai/protocol';
import type { MessageKey } from './i18n.ts';
import { hostLabel, type Said, type SyncView } from './publish.ts';

/** The order the access levels are offered in. */
const ACCESS_ORDER: readonly GeneralAccess[] = ['restricted', 'link', 'public'];

/** The card of this computer's own network. */
export function isLocal(card: Pick<ShareSiteView, 'site'>): boolean {
  return card.site.id === LOCAL_SITE;
}

// ---- the way a card shares ------------------------------------------------------------------------------------------

/**
 * The {@link SyncMode} a card is drawn for: its share's; else, before it is shared, the one the person picked (when the
 * site has it), else the first the site offers now, else the first it has at all. `null`: it has none.
 */
export function cardSync(card: Pick<ShareSiteView, 'site' | 'target' | 'offers'>, picked?: SyncMode | null): SyncMode | null {
  if (isLocal(card)) return 'live';
  if (card.target) return card.target.sync;
  const modes = syncModesOf(card.site.caps);
  if (picked && (modes.includes(picked) || syncStanding(card.site.caps, picked) !== 'unavailable')) return picked;
  return card.offers[0] ?? modes[0] ?? null;
}

/** One side of the choice between the two ways of sharing ({@link syncOptions}). */
export interface SyncOption {
  sync: SyncMode;
  standing: OptionStanding;
  /** It can be picked. */
  usable: boolean;
  /** Why not, when it cannot. */
  reason: MessageKey | null;
  /** `upgrade`: the site's page to do it on. */
  upgradeUrl: string | null;
}

/**
 * The choice at the top of a card between "the version I update" (`snapshot`) and "live", for a site that has both
 * (or offers one and names the other as coming or on another plan); `null` for every other site. Snapshot first.
 */
export function syncOptions(card: Pick<ShareSiteView, 'site'>): SyncOption[] | null {
  if (isLocal(card)) return null;
  const caps = card.site.caps;
  const options = (['snapshot', 'live'] as const).map((sync): SyncOption => {
    const standing = syncStanding(caps, sync);
    return {
      sync,
      standing,
      usable: standing === 'available',
      reason: standing === 'available' ? null : standingReason(standing, sync),
      upgradeUrl: standing === 'upgrade' ? (caps.upgrade?.url ?? null) : null,
    };
  });
  const shown = options.filter((option) => option.standing === 'available' || option.standing === 'upgrade' || option.standing === 'upcoming');
  return shown.length === 2 && shown.some((option) => option.usable) ? shown : null;
}

/** Switching a shared artifact from one way to the other asks first when it makes the site's copy the original. */
export function switchAsks(from: SyncMode | null, to: SyncMode): boolean {
  return from === 'snapshot' && to === 'live';
}

// ---- signing in, per way --------------------------------------------------------------------------------------------

/** What a card's sign-in for `sync` says: the host the approval is at, and whether it is a second one. */
export interface SignInNeed {
  /** The approval page's host: the Link endpoint (`liveUrl`) for live on a site that keeps them elsewhere. */
  url: string | null;
  /**
   * Live on a site this computer is signed in to for snapshots only: signing in for live is a second approval (at
   * `url`), said in one line.
   */
  second: boolean;
}

/** Where signing in to a site for `sync` happens, and whether it is a second approval there. */
export function signInNeed(site: Pick<SiteView, 'id' | 'url' | 'liveUrl' | 'signedIn'>, sync: SyncMode | null): SignInNeed {
  const live = sync === 'live';
  return {
    url: live ? (site.liveUrl ?? site.url) : site.url,
    second: live && site.signedIn.includes('snapshot') && !site.signedIn.includes('live'),
  };
}

/** Who this computer is signed in as on a site: one line per way when the two differ, else one (`sync: null`). */
export function accountLines(site: Pick<SiteView, 'account' | 'accounts'>): Array<{ sync: SyncMode | null; name: string }> {
  const nameOf = (account: { name: string; email?: string } | null | undefined): string => (account ? account.name || account.email || '' : '');
  const snapshot = nameOf(site.accounts?.snapshot);
  const live = nameOf(site.accounts?.live);
  if (snapshot && live && snapshot !== live) {
    return [
      { sync: 'snapshot', name: snapshot },
      { sync: 'live', name: live },
    ];
  }
  const one = snapshot || live || nameOf(site.account);
  return one ? [{ sync: null, name: one }] : [];
}

// ---- what is locked, on a card not shared yet ----------------------------------------------------------------------

/** One part of a card's locked line: the options that are a paid feature, or coming soon. */
export interface LockedPart {
  standing: 'upgrade' | 'upcoming';
  /** The roles, widest last ("comment and edit"). */
  roles: ShareRole[];
  /** Sharing with named people. */
  people: boolean;
  /** `upgrade`: the site's page to upgrade on. */
  url: string | null;
}

/**
 * The single line a card not shared yet shows for what it cannot have, instead of greyed rows: the roles (and sharing
 * with people) that are a paid feature or coming soon for `sync`. With the choice between the two ways shown
 * (`choiceShown`), what is locked only because live as a whole is (it says that) is left out.
 */
export function lockedLine(card: Pick<ShareSiteView, 'site'>, sync: SyncMode | null, choiceShown = false): LockedPart[] {
  if (!sync || isLocal(card)) return [];
  const caps = card.site.caps;
  const parts: LockedPart[] = [];
  for (const standing of ['upgrade', 'upcoming'] as const) {
    const lock = standing === 'upgrade' ? caps.upgrade : caps.upcoming;
    if (!lock) continue;
    const roles = (['viewer', 'commenter', 'editor'] as const).filter((role) => {
      if (roleStanding(caps, sync, role) !== standing) return false;
      // Locked only as a part of live: the choice between the two ways says so already.
      return !choiceShown || !!lock.roles?.includes(role);
    });
    const people = !!lock.people && !caps[sync]?.people?.length && (!choiceShown || sync === 'live');
    if (roles.length || people) parts.push({ standing, roles, people, url: standing === 'upgrade' ? (caps.upgrade?.url ?? null) : null });
  }
  return parts;
}

/** The words a locked part names, in order: its roles as verbs ("Comment", "Edit"), then sharing with people. */
export function lockedWords(part: Pick<LockedPart, 'roles' | 'people'>): MessageKey[] {
  const verb: Record<ShareRole, MessageKey> = { viewer: 'lockView', commenter: 'lockComment', editor: 'lockEdit' };
  return [...part.roles.map((role) => verb[role]), ...(part.people ? (['lockPeople'] as const) : [])];
}

/**
 * Joins words as a sentence starts, as in "Comment and edit" or "Ver, comentar e editar".
 * `lower` lower-cases all but the first word.
 */
export function joinWords(words: readonly string[], and: string, comma: string, lower = true): string {
  const shown = words.map((word, i) => (i > 0 && lower ? word.toLocaleLowerCase() : word));
  if (shown.length <= 1) return shown[0] ?? '';
  return `${shown.slice(0, -1).join(comma)}${and}${shown[shown.length - 1]}`;
}

// ---- turning a share into the other way ------------------------------------------------------------------------------

/** What the one confirmation before turning a share into the other way says, built from `ShareFacts.convert`. */
export interface ConvertText {
  title: MessageKey;
  /** The lines, in order: what becomes of the original, of the link, and who can open it. */
  lines: Said[];
  ok: MessageKey;
}

/**
 * The conversion's confirmation, from the daemon's facts: to live, the site's copy becomes the original and this
 * folder a working copy, people sign in (`guests: false`), the old link redirects; back to a snapshot, the latest is
 * brought first, then what stops (comments and editing on the site). `newLink`: back to a snapshot that never was
 * one on the site (`convert.url` is then the live artifact's address): it gets a link of its own.
 */
export function convertText(convert: Pick<ShareConvertFacts, 'from' | 'to' | 'url' | 'guests'>, site: string, newLink = false): ConvertText {
  if (convert.to === 'live') {
    return {
      title: 'convertLiveTitle',
      lines: [
        { key: 'convertLiveOriginal', vars: { site } },
        { key: 'convertLiveRedirect', vars: { url: convert.url } },
        convert.guests === false ? { key: 'convertLiveSignIn', vars: { site } } : { key: 'convertLiveGuests' },
      ],
      ok: 'convertLiveOk',
    };
  }
  return {
    title: 'convertSnapshotTitle',
    lines: [
      { key: 'convertSnapshotLatest', vars: { site } },
      newLink ? { key: 'convertSnapshotNewLink' } : { key: 'convertSnapshotLink', vars: { url: convert.url } },
      { key: 'convertSnapshotStops', vars: { site } },
    ],
    ok: 'convertSnapshotOk',
  };
}

// ---- failures that come with something to do -------------------------------------------------------------------------

/** What a failed action offers beside its sentence: Upgrade (`upgrade_required`), or signing in again (`scope_missing`). */
export type FailureAction = { kind: 'upgrade'; url: string | null } | { kind: 'reconnect' };

/** The action a failure offers, from its code and the daemon's `current`. */
export function failureAction(error: { code: string; current?: Record<string, unknown> | undefined }): FailureAction | null {
  if (error.code === 'upgrade_required') {
    const url = typeof error.current?.url === 'string' && error.current.url ? error.current.url : null;
    return { kind: 'upgrade', url };
  }
  if (error.code === 'scope_missing') return { kind: 'reconnect' };
  return null;
}

// ---- why an option is not there -------------------------------------------------------------------------------------

/** What a greyed option says, by why it cannot be used. `sync`: the way the card shares now. */
export function standingReason(standing: OptionStanding, sync: SyncMode | null): MessageKey | null {
  switch (standing) {
    case 'available':
      return null;
    case 'upcoming':
      return 'shareSoon';
    case 'upgrade':
      return 'sharePaid';
    case 'other_sync':
      return sync === 'snapshot' ? 'shareNeedsLive' : 'shareNeedsSnapshot';
    case 'unavailable':
      return 'shareNotOffered';
  }
}

// ---- live shares: where their access is changed ----------------------------------------------------------------------

/**
 * Where a live share's access is changed: `here` (this panel, through `shares.settings`), `reconnect` (here once the
 * person connects this computer again), or `site` (only on the site's own page). A daemon that does not say is `site`;
 * `here` without the site's sharing state to draw is `site` too. `null`: not a live share on the web.
 */
export function manageMode(card: Pick<ShareSiteView, 'site' | 'target' | 'manage' | 'sharing'>): 'here' | 'reconnect' | 'site' | null {
  if (isLocal(card) || card.target?.sync !== 'live') return null;
  if (card.manage === 'here') return card.sharing ? 'here' : 'site';
  if (card.manage === 'reconnect') return 'reconnect';
  return 'site';
}

// ---- general access -------------------------------------------------------------------------------------------------

/** The general-access levels a card's select offers: exactly the ones the site offers for `sync`, in a fixed order. */
export function accessChoices(card: Pick<ShareSiteView, 'site'>, sync: SyncMode | null): GeneralAccess[] {
  if (!sync) return [];
  return ACCESS_ORDER.filter((access) => accessStanding(card.site.caps, sync, access) === 'available');
}

/**
 * The card's general access now: on this network, whether it is open to it; on a site with its sharing state here,
 * that; else the share's own. Before anything is shared: what it would start as (`link`, as a first share does).
 */
export function currentAccess(card: Pick<ShareSiteView, 'site' | 'target' | 'local' | 'sharing' | 'manage'>): GeneralAccess {
  if (isLocal(card)) return card.local?.lan ? 'link' : 'restricted';
  if (manageMode(card) === 'here' && card.sharing?.cloud) return card.sharing.cloud.access;
  return card.target?.access ?? 'link';
}

// ---- links ----------------------------------------------------------------------------------------------------------

/** One role's row in a card's links. */
export interface LinkLine {
  role: ShareRole;
  standing: OptionStanding;
  /** The site offers it now. */
  usable: boolean;
  /** Its link is on (a usable role of a share). */
  on: boolean;
  url: string | null;
  /** What can be done with it. */
  copy: boolean;
  toggle: boolean;
  reset: boolean;
  /** Before it is shared: the link comes once it is. */
  later: boolean;
  /** Why it cannot be used, when it cannot. */
  reason: MessageKey | null;
  /** `upgrade`: the site's page to upgrade on. */
  upgradeUrl: string | null;
}

/**
 * The sharing state a card's people, access and links are drawn from and changed through: this network's, or a live
 * site's when this computer may change it there (`manage: 'here'`). `null` for every other card.
 */
export function editableView(card: Pick<ShareSiteView, 'site' | 'target' | 'local' | 'sharing' | 'manage'>): ShareView | null {
  if (isLocal(card)) return card.local ?? null;
  return manageMode(card) === 'here' ? (card.sharing ?? null) : null;
}

/**
 * A card's link rows, widest role first. A role the site offers for `sync` is usable: copy it (and, where this panel
 * changes the share, turn it on or off and reset it). One it does not offer is greyed with why ({@link standingReason}).
 */
export function linkLines(card: Pick<ShareSiteView, 'site' | 'target' | 'local' | 'sharing' | 'manage'>, sync: SyncMode | null): LinkLine[] {
  if (!sync) return [];
  const editable = editableView(card);
  const mode = manageMode(card);
  return SHARE_ROLES_WIDEST_FIRST.map((role): LinkLine => {
    const standing = isLocal(card) ? 'available' : roleStanding(card.site.caps, sync, role);
    const base: LinkLine = {
      role,
      standing,
      usable: standing === 'available',
      on: false,
      url: null,
      copy: false,
      toggle: false,
      reset: false,
      later: false,
      reason: standingReason(standing, sync),
      upgradeUrl: standing === 'upgrade' ? (card.site.caps.upgrade?.url ?? null) : null,
    };
    if (standing !== 'available') return base;
    if (editable) {
      const link = editable.links[role];
      if (!link) return { ...base, usable: false, standing: 'unavailable', reason: 'shareNotOffered' };
      return { ...base, on: link.on, url: link.url ?? null, copy: link.on && !!link.url, toggle: true, reset: true };
    }
    const target = card.target;
    if (!target) return { ...base, later: true };
    if (target.sync === 'snapshot') {
      // A snapshot has one link, for the widest role it gives.
      const on = (target.role ?? 'viewer') === role && !!target.url;
      return { ...base, on, url: on ? target.url : null, copy: on };
    }
    // A live share whose links are changed elsewhere: as the daemon said them, to copy.
    const link = target.links?.[role];
    const on = !!link?.on;
    return { ...base, on, url: link?.url ?? null, copy: on && !!link?.url, later: mode === 'site' && !link };
  });
}

/** The links show while they let someone in: general access is not `restricted`. */
export function showsLinks(access: GeneralAccess): boolean {
  return access !== 'restricted';
}

/**
 * Whether a link works only for people signed in to the site: a live share whose target says `guests: false`, or,
 * before it is shared live, a site whose live caps say so. This network and snapshots: never.
 */
export function signedInOnly(card: Pick<ShareSiteView, 'site' | 'target'>, sync: SyncMode | null): boolean {
  if (isLocal(card) || sync !== 'live') return false;
  if (card.target?.sync === 'live' && card.target.guests !== undefined) return card.target.guests === false;
  return card.site.caps.live?.guests === false;
}

/** The words for a general-access level: `link` reads "Anyone signed in with the link" where only they can open it. */
export function accessWords(access: GeneralAccess, signedIn: boolean): { name: MessageKey; note: MessageKey } {
  if (access === 'link' && signedIn) return { name: 'accessLinkSignedIn', note: 'accessLinkSignedInSub' };
  const name: Record<GeneralAccess, MessageKey> = { restricted: 'accessRestricted', link: 'accessLink', public: 'accessPublic' };
  const note: Record<GeneralAccess, MessageKey> = { restricted: 'accessRestrictedSub', link: 'accessLinkSub', public: 'accessPublicSub' };
  return { name: name[access], note: note[access] };
}

// ---- an artifact in shared folders ---------------------------------------------------------------------------------

/** "In the folder <name>", and how many more: the first shared folder on the card's site that takes it. */
export function folderLine(target: Pick<ShareTarget, 'folders'> | null): { id: string; name: string; more: number } | null {
  const list = target?.folders ?? [];
  const first = list[0];
  return first ? { id: first.id, name: first.name, more: list.length - 1 } : null;
}

/**
 * The "Its own link" switch of a snapshot in shared folders on its site: `true` it has a link of its own, `false` it is
 * reached only through its folders. `null`: no switch (live, which has no such choice, or in no shared folder there).
 */
export function ownLink(target: Pick<ShareTarget, 'sync' | 'folders' | 'visibility'> | null): boolean | null {
  if (target?.sync !== 'snapshot' || !target.folders?.length) return null;
  return target.visibility !== 'folder';
}

/**
 * What Stop sharing offers on a card: always stopping everywhere (which also leaves it out of its shared folders there);
 * for a snapshot in shared folders with a link of its own, also keeping it in them (`shares.stop` with
 * `keepInFolders`, which only takes its own link away).
 */
export function stopChoices(target: Pick<ShareTarget, 'sync' | 'folders' | 'visibility'> | null): Array<'everywhere' | 'keep'> {
  if (!target) return [];
  return ownLink(target) === true ? ['everywhere', 'keep'] : ['everywhere'];
}

// ---- the blocks of a card -------------------------------------------------------------------------------------------

/** Which blocks a card draws. */
export interface CardBlocks {
  /** The way it shares; `null`: the site offers nothing (see `refusal`). */
  sync: SyncMode | null;
  /** The site's sign-in comes first: this computer is not signed in there for `sync`. */
  signIn: boolean;
  /** Share… (or, on this network, Share) is offered. */
  start: boolean;
  /** Why it cannot be shared there at all, shown in the card. */
  refusal: { code: string; message: string } | null;
  /** People with access (the owner, members, guests). */
  people: boolean;
  /** General access. */
  access: boolean;
  /** The links (one per role). */
  links: boolean;
  /** The changes go through this panel (else the blocks are read-only). */
  editable: boolean;
  /** The content block: a snapshot's revision, or a live share's sync. */
  content: SyncMode | null;
  /** A live share whose access is set on the site: "Manage on the site". */
  manageOnSite: boolean;
  /** A live share this computer could manage once connected again. */
  reconnect: boolean;
  /** Stop sharing. */
  stop: boolean;
}

/** Whether this computer is signed in to the site for `sync`. */
export function signedInFor(site: Pick<SiteView, 'id' | 'signedIn' | 'state'>, sync: SyncMode | null): boolean {
  if (site.id === LOCAL_SITE) return true;
  if (!sync) return site.state === 'ready';
  return site.signedIn.includes(sync);
}

/** The blocks of one card, for the way it shares (`picked`: the person's choice before it is shared). */
export function blocksOf(card: ShareSiteView, picked?: SyncMode | null): CardBlocks {
  const sync = cardSync(card, picked);
  const target = card.target;
  const local = isLocal(card);
  const refusal = target ? null : (card.refusal ?? null);
  if (local) {
    const view = card.local ?? null;
    const usable = !card.refusal && !!view;
    return {
      sync: 'live',
      signIn: false,
      start: false,
      refusal: card.refusal ?? null,
      people: usable,
      access: usable,
      links: usable,
      editable: usable,
      content: null,
      manageOnSite: false,
      reconnect: false,
      stop: !!target,
    };
  }
  const mode = manageMode(card);
  const signedIn = signedInFor(card.site, sync);
  const hasCaps = !!sync && !!card.site.caps[sync];
  // Before it is shared, a card says one sentence and what is locked (`lockedLine`): its access and links come once it is.
  const access = target ? target.sync === 'snapshot' || mode === 'here' || mode === 'reconnect' : false;
  const currentlyLinks = showsLinks(target ? currentAccess(card) : 'link');
  return {
    sync,
    signIn: !target && !signedIn && card.site.state !== 'unsupported' && hasCaps,
    start: !target && !!sync && card.offers.includes(sync) && signedIn,
    refusal: refusal && (signedIn || refusal.code !== 'unauthorized') ? refusal : null,
    people: !!target && mode === 'here',
    access,
    links: access && currentlyLinks,
    editable: mode === 'here',
    content: target ? target.sync : null,
    manageOnSite: mode === 'site',
    reconnect: mode === 'reconnect',
    stop: !!target,
  };
}

// ---- a card's one line, collapsed -----------------------------------------------------------------------------------

/** Automatic sharing's state on an unshared card (`ShareSiteView.autoShare`), read with care; null when it says none. */
export function autoShareOf(card: Pick<ShareSiteView, 'target'>): { state: 'pending' | 'failed'; message: string; code: string } | null {
  const value = (card as { autoShare?: { state?: unknown; message?: unknown; code?: unknown } }).autoShare;
  if (card.target || !value || (value.state !== 'pending' && value.state !== 'failed')) return null;
  return { state: value.state, message: typeof value.message === 'string' ? value.message : '', code: typeof value.code === 'string' ? value.code : '' };
}

/** The steps of turning a share into the other way, in words (`ShareConvertStep`). */
const CONVERT_STEPS: Record<string, MessageKey> = {
  publish: 'convertStepPublish',
  redirect: 'convertStepRedirect',
  pull: 'convertStepPull',
  send: 'convertStepSend',
  unredirect: 'convertStepUnredirect',
  unpublish: 'convertStepUnpublish',
};

/**
 * Where turning a share into the other way stopped (`ShareConvertFailure`, the refusal's `current`), in words: the step
 * it stopped at and those done before it. Null when the refusal does not say, or names a step the page does not know.
 */
export function convertStopped(current: unknown, error: string): Said | null {
  if (!current || typeof current !== 'object') return null;
  const { step, done } = current as { step?: unknown; done?: unknown };
  const at = typeof step === 'string' ? CONVERT_STEPS[step] : undefined;
  if (!at) return null;
  const before = (Array.isArray(done) ? done : []).map((one) => (typeof one === 'string' ? CONVERT_STEPS[one] : undefined)).filter((key): key is MessageKey => !!key);
  return { key: before.length ? 'convertStoppedAfter' : 'convertStoppedAt', vars: { step: at, done: before.join('|'), error } };
}

/** The codes of `SharesView.warningDetails` the page has its own words for. */
export const WARNING_WORDS: Record<string, MessageKey> = {
  redirect_unsupported: 'warnRedirectUnsupported',
  redirect_failed: 'warnRedirectFailed',
};

/**
 * What a collapsed card says beside its name. This network's card for a type that cannot be shared on it says why
 * (`type`: the type's short name), as that card stays one row.
 */
export function cardSummary(card: ShareSiteView, type?: string): Said {
  const target = card.target;
  if (isLocal(card)) {
    if (card.refusal) return card.refusal.code === 'unsupported' && type ? { key: 'shareCardCannotType', vars: { type } } : { key: 'shareCardCannot' };
    const view = card.local;
    if (!view?.lan) return { key: 'onlyThisComputer' };
    const joined = view.guests?.filter((guest) => guest.active !== false).length ?? 0;
    const links = SHARE_ROLES_WIDEST_FIRST.filter((role) => view.links[role]?.on).length;
    if (joined) return { key: joined === 1 ? 'shareCardJoinedOne' : 'shareCardJoined', vars: { count: joined, links } };
    return { key: links === 1 ? 'shareCardLinksOne' : 'shareCardLinks', vars: { count: links } };
  }
  if (target) {
    if (target.state === 'working') return { key: 'shareCardWorking' };
    if (target.state === 'failed') return { key: 'shareCardFailed' };
    if (target.sync === 'snapshot') return { key: 'shareCardSnapshot' };
    if (target.shared === null) return { key: 'shareUnknown' };
    if (target.shared === false) return { key: 'syncOnly' };
    return { key: 'shareCardLive' };
  }
  // Automatic sharing has not got it here yet: being shared by itself, or its last try failed.
  const auto = autoShareOf(card);
  if (auto) return auto.state === 'pending' ? { key: 'shareCardAutoPending' } : { key: 'shareCardAutoFailed', vars: { error: auto.message || auto.code || '' } };
  if (card.site.state === 'offline') return { key: 'shareCardOffline' };
  if (card.site.state === 'unsupported') return { key: 'shareCardUnsupported' };
  if (card.site.state === 'signed_out') return { key: 'shareCardSignedOut' };
  return { key: 'shareCardNotShared' };
}

// ---- opening a card -------------------------------------------------------------------------------------------------

/**
 * The way a card not shared yet shares right now: this computer is signed in there and the site offers it. Opening such
 * a card goes straight to its confirmation, with no Share… to click first. `null`: it needs signing in, is shared
 * already, is this network's, or cannot be shared.
 */
export function sharesNow(card: ShareSiteView, picked?: SyncMode | null): SyncMode | null {
  const blocks = blocksOf(card, picked);
  return blocks.start ? blocks.sync : null;
}

// ---- shares on turned-off sites ---------------------------------------------------------------------------------------

/** One "still shared on …" line under the cards. */
export interface LingeringLine {
  site: string;
  /** The site as the line names it. */
  name: string;
  url: string | null;
  sync: SyncMode;
}

/** The shares on sites turned off in the settings (and on addresses no site has any more), one line each. */
export function lingeringLines(view: Pick<SharesView, 'lingering'>): LingeringLine[] {
  return view.lingering
    .filter((card) => card.target)
    .map((card) => ({ site: card.site.id, name: siteName(card.site), url: card.target!.sync === 'live' ? card.live?.view_url ?? null : card.target!.url, sync: card.target!.sync }));
}

/** A site's name as the panel shows it ("This network" is the panel's own word, `null` here). */
export function siteName(site: Pick<SiteView, 'id' | 'name' | 'url'>): string {
  if (site.id === LOCAL_SITE) return '';
  return site.name || (site.url ? hostLabel(site.url) : site.id);
}

// ---- the Share button's mark ----------------------------------------------------------------------------------------

/** One place the artifact is shared, for the Share button's mark and its tooltip. */
export interface SharePlace {
  site: string;
  /** The site's name; empty for this network (the panel's own word). */
  name: string;
  url: string | null;
}

/**
 * Where the artifact is shared, in the sites' order. Keep older daemons' marks; syncing or unconfirmed
 * access alone never lights the button. The tooltip only uses ordinary addresses for live artifacts.
 */
export function sharePlaces(input: {
  view?: Pick<SharesView, 'sites' | 'lingering'> | null;
  summaries?: readonly ShareTargetSummary[] | null;
  network?: boolean;
  webShareUrl?: string | null;
  remoteUrl?: string | null;
}): SharePlace[] {
  if (input.view) {
    return [...input.view.sites, ...input.view.lingering]
      .filter((card) => card.target && card.target.shared !== false && card.target.shared !== null)
      .map((card) => ({ site: card.site.id, name: siteName(card.site), url: isLocal(card) ? null : card.target!.sync === 'live' ? card.live?.view_url ?? null : card.target!.url }));
  }
  if (input.summaries) {
    return input.summaries.filter((summary) => summary.shared !== false && summary.shared !== null).map((summary) => ({
      site: summary.site,
      name: summary.site === LOCAL_SITE ? '' : summary.site === OFFICIAL_SITE ? hostLabel(OFFICIAL_SITE_URL) : summary.site,
      url: summary.site === LOCAL_SITE ? null : summary.url,
    }));
  }
  const places: SharePlace[] = [];
  if (input.network) places.push({ site: LOCAL_SITE, name: '', url: null });
  if (input.webShareUrl) places.push({ site: OFFICIAL_SITE, name: hostLabel(input.webShareUrl), url: input.webShareUrl });
  if (input.remoteUrl) places.push({ site: 'remote', name: hostLabel(input.remoteUrl), url: input.remoteUrl });
  return places;
}

// ---- a live share's sync --------------------------------------------------------------------------------------------

/**
 * How a live share's sync stands, as the panel says it: signed out of the site (nothing moves until it is connected
 * again), the site unreachable, a failed sync, changes waiting, or up to date.
 */
export function liveSync(site: Pick<SiteView, 'signedIn' | 'state'>, detail: ShareLiveDetail): SyncView {
  const count = detail.pending.length;
  if (!site.signedIn.includes('live')) return { kind: 'signed_out', count };
  if (site.state === 'offline') return { kind: 'offline', count };
  if (detail.lastError) {
    if (detail.code === 'unreachable') return { kind: 'offline', count };
    if (detail.code === 'signed_out') return { kind: 'signed_out', count };
    return { kind: 'failed', error: detail.lastError, count };
  }
  if (count) return { kind: 'waiting', count };
  return { kind: 'in_sync', at: detail.lastSyncAt ?? detail.syncedAt };
}

// ---- an older daemon ------------------------------------------------------------------------------------------------

/**
 * Whether a failed `GET shares` means the daemon has no such route (one from before sites): the panel then shows its
 * older sections. An artifact the daemon does not know is a 404 too, with another message.
 */
export function sharesRouteMissing(error: { code: string; status: number; message: string }): boolean {
  return error.status === 404 && error.code === 'not_found' && /^No \/api\/open-artifacts?\.shares\b/.test(error.message);
}
