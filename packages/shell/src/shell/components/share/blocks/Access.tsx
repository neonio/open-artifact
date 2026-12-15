/**
 * A card's general access: who can open it without being named.
 *
 * - This network keeps its two choices: this computer only, or anyone on the network with a link (and where it can
 *   be opened).
 * - A site offers exactly the levels it has (`accessChoices`): a select of those, or the level as text where it is
 *   read-only here.
 */

import type { GeneralAccess, ShareView } from '@openartifactsai/protocol';
import { Lock, Network } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@openartifactsai/ui';
import { t } from '../../../../lib/i18n.ts';
import { shownAddresses } from '../../../model.ts';
import { accessWords } from '../../../../lib/share-targets.ts';
import { ACCESS_ICON, Circle, Label, PanelMenu, ROW, selectTrigger } from '../parts.tsx';
import type { ShareChange } from './People.tsx';

/** This network: only this computer, or anyone on the network with a link; where it can be opened. */
export function NetworkAccess({ view, change }: { view: ShareView; change: ShareChange }) {
  const addresses = shownAddresses(view);
  const where = view.lan ? (view.addresses?.length ? t('onNetworkAt', { addresses: addresses.join(' · ') }) : t('noAddress')) : t('whereOff');
  const port = view.port ? `:${view.port}` : '';
  return (
    <div className={cn(ROW, 'items-start')}>
      <Circle>{view.lan ? <Network className="size-4" /> : <Lock className="size-4" />}</Circle>
      <div className="min-w-0 flex-1 pt-0.5">
        <PanelMenu
          align="start"
          trigger={selectTrigger(view.lan ? t('onLan') : t('onlyThisComputer'), { 'aria-label': t('generalAccess') }, true)}
          items={[
            { key: 'here', label: t('onlyThisComputer'), sub: t('onlyHereSub'), checked: !view.lan, run: () => view.lan && void change({ lan: false }) },
            { key: 'lan', label: t('onLan'), sub: t('onLanSub'), checked: view.lan, run: () => !view.lan && void change({ lan: true }) },
          ]}
        />
        <div className="break-words text-xs text-fg-muted">{where}</div>
        {view.lan && view.tailnet ? <div className="mt-0.5 break-words text-xs text-fg-muted">{t('onTailnet', { address: `${view.tailnet.address}${port}` })}</div> : null}
      </div>
    </div>
  );
}

/**
 * A site's general access: a select of `choices` (the levels the site offers), or, with `onPick` absent, the level
 * as text. A level the site does not offer is never in the list.
 */
export function SiteAccess({ current, choices, onPick, signedIn = false }: {
  current: GeneralAccess;
  choices: readonly GeneralAccess[];
  onPick?: ((access: GeneralAccess) => void) | undefined;
  /** A link works only for people signed in to the site: `link` reads "Anyone signed in with the link". */
  signedIn?: boolean;
}) {
  const pickable = !!onPick && choices.length > 1;
  const words = (access: GeneralAccess) => accessWords(access, signedIn);
  return (
    <div className={cn(ROW, 'items-start')} data-share-access={current} data-share-signed-in-only={signedIn ? 'true' : undefined}>
      <Circle>{ACCESS_ICON[current]}</Circle>
      <div className="min-w-0 flex-1 pt-0.5">
        {pickable ? (
          <PanelMenu
            align="start"
            trigger={selectTrigger(t(words(current).name), { 'aria-label': t('generalAccess') }, true)}
            items={choices.map((access) => ({
              key: access,
              label: t(words(access).name),
              sub: t(words(access).note),
              checked: access === current,
              run: () => {
                if (access !== current) onPick(access);
              },
            }))}
          />
        ) : (
          <div className="flex min-h-8 items-center font-medium" aria-label={t('generalAccess')}>
            {t(words(current).name)}
          </div>
        )}
        <div className="break-words text-xs text-fg-muted">{t(words(current).note)}</div>
      </div>
    </div>
  );
}

/** The block: its label and one of the two above. */
export function AccessBlock({ children, direct }: { children: ReactNode; direct?: boolean }) {
  return (
    <section data-share-block="access">
      <Label>{t(direct ? 'directAccess' : 'generalAccess')}</Label>
      {children}
    </section>
  );
}
