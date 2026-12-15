/** Named people on a page, shared by the site's two frame engines. */
import type { CurrentAccess, PrincipalRef } from './authz/access.ts';
import { folderRoles } from './authz/folders.ts';
import { grantActive, maxRole } from './authz/roles.ts';
import type { Catalog } from './catalog/catalog.ts';
import type { FolderFacts } from './catalog/folders.ts';
import { pageHostMatches } from './page-host.ts';
import type { ArtifactRole, GrantRecord, HostConfig, UserRecord } from './types.ts';

type FrameLevel = 'owner' | 'admin' | 'view';
interface FramePerson extends Pick<UserRecord, 'id' | 'name' | 'email'> {
  avatarUrl: string | null;
  color: string;
  level: FrameLevel;
}

/** A level of the frame core for a role on the site. */
export function frameLevelOf(role: ArtifactRole): { level: FrameLevel; canComment: boolean } {
  switch (role) {
    case 'owner':
      return { level: 'owner', canComment: true };
    case 'editor':
      return { level: 'admin', canComment: true };
    case 'commenter':
      return { level: 'view', canComment: true };
    default:
      return { level: 'view', canComment: false };
  }
}

const COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#ab6400'];
/** A person's colour, by id. */
export function frameColorOf(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length]!;
}

async function pageShares(catalog: Catalog, id: string): Promise<{ direct: GrantRecord[]; facts: FolderFacts }> {
  const [direct, folderId] = await Promise.all([catalog.listGrants(id), catalog.artifactFolderId(id)]);
  const facts = await catalog.folderChainsAccess(folderId ? [folderId] : []);
  return { direct, facts };
}

/**
 * Each named person's strongest role on this page or a folder the caller may see. Never expand groups, domains or
 * link visitors. The page's user capability adds the viewer independently, even if they have no named grant.
 */
export async function framePeople(catalog: Catalog, config: HostConfig, access: CurrentAccess, now: Date): Promise<FramePerson[]> {
  const { artifact, principal } = access;
  const members = new Map<string, { role: ArtifactRole; showEmail: boolean }>();
  const add = (id: string, role: ArtifactRole, viewerRole: ArtifactRole | null): void => {
    if (!viewerRole) return;
    const prior = members.get(id);
    // A page's email scope cannot reveal an address hidden from this viewer in the source's sharing settings.
    const showEmail = prior?.showEmail || (principal.kind === 'user' && viewerRole === 'owner');
    members.set(id, { role: maxRole(prior?.role, role)!, showEmail });
  };
  add(artifact.ownerUser, 'owner', access.role);
  // As in the Share panel, guests and anonymous visitors may see the owner but no collaborator roster.
  // FrameCore adds the viewer themselves.
  if (principal.kind !== 'guest' && principal.kind !== 'anonymous') {
    const { direct, facts } = await pageShares(catalog, artifact.id);
    const resolve = folderRoles(principal, facts, config, now);
    const at = now.toISOString();
    for (const grant of [...direct, ...facts.grants]) {
      if (grant.subjectKind !== 'user' || !grantActive(grant, config, at)) continue;
      add(grant.subject, grant.role, 'folderId' in grant ? resolve(grant.folderId).role : access.role);
    }
    // One owner for the whole tree. They edit what someone else put in it.
    const folder = facts.folders[0];
    if (folder) add(folder.ownerUser, 'editor', resolve(folder.id).role);
  }

  const users = await catalog.getUsers([...members.keys()]);
  const people: FramePerson[] = [];
  for (const [id, { role, showEmail }] of members) {
    const user = users.get(id);
    if (!user || user.disabledAt !== null) continue;
    people.push({ id, name: user.name, email: showEmail ? user.email : null, avatarUrl: user.avatar, color: frameColorOf(id), level: frameLevelOf(role).level });
  }
  return people;
}

/**
 * A missing index entry: identify a candidate only. Signed-in folder link holders are candidates here even though
 * the page cannot list them. The caller still checks live access and the current epoch before serving anything.
 */
export async function recoverPageReader(catalog: Catalog, config: HostConfig, id: string, opaque: string): Promise<PrincipalRef | null> {
  const artifact = await catalog.getArtifact(id);
  if (!artifact || artifact.trashedAt !== null) return null;
  const [epoch, { direct, facts }] = await Promise.all([catalog.siteEpoch(), pageShares(catalog, id)]);
  const candidates = new Set([artifact.ownerUser]);
  for (const grant of [...direct, ...facts.grants]) if (grant.subjectKind === 'user') candidates.add(grant.subject);
  for (const folder of facts.folders) candidates.add(folder.ownerUser);
  for (const guest of facts.guests) candidates.add(guest.userId);
  for (const userId of candidates) {
    const ref = { kind: 'user', id: userId } as const;
    if (await pageHostMatches(config.signingKeys, opaque, id, ref, epoch)) return ref;
  }
  return null;
}
