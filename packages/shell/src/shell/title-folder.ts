/** An artifact's current library folder. Where the person came from and the path on disk are separate. */
import type { ArtifactView, FolderView, ShellBoot } from '@openartifactsai/protocol';
import { ownsOnSite } from '../lib/cloud.ts';

type FolderBoot = Pick<ShellBoot, 'cloud' | 'typeServer' | 'snapshot'>;

/** An embedded view has its own navigation. A guest has no personal library. */
export function hasTitleFolders(boot: FolderBoot, hosted: boolean): boolean {
  return !hosted && !boot.snapshot && !boot.typeServer && (!boot.cloud || !!boot.cloud.user);
}

/** The site can grant access to just this artifact. Never infer a parent from an address or a previous visit. */
export function titleFolder(boot: FolderBoot, artifact: Pick<ArtifactView, 'role' | 'folderId'>, folders: readonly FolderView[]) {
  const folder = folders.find((f) => f.id === artifact.folderId && f.name.trim());
  const canMove = !boot.cloud || (ownsOnSite(boot) && artifact.role === 'owner');
  return { folder, canMove };
}

/** A reading link survives a move to the same folder or any of its descendants. */
export function stillInFolder(source: string, destination: FolderView | undefined): boolean {
  return destination?.id === source || !!destination?.path.some((parent) => parent.id === source);
}
