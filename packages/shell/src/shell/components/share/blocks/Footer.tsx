/**
 * A card's footer: Stop sharing (which asks first; an artifact in shared folders with a link of its own is asked whether
 * to stop everywhere or keep it in its folders), who this computer is signed in as there (for each way, where they
 * differ), the site's own page of every share, and Sign out. This network's card says instead that its links travel as
 * plain HTTP.
 */

import type { ShareSiteView } from '@openartifactsai/protocol';
import { LoaderCircle } from 'lucide-react';
import { useContext } from 'react';
import { Button } from '@openartifactsai/ui';
import { t } from '../../../../lib/i18n.ts';
import { hostLabel } from '../../../../lib/publish.ts';
import { accountLines, isLocal, siteName, stopChoices } from '../../../../lib/share-targets.ts';
import { signOutSite, stopShare } from '../../../share-actions.ts';
import { useShell } from '../../../store.ts';
import { LayersContext, OutLink } from '../parts.tsx';

export function CardFooter({ card }: { card: ShareSiteView }) {
  const layers = useContext(LayersContext);
  const busy = useShell((state) => state.sharing.busy);
  const site = card.site.id;
  const local = isLocal(card);
  const target = card.target;
  const name = local ? t('siteLocal') : siteName(card.site);
  const host = card.site.url ? hostLabel(card.site.url) : name;
  const stopping = busy === `${site}:stop`;
  const accounts = !local ? accountLines(card.site) : [];
  const inFolders = !local && !!target?.folders?.length;
  const title = t('stopTitleSite', { site: name });
  const ask = (): void =>
    layers.ask(
      local
        ? { title: t('stopLocalTitle'), body: t('stopLocalBody'), ok: t('wsStop'), run: () => void stopShare(site) }
        : target?.sync === 'live'
          ? {
              title,
              body: inFolders ? `${t('unpubBody', { host })} ${t('stopLeavesFolders')}` : t('unpubBody', { host }),
              ok: inFolders ? t('stopEverywhere') : t('wsStop'),
              run: () => void stopShare(site),
            }
          : stopChoices(target).includes('keep')
            ? // In shared folders, with a link of its own: stop everywhere, or keep it in its folders.
              { title, body: t('stopFolderBody', { site: name }), ok: t('stopEverywhere'), run: () => void stopShare(site), alt: { label: t('stopKeep'), run: () => void stopShare(site, true) } }
            : inFolders
              ? { title, body: t('stopOnlyInFolders', { site: name }), ok: t('stopEverywhere'), run: () => void stopShare(site) }
              : { title, body: t('wsStopBody'), ok: t('wsStop'), run: () => void stopShare(site) },
    );
  const way = (sync: 'snapshot' | 'live' | null, who: string): string => (sync ? t('wsAccountWay', { way: t(sync === 'snapshot' ? 'syncSnapshot' : 'syncLive'), name: who }) : who);
  const signedInAs =
    accounts.length > 1 ? t('wsAccountTwo', { host, list: accounts.map((line) => way(line.sync, line.name)).join(' · ') }) : accounts[0] ? t('wsAccount', { host, name: accounts[0].name }) : '';
  const security = local && !!card.local?.lan;
  // Nothing to say: no footer, so its margin adds no space under the card's last row.
  if (!security && !target && !signedInAs) return null;
  return (
    <footer data-share-block="footer" className="mt-3">
      {security ? (
        <p data-share-security="" className="mb-2 mt-0 text-xs text-fg-muted">
          {t('plainHttp')}
        </p>
      ) : null}
      {target ? (
        <div className="flex justify-end">
          <Button
            size="lg"
            variant="ghost"
            tone="danger"
            disabled={!!busy}
            data-share-stop={site}
            icon={stopping ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
            onClick={ask}
          >
            {stopping ? t('wsStopping') : t('wsStop')}
          </Button>
        </div>
      ) : null}
      {signedInAs ? (
        <div data-share-account={site} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2 text-xs text-fg-muted">
          <span className="min-w-0 flex-1 break-words">
            {signedInAs}
          </span>
          {card.site.account_url ? (
            <OutLink href={card.site.account_url} data-share-manage-all={site}>
              {t('wsManageAll')}
            </OutLink>
          ) : null}
          <button type="button" data-share-signout={site} disabled={!!busy} className="text-accent hover:underline disabled:opacity-45" onClick={() => void signOutSite(site)}>
            {t('wsSignOut')}
          </button>
        </div>
      ) : null}
    </footer>
  );
}
