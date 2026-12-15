/**
 * Sharing a library folder on a site, as the home page's Share dialog reads and changes it: `GET` and `POST
 * folder.share` (`FolderShareView`, `FolderShareRequest`). The dialog draws it with the Share panel's own parts
 * (components/CloudShare.tsx), which take an artifact's share view: {@link folderShareAsView} makes one. Pure: no DOM,
 * no store, so it runs under `node --test`.
 */

import {
  LIBRARY_ROUTES,
  type CloudMember,
  type FolderGeneralAccess,
  type FolderShareInherited,
  type FolderShareRequest,
  type FolderShareView,
  type ShareGuest,
  type ShareRequest,
  type ShareView,
} from '@openartifactsai/protocol';
import { applyCloudChange } from './cloud.ts';

/** A change of a folder's sharing, without the folder's id (the dialog's). */
export type FolderShareChange = Omit<FolderShareRequest, 'id'>;

/** The general access a folder takes: only the people added, or anyone with one of its links (no `public`). */
export const FOLDER_ACCESS: readonly FolderGeneralAccess[] = ['restricted', 'link'];

/**
 * A folder's share view as the Share panel's parts read an artifact's: its links, and its share as `cloud` (with the
 * two settings an artifact has and a folder does not, off; the parts for them are not drawn).
 */
export function folderShareAsView(view: FolderShareView): ShareView {
  return {
    lan: false,
    links: view.links,
    cloud: { ...view.cloud, settings: { viewersCanExport: false, editorsCanAskAgent: false } },
  };
}

/**
 * What a change asks of a folder: its members, general access (`restricted` or `link`), links on or off, links reset,
 * and guests removed. The parts of an artifact's change a folder does not have (the local network, a guest's new role,
 * settings, `public`) are left out.
 */
export function folderShareChange(change: Omit<ShareRequest, 'id'>): FolderShareChange {
  const removed = Object.entries(change.guests ?? {}).filter(([, role]) => role === null);
  return {
    ...(change.access === 'restricted' || change.access === 'link' ? { access: change.access } : {}),
    ...(change.members ? { members: change.members } : {}),
    ...(change.links ? { links: change.links } : {}),
    ...(change.reset?.length ? { reset: change.reset } : {}),
    ...(removed.length ? { guests: Object.fromEntries(removed.map(([id]) => [id, null])) } : {}),
  };
}

/**
 * The people who came in through the folder's links, in the order the artifact's Share panel lists its guests: online
 * first, then the one seen (or joined) last.
 */
export function folderGuests(view: Pick<FolderShareView, 'guests'>): ShareGuest[] {
  return [...(view.guests ?? [])].sort((a, b) => Number(b.online) - Number(a.online) || (b.seen ?? b.joined).localeCompare(a.seen ?? a.joined));
}

/**
 * The view as it will be once `change` is done, to show at once (the site's answer replaces it): members added by
 * address show as pending until the site says who they are.
 */
export function applyFolderShareChange(view: FolderShareView, change: FolderShareChange): FolderShareView {
  const shown = applyCloudChange(folderShareAsView(view), change);
  const cloud = shown.cloud!;
  return { ...view, links: shown.links, cloud: { ...view.cloud, members: cloud.members, access: cloud.access === 'link' ? 'link' : 'restricted' } };
}

/** One folder above this one whose sharing reaches it, as the dialog lists it. */
export interface InheritedAccess {
  id: string;
  name: string;
  /** Anyone with one of its links gets in (its general access is `link`). */
  link: boolean;
  /** The people it is shared with; empty when it is shared by its link only. */
  members: CloudMember[];
}

/**
 * The folders above whose sharing reaches this one, nearest first, as the dialog lists them: each one's people, and
 * whether its link lets anyone in. One that adds nobody is left out.
 */
export function inheritedAccess(inherited: readonly FolderShareInherited[]): InheritedAccess[] {
  return inherited
    .map((above) => ({ id: above.id, name: above.name, link: above.link ?? (above.access === 'link'), members: above.members }))
    .filter((above) => above.link || above.members.length > 0);
}

/** The folder share view a `GET`/`POST folder.share` answers, checked enough to draw: null when it is not one. */
export function folderShareViewOf(value: unknown): FolderShareView | null {
  const v = value as Partial<FolderShareView> | null;
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !v.cloud || typeof v.cloud !== 'object' || !Array.isArray(v.cloud.members)) return null;
  return {
    id: v.id,
    name: typeof v.name === 'string' ? v.name : '',
    links: v.links && typeof v.links === 'object' ? v.links : {},
    cloud: { ...v.cloud, access: v.cloud.access === 'link' ? 'link' : 'restricted' },
    inherited: Array.isArray(v.inherited) ? v.inherited : [],
    ...(Array.isArray(v.guests) ? { guests: v.guests.filter((g) => !!g && typeof g.id === 'string' && typeof g.name === 'string') } : {}),
    ...(v.signIn === true ? { signIn: true as const } : {}),
    ...(Array.isArray(v.people) ? { people: v.people } : {}),
  };
}

/** The site's words when a folder share route refuses (`message`), else the status. */
async function failure(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => ({}))) as { message?: unknown };
  return new Error(typeof body.message === 'string' && body.message ? body.message : `HTTP ${response.status}`);
}

/** The folder share route's address (`?id=` for a read). */
export const folderShareUrl = (id?: string): string =>
  `/api/open-artifacts.${LIBRARY_ROUTES.folderShare}${id === undefined ? '' : `?${new URLSearchParams({ id })}`}`;

/** Reads a folder's sharing (`GET folder.share?id=`); throws the site's words. */
export async function readFolderShare(id: string, fetcher: typeof fetch = (...args) => fetch(...args)): Promise<FolderShareView> {
  const response = await fetcher(folderShareUrl(id), { cache: 'no-store' });
  if (!response.ok) throw await failure(response);
  const view = folderShareViewOf(await response.json());
  if (!view) throw new Error('The site answered no folder share.');
  return view;
}

/** Changes a folder's sharing (`POST folder.share`, same-origin JSON) and answers the view after it; throws the site's words. */
export async function sendFolderShare(id: string, change: FolderShareChange, fetcher: typeof fetch = (...args) => fetch(...args)): Promise<FolderShareView> {
  const body: FolderShareRequest = { id, ...change };
  const response = await fetcher(folderShareUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw await failure(response);
  const view = folderShareViewOf(await response.json());
  if (!view) throw new Error('The site answered no folder share.');
  return view;
}

