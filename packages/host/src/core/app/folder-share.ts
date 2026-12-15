/**
 * Sharing a library folder on the site: `GET`/`POST /api/open-artifacts.folder.share` (as an artifact's Share panel
 * reads and changes `artifact.share`), and what a folder's link does at `/s/<token>`.
 *
 * Whatever is in a folder, at any depth, follows its sharing (`authz/folders.ts`). Every role on the folder may read
 * the view; only a manager (the tree's owner or a site admin, signed in as a person) changes it, and a change is
 * checked whole before any of it is applied. The owner's linked computer reads and changes it too
 * (`link.folder.share`, `core/link/folders.ts`), through the same {@link folderShareView} and
 * {@link changeFolderShare}.
 *
 * A folder's link lets in a signed-in person as a `folder_guests` row; someone not signed in gives a name and becomes
 * a guest of the folder (a `guests` row on the folder's id, and a cookie per folder, `auth/session.ts`), as an
 * artifact's link does; with `OA_GUESTS=false` they sign in first and come back to the link. The view lists both
 * kinds of guests, and a change may remove them.
 */

import {
  FOLDER_ERRORS,
  LIBRARY_ROUTES,
  type FolderGeneralAccess,
  type FolderShareInherited,
  type FolderShareRequest,
  type FolderShareView,
  type ShareGuest,
  type ShareRole,
  type ShareView,
} from '@openartifactsai/protocol';
import type { ShareChanges } from '@openartifactsai/host-plugin';
import { folderInviteOn, folderRoles } from '../authz/folders.ts';
import { capRole, peopleKindOf, peopleKindOn, roleAtLeast } from '../authz/roles.ts';
import type { FolderFacts, FolderLinkRecord, FolderRow } from '../catalog/folders.ts';
import { readForm } from '../auth/owner-key.ts';
import { escapeHtml, htmlPage, type PageLanguage } from '../auth/pages.ts';
import { redirect } from '../auth/flow.ts';
import { SIGN_IN_PATH } from '../auth/routes.ts';
import { authenticate, folderGuestCookie, guestsOn } from '../auth/session.ts';
import { fetchSite, httpError, isTopLevelNavigation, json, readJson, serializeCookie, type Router } from '../http.ts';
import { guards } from '../plugins/hooks.ts';
import type { ArtifactRole, GrantSubjectKind, Principal, UserRecord } from '../types.ts';
import { accessChanged, folderAsker, folderRoleOf, libraryPath, type FolderAsker, type FolderCtx } from './folders.ts';
import { signInRedirect } from './pages.ts';
import type { AppCtx } from './services.ts';
import { cleanGuestName, goneLink, isShareRole, linkRoles, linkUrl, MAX_GUEST_NAME, MAX_MEMBER_CHANGES, peopleKindOff, SHARE_BODY_BYTES, shareMembers, subjectOf, type LinkMode } from './share.ts';
import { personOf, sitePeople } from './views.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const invalid = (message: string): Error => httpError('invalid_argument', message, { status: 400 });
const noFolder = (): Error => httpError(FOLDER_ERRORS.notFound, 'No such folder, or it is not shared with you.', { status: 404 });

/** A folder's page on the site. */
export function folderPagePath(id: string): string {
  return `/f/${id}`;
}

/** Whether the asker may change the folder's sharing: its owner or a site admin, signed in as a person (not through an agent). */
function mayManageFolder(asker: Pick<FolderAsker, 'principal'>, role: ArtifactRole | null): boolean {
  return asker.principal.kind === 'user' && role === 'owner';
}

/**
 * As for an artifact, prepare the allowed links once. A newly allowed role on an existing share starts off.
 */
async function folderLinksOf(ctx: FolderCtx, folder: FolderRow, mode: LinkMode): Promise<Map<ShareRole, FolderLinkRecord>> {
  const byRole = new Map<ShareRole, FolderLinkRecord>();
  for (const link of await ctx.catalog.listFolderLinks(folder.id)) byRole.set(link.role, link);
  if (mode !== 'read') {
    const first = mode === 'prepare' && byRole.size === 0;
    let made = false;
    for (const role of linkRoles(ctx)) {
      if (byRole.has(role)) continue;
      try {
        byRole.set(role, (await ctx.catalog.createFolderLink(folder.id, role, { enabled: first })).link);
        made = true;
      } catch (error) {
        // Made by a request running at the same time: read it.
        const found = (await ctx.catalog.listFolderLinks(folder.id)).find((link) => link.role === role);
        if (!found) throw error;
        byRole.set(role, found);
      }
    }
    // A new link lets nobody in until someone opens it, but an open link makes a `link` folder "shared" in lists.
    if (made && first && folder.generalAccess === 'link') ctx.events.emit('folders-changed', { id: folder.id });
  }
  return byRole;
}

/** A signed-in person who opened a folder's link, as a guest id of the view: `<link id>.<user id>`. */
const userGuestId = (linkId: string, userId: string): string => `${linkId}.${userId}`;

/** The people who came in through a folder's links, as its Share view lists them. */
async function folderGuestsOf(ctx: FolderCtx, folder: FolderRow, links: ReadonlyMap<ShareRole, FolderLinkRecord>): Promise<ShareGuest[]> {
  const byId = new Map([...links.values()].map((link) => [link.id, link]));
  const linksOn = folder.generalAccess === 'link';
  const out: ShareGuest[] = [];
  const [named, people] = await Promise.all([ctx.catalog.listGuests(folder.id), ctx.catalog.listFolderGuests(folder.id)]);
  for (const guest of named) {
    const link = byId.get(guest.linkId);
    if (!link) continue;
    // No room holds a folder: whether they have one of its artifacts open now is not worked out here.
    out.push({
      id: guest.id,
      name: guest.name,
      role: capRole(link.role, ctx.config.linkMaxRole),
      joined: guest.joinedAt,
      ...(guest.seenAt ? { seen: guest.seenAt } : {}),
      online: false,
      active: link.enabled && linksOn && guestsOn(ctx.config),
    });
  }
  const users = people.length > 0 ? await ctx.catalog.getUsers([...new Set(people.map((row) => row.userId))]) : new Map<string, UserRecord>();
  for (const row of people) {
    const link = byId.get(row.linkId);
    if (!link) continue;
    out.push({
      id: userGuestId(row.linkId, row.userId),
      name: users.get(row.userId)?.name ?? '',
      role: capRole(link.role, ctx.config.linkMaxRole),
      joined: row.joinedAt,
      online: false,
      active: link.enabled && linksOn && users.get(row.userId)?.disabledAt === null,
    });
  }
  return out;
}

/**
 * The folder's sharing as this asker may see it (`facts`: its chain, as `folderChainsAccess([id])` reads it). A
 * manager (the owner or an admin signed in as a person, or the owner's linked computer: `manager: true`) sees every
 * link (made on first look) and the guests; anyone else sees the address of a link only while it works and only up
 * to their own role. The shared folders above it are listed only where the asker has a role. `people` is the kinds
 * of people the site lets it be shared with by name, said only when the site leaves one out.
 */
export async function folderShareView(ctx: FolderCtx, asker: { principal: Principal; manager?: boolean }, folder: FolderRow, role: ArtifactRole, facts: FolderFacts): Promise<FolderShareView> {
  const manager = asker.manager ?? mayManageFolder(asker, role);
  const linkMap = await folderLinksOf(ctx, folder, manager ? 'prepare' : 'read');
  const linksOn = folder.generalAccess === 'link';
  const links: ShareView['links'] = {};
  for (const linkRole of linkRoles(ctx)) {
    const link = linkMap.get(linkRole);
    if (!link) continue;
    const showUrl = manager || (link.enabled && linksOn && roleAtLeast(role, linkRole));
    const token = showUrl ? await ctx.catalog.folderLinkToken(link.id) : null;
    links[linkRole] = { on: link.enabled, ...(token ? { url: linkUrl(ctx, token) } : {}) };
  }

  const now = ctx.now();
  const at = now.toISOString();
  const resolve = folderRoles(asker.principal, facts, ctx.config, now);
  const shared = await ctx.catalog.sharedFolders(facts.folders.map((f) => f.id), { config: ctx.config, at });
  // The chain comes from the folder up: the nearest folder above it first.
  const above = facts.folders.filter((row) => row.id !== folder.id && shared.has(row.id) && resolve(row.id).role);
  const grants = facts.grants.filter((grant) => grant.folderId === folder.id);
  const userIds = [folder.ownerUser, ...facts.grants.filter((grant) => grant.subjectKind === 'user').map((grant) => grant.subject)];
  const users: Map<string, UserRecord> = await ctx.catalog.getUsers(userIds);
  const inherited: FolderShareInherited[] = above.map((row) => ({
    id: row.id,
    name: row.name,
    access: row.generalAccess,
    link: folderInviteOn(row, facts, ctx.config),
    members: shareMembers(facts.grants.filter((grant) => grant.folderId === row.id), users, manager, ctx, at, true),
  }));
  const owner = users.get(folder.ownerUser);
  return {
    id: folder.id,
    name: folder.name,
    links,
    cloud: {
      url: ctx.config.appOrigin + folderPagePath(folder.id),
      access: folder.generalAccess,
      owner: {
        id: folder.ownerUser,
        name: owner?.name ?? 'Owner',
        ...(manager && owner?.email ? { email: owner.email } : {}),
        ...(owner?.avatar ? { avatar: owner.avatar } : {}),
      },
      members: shareMembers(grants, users, manager, ctx, at),
      shared: shared.size > 0,
      canManage: manager,
    },
    inherited,
    guests: manager ? await folderGuestsOf(ctx, folder, linkMap) : [],
    // A member of a kind the site has turned off stays listed but gives nothing: the dialog shows them without access.
    ...sitePeople(ctx.config.sharePeople),
    ...(guestsOn(ctx.config) ? {} : { signIn: true as const }),
  };
}

/** One checked step of a folder share change. */
type Step =
  | { kind: 'access'; access: FolderGeneralAccess }
  | { kind: 'grant'; subjectKind: GrantSubjectKind; subject: string; role: ShareRole }
  | { kind: 'ungrant'; subjectKind: GrantSubjectKind; subject: string }
  | { kind: 'link'; role: ShareRole; on: boolean }
  | { kind: 'reset'; role: ShareRole }
  | { kind: 'unguest'; id: string };

/** Checks a whole change of a folder's sharing and turns it into steps; throws before anything changes. */
async function checkChange(ctx: FolderCtx, folder: FolderRow, body: Record<string, unknown>): Promise<Step[]> {
  const steps: Step[] = [];
  if (body.lan !== undefined && body.lan !== false) throw httpError('unsupported', 'A folder has no local network sharing.', { status: 400 });
  if (body.settings !== undefined) throw invalid('A folder has no sharing settings: they are each artifact\'s own.');
  if (body.access !== undefined) {
    if (body.access !== 'restricted' && body.access !== 'link') throw invalid("A folder's access is restricted or link.");
    if (body.access === 'restricted') steps.push({ kind: 'access', access: body.access });
  }
  if (body.members !== undefined) {
    if (!isRecord(body.members)) throw invalid('members is {<member id>: role or null}.');
    const entries = Object.entries(body.members);
    if (entries.length > MAX_MEMBER_CHANGES) throw invalid(`At most ${MAX_MEMBER_CHANGES} members per change.`);
    for (const [id, role] of entries) {
      if (role !== null && !isShareRole(role)) throw invalid('A member role is editor, commenter or viewer (null removes them).');
      const subject = await subjectOf(ctx, { ownerUser: folder.ownerUser }, id, role !== null);
      // A kind of people the site has turned off (`OA_SHARE_PEOPLE`) cannot be added or given another role; it can be removed.
      if (role !== null && !peopleKindOn(ctx.config, subject.subjectKind)) throw peopleKindOff(peopleKindOf(subject.subjectKind), 'folders');
      steps.push(role === null ? { kind: 'ungrant', ...subject } : { kind: 'grant', ...subject, role });
    }
  }
  if (body.links !== undefined) {
    if (!isRecord(body.links)) throw invalid('links is {editor|commenter|viewer: boolean}.');
    for (const [role, on] of Object.entries(body.links)) {
      if (!isShareRole(role) || typeof on !== 'boolean') throw invalid('links is {editor|commenter|viewer: boolean}.');
      if (on && !roleAtLeast(ctx.config.linkMaxRole, role)) throw httpError('not_granted', `Links on this host give at most ${ctx.config.linkMaxRole}.`, { status: 403 });
      steps.push({ kind: 'link', role, on });
    }
  }
  if (body.reset !== undefined) {
    const roles: unknown[] = Array.isArray(body.reset) ? body.reset : [body.reset];
    for (const role of roles) {
      if (!isShareRole(role)) throw invalid('reset lists editor, commenter or viewer.');
      steps.push({ kind: 'reset', role });
    }
  }
  if (body.guests !== undefined) {
    if (!isRecord(body.guests)) throw invalid('guests is {<guest id>: null}.');
    const entries = Object.entries(body.guests);
    if (entries.length > MAX_MEMBER_CHANGES) throw invalid(`At most ${MAX_MEMBER_CHANGES} guests per change.`);
    const known = new Set((await folderGuestsOf(ctx, folder, await folderLinksOf(ctx, folder, 'read'))).map((guest) => guest.id));
    for (const [id, role] of entries) {
      // A guest's role is the link's they came in by: turn links on or off instead.
      if (role !== null) throw invalid("A folder guest's role is its link's: guests is {<guest id>: null} to remove them.");
      if (!known.has(id)) throw httpError('not_found', `No guest ${id} of this folder.`, { status: 404 });
      steps.push({ kind: 'unguest', id });
    }
  }
  // Close access first, but only open it after the requested link switches and resets are in place.
  if (body.access === 'link') steps.push({ kind: 'access', access: body.access });
  return steps;
}

/** A checked change as the plugins see it (the guard `folder.share`). */
function changesOf(steps: readonly Step[]): ShareChanges {
  const changes: ShareChanges = {};
  for (const step of steps) {
    if (step.kind === 'access') changes.access = step.access;
    else if (step.kind === 'grant' || step.kind === 'ungrant') (changes.grants ??= []).push({ subjectKind: step.subjectKind, subject: step.subject, role: step.kind === 'grant' ? step.role : null });
    else if (step.kind === 'link') (changes.links ??= []).push({ role: step.role, enabled: step.on });
    else if (step.kind === 'unguest') (changes.guests ??= []).push({ id: step.id, role: null });
    else (changes.links ??= []).push({ role: step.role, reset: true });
  }
  return changes;
}

/** Applies checked steps in order; the ids of every artifact whose access they changed. */
async function applyChange(ctx: FolderCtx, folder: FolderRow, steps: readonly Step[], by: string): Promise<string[]> {
  const { catalog } = ctx;
  const affected = new Set<string>();
  const add = (change: { affected: string[] } | undefined): void => {
    for (const id of change?.affected ?? []) affected.add(id);
  };
  for (const step of steps) {
    switch (step.kind) {
      case 'access':
        add(await catalog.setFolderGeneralAccess(folder.id, step.access));
        break;
      case 'grant':
        add(await catalog.upsertFolderGrant({ folderId: folder.id, subjectKind: step.subjectKind, subject: step.subject, role: step.role, createdBy: by }));
        break;
      case 'ungrant':
        add(await catalog.removeFolderGrant(folder.id, step.subjectKind, step.subject));
        break;
      case 'link': {
        const link = (await folderLinksOf(ctx, folder, 'configure')).get(step.role);
        if (link) add(await catalog.setFolderLinkEnabled(link.id, step.on));
        break;
      }
      case 'reset': {
        const link = (await catalog.listFolderLinks(folder.id)).find((l) => l.role === step.role);
        if (link) add(await catalog.resetFolderLink(link.id));
        break;
      }
      case 'unguest': {
        const dot = step.id.indexOf('.');
        if (dot > 0) add(await catalog.removeFolderGuest(step.id.slice(0, dot), step.id.slice(dot + 1)));
        else add(await catalog.removeFolderLinkGuest(step.id));
        break;
      }
    }
  }
  return [...affected];
}

/** What an audit entry keeps of a change (no link tokens: there are none in a request). */
function auditDetail(folder: FolderRow, body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { folder: folder.id, owner: folder.ownerUser };
  for (const key of ['access', 'members', 'links', 'reset', 'guests']) if (body[key] !== undefined) out[key] = body[key];
  return out;
}

/** A folder as guards see it. */
export function folderRef(folder: FolderRow): { id: string; name: string; owner: string } {
  return { id: folder.id, name: folder.name, owner: folder.ownerUser };
}

/** Who changes a folder's sharing: a person on the site, or the owner's linked computer (its agent principal). */
export interface FolderShareActor {
  via: 'site' | 'link';
  principal: Principal;
  /** The audit entry's actor. */
  actor: { kind: 'user' | 'agent'; id: string };
  /** The person a grant's `created_by` names. */
  userId: string;
}

/**
 * Checks and applies a change of a folder's sharing (the caller checked that `by` may manage it): `guard` with the
 * change as plugins see it (the caller asks `folder.share`), the audit entry `folder.share`, `folders-changed`, and the
 * access of everything in it worked out again. Nothing happens for a change with no step.
 */
export async function changeFolderShare(ctx: FolderCtx, folder: FolderRow, by: FolderShareActor, body: Record<string, unknown>, guard: (changes: ShareChanges) => Promise<void>): Promise<void> {
  const steps = await checkChange(ctx, folder, body);
  if (steps.length === 0) return;
  await guard(changesOf(steps));
  const affected = await applyChange(ctx, folder, steps, by.userId);
  await ctx.catalog.appendAudit({ actorKind: by.actor.kind, actorId: by.actor.id, action: 'folder.share', detail: { ...auditDetail(folder, body), via: by.via } });
  ctx.events.emit('folders-changed', { id: folder.id });
  await accessChanged(ctx, affected);
}

/** Registers `GET`/`POST /api/open-artifacts.folder.share`. */
export function folderShareRoutes(router: Router<AppCtx>): void {
  router.get(libraryPath(LIBRARY_ROUTES.folderShare), async (request, ctx) => {
    const id = new URL(request.url).searchParams.get('id') ?? '';
    const asker = await folderAsker(request, ctx);
    const { folder, role, facts } = await folderRoleOf(ctx, asker.principal, id);
    if (!folder || !role) throw noFolder();
    return json(await folderShareView(ctx, asker, folder, role, facts));
  });

  router.post(libraryPath(LIBRARY_ROUTES.folderShare), async (request, ctx) => {
    const body = await readJson<unknown>(request, SHARE_BODY_BYTES);
    if (!isRecord(body) || typeof body.id !== 'string') throw invalid('The body is {id, …changes}.');
    const asker = await folderAsker(request, ctx);
    const { folder, role } = await folderRoleOf(ctx, asker.principal, body.id);
    if (!folder || !role) throw noFolder();
    if (!mayManageFolder(asker, role)) throw httpError('not_granted', 'Only its owner changes who may open this folder.', { status: 403 });
    await changeFolderShare(ctx, folder, { via: 'site', principal: asker.principal, actor: { kind: 'user', id: asker.person.id }, userId: asker.person.id }, body as Record<string, unknown> & Partial<FolderShareRequest>, (changes) =>
      guards.folderShare(ctx, asker.principal, { folder: folderRef(folder), changes, via: 'site' }),
    );
    const after = await folderRoleOf(ctx, asker.principal, folder.id);
    if (!after.folder || !after.role) throw noFolder();
    return json(await folderShareView(ctx, asker, after.folder, after.role, after.facts));
  });
}

// ---- /s/<token> of a folder's link ------------------------------------------------------------------------------

const WORDS = {
  en: {
    invited: (what: string) => `You were invited to ${what} what is in this folder.`,
    confirm: (who: string) => `Open it as ${who}? Your account joins this folder through the link.`,
    open: 'Open it',
    yourName: 'Your name (others see it on your comments and edits)',
    note: 'This browser keeps your place; the owner can remove it at any time.',
    signIn: 'Have an account? Sign in instead.',
    roles: { editor: 'edit', commenter: 'comment on', viewer: 'view' } as Record<ShareRole, string>,
  },
  zh: {
    invited: (what: string) => `你被邀请${what}这个文件夹里的内容。`,
    confirm: (who: string) => `以 ${who} 的身份打开？你的账号会通过这个链接加入这个文件夹。`,
    open: '打开',
    yourName: '你的名字（别人会在你的评论和编辑上看到它）',
    note: '这个浏览器会记住你的身份；所有者可以随时移除。',
    signIn: '有账号？改为登录。',
    roles: { editor: '编辑', commenter: '评论', viewer: '查看' } as Record<ShareRole, string>,
  },
} satisfies Record<PageLanguage, unknown>;

/**
 * `/s/<token>` for a folder's link. While it works (on, at most the host's link role, its folder there with general
 * access `link`), a signed-in person joins (a `folder_guests` row; nothing when they already have at least its role)
 * and goes to the folder's page. Anyone else, as at an artifact's link: `GET` shows the name form (straight to the
 * folder for a guest already in through this link); `POST` joins (a `guests` row on the folder's id) and sets the
 * folder's guest cookie. With `OA_GUESTS=false` they sign in first and come back here. A link that does not work
 * answers as an artifact's that does not.
 */
export async function folderLinkVisit(request: Request, ctx: AppCtx, link: FolderLinkRecord, lang: PageLanguage): Promise<Response> {
  const folder = link.enabled && roleAtLeast(ctx.config.linkMaxRole, link.role) ? await ctx.catalog.getFolder(link.folderId) : undefined;
  if (!folder || folder.generalAccess !== 'link') return goneLink(lang);
  const auth = await authenticate(request, ctx, { folderId: folder.id });
  const person = personOf(auth.principal);
  const here = new URL(request.url);
  const to = folderPagePath(folder.id);
  const role = capRole(link.role, ctx.config.linkMaxRole);
  if (!person || auth.principal.kind !== 'user') {
    if (!guestsOn(ctx.config)) return signInRedirect(here.pathname);
    return folderGuestVisit(request, ctx, { link, folder, role, to, lang, current: auth.principal });
  }
  const asker = await folderAsker(request, ctx);
  const now = (await folderRoleOf(ctx, asker.principal, folder.id)).role;
  if (now && roleAtLeast(now, role)) return redirect(to);
  // A GET joins only when it is the person's own visit (a top-level navigation not started by a sibling host of the
  // same site); anything else gets a page that asks, whose button posts back here (a write: same-origin only).
  if (request.method !== 'POST' && (!isTopLevelNavigation(request) || fetchSite(request) === 'same-site')) {
    const w = WORDS[lang];
    return htmlPage({
      title: folder.name,
      lang,
      body:
        `<h1>${escapeHtml(folder.name)}</h1><p>${escapeHtml(w.invited(w.roles[role]))}</p>` +
        `<p>${escapeHtml(w.confirm(person.name))}</p><form method="post"><button type="submit">${escapeHtml(w.open)}</button></form>`,
    });
  }
  const joined = await ctx.catalog.joinFolderGuest(link.id, person.id);
  await ctx.catalog.appendAudit({ actorKind: 'user', actorId: person.id, action: 'folder.join', detail: { folder: folder.id, role, via: 'link' } });
  ctx.events.emit('folders-changed', { id: folder.id });
  await accessChanged(ctx, joined.affected);
  return redirect(to);
}

/** `/s/<token>` of a folder's link for someone not signed in, while guests are on (see {@link folderLinkVisit}). */
async function folderGuestVisit(
  request: Request,
  ctx: AppCtx,
  visit: { link: FolderLinkRecord; folder: FolderRow; role: ShareRole; to: string; lang: PageLanguage; current: Principal },
): Promise<Response> {
  const { link, folder, role, to, lang, current } = visit;
  if (request.method !== 'POST') {
    if (current.kind === 'guest' && current.link === link.id) return redirect(to);
    const w = WORDS[lang];
    const url = new URL(request.url);
    const signIn = `${SIGN_IN_PATH}?${new URLSearchParams({ return_to: url.pathname + url.search })}`;
    const name = current.kind === 'guest' ? current.name : '';
    return htmlPage({
      title: folder.name,
      lang,
      body:
        `<h1>${escapeHtml(folder.name)}</h1><p>${escapeHtml(w.invited(w.roles[role]))}</p>` +
        `<form method="post"><label for="n">${escapeHtml(w.yourName)}</label>` +
        `<input id="n" name="name" maxlength="${MAX_GUEST_NAME}" value="${escapeHtml(name)}" required autofocus autocomplete="name">` +
        `<button type="submit">${escapeHtml(w.open)}</button></form>` +
        `<p class="note">${escapeHtml(w.note)}</p><p class="note"><a href="${escapeHtml(signIn)}">${escapeHtml(w.signIn)}</a></p>`,
    });
  }
  // POST: the same-origin check already ran for every write (a form from another site cannot make someone join).
  const form = await readForm(request);
  const name = cleanGuestName(form.get('name')) || 'Guest';
  const { guest, secret, affected } = await ctx.catalog.joinFolderLinkGuest(link.id, name);
  await ctx.catalog.appendAudit({ actorKind: 'guest', actorId: guest.id, action: 'folder.join', detail: { folder: folder.id, role, via: 'link' } });
  ctx.log(`sharing ${folder.id}: ${guest.name} joined as ${role}`);
  await accessChanged(ctx, affected);
  const cookie = folderGuestCookie(ctx.config, folder.id);
  return redirect(to, [serializeCookie(cookie.name, secret, cookie.options)]);
}
