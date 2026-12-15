/**
 * The "shared" mark is about access by someone besides the owner, not the role of the person asking. Compute it
 * in the list query itself (including folders the person cannot see), without reading names, tokens or whole
 * subtrees. Detail and panel queries use the same expressions. These do not grant anyone a role.
 */
import { peopleKindOn, roleAtLeast, type RoleConfig } from '../authz/roles.ts';
import type { SqlValue } from '../types.ts';
import { chainCte } from './folders.ts';

export interface SharingPolicy {
  config: RoleConfig;
  at: string;
}

type Expression = { sql: string; params: SqlValue[] };

/**
 * A direct grant or link on a row. A link above today's cap cannot admit new people, but still counts when it gives
 * access to someone who already joined (at most the cap). Anonymous guests of either kind are in guests.
 */
function sharedHere(table: 'artifacts' | 'folders', { config, at }: SharingPolicy, owner: 'folders.owner_user' | 'artifacts.owner_user'): Expression {
  const isFolder = table === 'folders';
  const prefix = isFolder ? 'folder_' : '';
  const key = isFolder ? 'folder_id' : 'artifact_id';
  const kinds = (['user', 'email', 'domain', 'group'] as const).filter((kind) => peopleKindOn(config, kind));
  const roles = (['editor', 'commenter', 'viewer'] as const).filter((role) => roleAtLeast(config.linkMaxRole, role));
  const sql = `(
    EXISTS (SELECT 1 FROM ${prefix}grants g WHERE g.${key} = ${table}.id
      AND (g.expires_at IS NULL OR g.expires_at > ?) AND g.subject_kind IN (SELECT value FROM json_each(?))
      AND (g.subject_kind <> 'user' OR (g.subject <> ${owner} AND EXISTS (SELECT 1 FROM users u WHERE u.id = g.subject AND u.disabled_at IS NULL))))
    OR (${table}.general_access <> 'restricted' AND EXISTS (
      SELECT 1 FROM ${prefix}links l WHERE l.${key} = ${table}.id AND l.enabled = 1 AND (
        l.role IN (SELECT value FROM json_each(?))
        OR EXISTS (SELECT 1 FROM ${prefix}guests s JOIN users u ON u.id = s.user_id
          WHERE s.link_id = l.id AND u.id <> ${owner} AND u.disabled_at IS NULL)
        OR (? AND EXISTS (SELECT 1 FROM guests a WHERE a.link_id = l.id AND a.user_id IS NULL))
      )))
  )`;
  return { sql, params: [at, JSON.stringify(kinds), JSON.stringify(roles), config.guests === false ? 0 : 1] };
}

/** Shares on a folder itself. For an artifact's inherited access, exclude the artifact owner instead. */
export function folderSharing(policy: SharingPolicy, onArtifact = false): Expression {
  return sharedHere('folders', policy, onArtifact ? 'artifacts.owner_user' : 'folders.owner_user');
}

/** Every artifact has at most one chain. A different owner of that tree edits its contents, even with no grants. */
export function artifactSharing(policy: SharingPolicy): Expression {
  const direct = sharedHere('artifacts', policy, 'artifacts.owner_user');
  const folder = folderSharing(policy, true);
  const chain = chainCte('SELECT artifacts.folder_id, 0 WHERE artifacts.folder_id IS NOT NULL');
  const sql = `(artifacts.trashed_at IS NULL AND (
    (artifacts.general_access = 'public' AND ?) OR ${direct.sql}
    OR EXISTS (WITH RECURSIVE ${chain}
      SELECT 1 FROM oa_chain JOIN folders ON folders.id = oa_chain.id
      WHERE (folders.owner_user <> artifacts.owner_user AND EXISTS (SELECT 1 FROM users u WHERE u.id = folders.owner_user AND u.disabled_at IS NULL))
        OR ${folder.sql})
  ))`;
  return { sql, params: [policy.config.publicAccess ? 1 : 0, ...direct.params, ...folder.params] };
}
