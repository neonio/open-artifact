/** Open the current library folder or move this artifact with the library's own destination and access dialogs. */
import { FolderInput, FolderOpen } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  MoveConfirmDialog, MoveDialog, folderLabel, moveFailure, pageView, sendMove,
  type FolderList, type PageArtifact,
} from '@openartifactsai/library-page';
import { MOVE_DIALOG_CSS } from '@openartifactsai/library-page/styles';
import type { FolderMovePreview } from '@openartifactsai/protocol';
import { MenuItem, toast } from '@openartifactsai/ui';
import { folderListHref, keepReadingArtifact, readingFolder } from '../../home/folder-address.ts';
import { daemonApi } from '../../home/library/page.ts';
import { siteApi, siteWords } from '../../home/site-library.ts';
import { locale, t } from '../../lib/i18n.ts';
import { refreshArtifact } from '../actions.ts';
import { embedded } from '../bridge.ts';
import { useBoot, useShell } from '../store.ts';
import { hasTitleFolders, stillInFolder, titleFolder } from '../title-folder.ts';
import { holdsView } from '../view-channel.ts';

const words = siteWords(locale, t);

interface Move {
  artifact: PageArtifact;
  list: FolderList;
  busy: boolean;
  confirm?: { to: string | null; preview: FolderMovePreview; stale: boolean };
}

export function useTitleFolder() {
  const boot = useBoot();
  const hosted = useShell((s) => !!s.host);
  const [inView] = useState(() => embedded || holdsView(boot.id));
  const allowed = hasTitleFolders(boot, hosted || inView);
  const site = !!boot.cloud;
  const routes = useMemo(() => allowed ? (site ? siteApi({ folders: true }) : daemonApi()).folders : undefined, [allowed, site]);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const [list, setList] = useState<FolderList | 'failed'>();
  const artifact = useShell((s) => s.artifact);
  const [move, setMove] = useState<Move>();

  function refresh() {
    // Open immediately, without leaving the previous visit's name or actions visible while these reads are pending.
    const generation = ++request.current;
    setList(undefined);
    const detail = refreshArtifact();
    if (!routes) return;
    void Promise.all([detail, routes.list().catch(() => null)]).then(([record, result]) => {
      if (generation === request.current) setList(record && result ? result : 'failed');
    });
  }

  if (!routes) return { trigger, refresh };
  if (list === 'failed') return {
    trigger, refresh,
    items: <MenuItem stays icon={<FolderOpen className="size-3.5" />} onSelect={refresh}>{t('folderListRetry')}</MenuItem>,
  };
  if (!list || !artifact || artifact.id !== boot.id) return { trigger, refresh };
  const { folder, canMove } = titleFolder(boot, artifact, list.folders);
  const label = folder && t('openContainingFolder', { name: folder.name });
  const items = (
    <>
      {folder && (
        <MenuItem icon={<FolderOpen className="size-3.5" />} data={{ 'data-open-folder': folder.id }}
          onSelect={() => location.assign(folderListHref(folder.id, site))} title={label}>
          <span className="block max-w-60 truncate">{label}</span>
        </MenuItem>
      )}
      {canMove && (
        <MenuItem icon={<FolderInput className="size-3.5" />} data={{ 'data-move-artifact': artifact.id }}
          onSelect={() => setMove({ artifact: pageView(artifact, ''), list, busy: false })}>
          {words('folder.moveToDialog')}
        </MenuItem>
      )}
    </>
  );

  if (!move || !canMove || move.artifact.id !== boot.id) return { trigger, refresh, items };

  // Keep the original location through confirmation. The server rejects a concurrent move or returns a new preview.
  const what = { kind: 'artifact' as const, id: move.artifact.id };
  const { confirm, busy } = move;
  const close = () => setMove(undefined);
  const submit = async (to: string | null, publish?: boolean) => {
    if (busy) return;
    setMove({ ...move, busy: true });
    const from = move.artifact.folderId ?? null;
    const result = await sendMove(routes, { what, from, to }, confirm?.preview.digest, publish);
    if (result.status === 'waiting') {
      setMove({ ...move, busy: false, confirm: { to, preview: result.preview, stale: !!confirm } });
      return;
    }
    if (site && result.status === 'moved') {
      const source = readingFolder(location.pathname, what.id);
      if (source) {
        const inside = stillInFolder(source, move.list.folders.find((f) => f.id === to));
        keepReadingArtifact(window, what.id, inside);
        if (!inside) document.body.setAttribute('data-left-folder', '');
      }
    }
    close();
    const name = (id: string | null) => folderLabel(move.list.folders.find((f) => f.id === id), words);
    const title = result.status === 'failed' ? moveFailure(result.error, words, move.artifact.title, move.list.limits)
      : to === null ? words('folder.movedOut', { from: name(from) }) : words('folder.movedTo', { to: name(to) });
    toast.add({ title });
    void refreshArtifact();
  };

  const common = { t: words, busy, returnFocus: trigger.current, onClose: close };
  const dialog = createPortal(
    <div className="oa-shell-move">
      <style>{MOVE_DIALOG_CSS}</style>
      {confirm ? (
        <MoveConfirmDialog {...common} kind="artifact" what={move.artifact.title} preview={confirm.preview}
          stale={confirm.stale} onConfirm={(publish) => void submit(confirm.to, publish)} />
      ) : (
        <MoveDialog {...common} {...move.list} what={what} artifacts={[move.artifact]} onMove={(to) => void submit(to)} />
      )}
    </div>,
    document.body,
  );
  return { trigger, refresh, items, dialog };
}
