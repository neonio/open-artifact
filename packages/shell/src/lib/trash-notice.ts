/** Carry the library's Undo across the navigation from the Shell, once, within this tab and account. */
import type { PageActions, Translate } from '@openartifactsai/library-page';

const KEY = 'open-artifacts.trash-notice';
type Tab = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Notice = { id: string; title: string; account: string | null; at: number };

export function rememberTrash(id: string, title: string, account: string | null, tab?: Tab): void {
  try {
    (tab ?? sessionStorage).setItem(KEY, JSON.stringify({ id, title, account, at: Date.now() } satisfies Notice));
  } catch {
    // Storage may be blocked. The move to the trash has already succeeded.
  }
}

/** A null account denotes this computer's library. Never offer another person's restore, even after switching back. */
export function offerUndo(account: string | null, t: Translate, show: PageActions['showToast'], tab?: Tab): void {
  let notice: Notice;
  try {
    const storage = tab ?? sessionStorage;
    const raw = storage.getItem(KEY);
    if (!raw) return;
    storage.removeItem(KEY);
    notice = JSON.parse(raw);
  } catch {
    return;
  }
  if (!notice || notice.account !== account || typeof notice.id !== 'string' || !notice.id || typeof notice.title !== 'string' || !Number.isFinite(notice.at)) return;
  // Drop an abandoned navigation. The usual ten seconds to undo start when the notice appears.
  const age = Date.now() - notice.at;
  if (age < 0 || age > 30_000) return;
  show(t(account === null ? 'toast.removed' : 'toast.deleted', { title: notice.title }), 'info', notice.id);
}
