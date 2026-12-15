/**
 * A card's links, widest role first (editor, commenter, viewer).
 *
 * - Where this panel changes the share (this network, a live site managed from here, a site's own Shell): Copy link
 *   or Turn on, and a ⋯ menu to turn it off or reset it (`LinkRow`).
 * - Elsewhere: the link to copy when there is one (`LinkLineRow`).
 * - A role the site does not offer is greyed, with why: coming soon, a paid feature (with Upgrade), the other way of
 *   sharing, or not offered.
 */

import type { ShareRole, ShareView } from '@openartifactsai/protocol';
import { MoreHorizontal } from 'lucide-react';
import { useContext, type ReactNode } from 'react';
import { Button, IconButton, cn } from '@openartifactsai/ui';
import { t } from '../../../../lib/i18n.ts';
import type { LinkLine } from '../../../../lib/share-targets.ts';
import { copyShareLink } from '../../../actions.ts';
import { Circle, CopyButton, Label, LayersContext, LINK_TITLE, OutLink, PanelMenu, PILL, ROLE_ICON, ROLE_NOTE, ROW, type PanelMenuItem } from '../parts.tsx';
import type { ShareChange } from './People.tsx';

/**
 * A role's link where this panel changes it: Copy link when on, Turn on when off, and its ⋯ menu. `copy` replaces the
 * plain copy (this network's links open it to the network first; a site's link is copied as it is).
 */
export function LinkRow({ role, view, change, copy }: { role: ShareRole; view: ShareView; change: ShareChange; copy?: ((role: ShareRole, url: string) => void) | undefined }) {
  const layers = useContext(LayersContext);
  const link = view.links[role];
  if (!link) return null;
  const tailnet = view.lan && view.tailnet ? view.tailnet.links[role] : undefined;
  const items: PanelMenuItem[] = [
    ...(link.on && tailnet
      ? [{ key: 'tailnet', label: t('copyTailnet'), sub: t('copyTailnetNote', { address: view.tailnet!.address }), run: () => void copyShareLink(role, tailnet) }]
      : []),
    link.on
      ? { key: 'off', label: t('turnOffLink'), sub: t('turnOffNote'), run: () => void change({ links: { [role]: false } }) }
      : { key: 'on', label: t('turnOnLink'), run: () => void change({ links: { [role]: true } }) },
    {
      key: 'reset',
      label: t('resetLink'),
      sub: t('resetNote'),
      danger: true,
      run: () =>
        layers.ask({
          title: t('resetTitle', { role: t(LINK_TITLE[role]) }),
          body: t('resetBody'),
          ok: t('resetLink'),
          run: () => void change({ reset: [role] }),
        }),
    },
  ];
  const url = link.url ?? '';
  const opens = !view.cloud && !view.lan;
  return (
    <div className={ROW} title={link.on ? link.url : undefined} data-share-link={role} data-share-standing="available">
      <Circle dim={!link.on}>{ROLE_ICON[role]}</Circle>
      <div className={cn('min-w-0 flex-1', !link.on && 'opacity-50')}>
        <div className="truncate">{t(LINK_TITLE[role])}</div>
        <div className="truncate text-xs text-fg-muted">{link.on ? t(ROLE_NOTE[role]) : t('linkOff')}</div>
      </div>
      {link.on ? (
        <CopyButton
          which={role}
          url={url}
          label={opens ? t('openNetworkCopy') : t('copyLink')}
          onCopy={() => (copy ? copy(role, url) : void copyShareLink(role, url, opens))}
        />
      ) : (
        <Button size="lg" variant="soft" className={PILL} onClick={() => void change({ links: { [role]: true } })}>
          {t('turnOn')}
        </Button>
      )}
      {view.cloud?.canManage !== false && (
        <PanelMenu
          items={items}
          trigger={<IconButton label={t('moreFor', { role: t(LINK_TITLE[role]) })} title={t('more')} noTooltip size="lg" icon={<MoreHorizontal className="size-4" />} />}
        />
      )}
    </div>
  );
}

/** A role's row where this panel does not change it: the link to copy, the link to come, or why it cannot be had. */
export function LinkLineRow({ line, which, copy }: { line: LinkLine; which: string; copy: (which: string, url: string) => void }) {
  const role = line.role;
  const sub: ReactNode = line.usable
    ? line.on
      ? t(ROLE_NOTE[role])
      : line.later
        ? t('linkLater')
        : t('linkOff')
    : (
        <>
          {line.reason ? t(line.reason) : t('shareNotOffered')}
          {line.upgradeUrl ? (
            <>
              {' · '}
              <OutLink href={line.upgradeUrl} data-share-upgrade={role}>
                {t('shareUpgrade')}
              </OutLink>
            </>
          ) : null}
        </>
      );
  const dim = !line.usable || !line.on;
  return (
    <div className={ROW} title={line.on && line.url ? line.url : undefined} data-share-link={role} data-share-standing={line.standing}>
      <Circle dim={dim}>{ROLE_ICON[role]}</Circle>
      <div className="min-w-0 flex-1">
        <div className={cn('truncate', dim && 'opacity-50')}>{t(LINK_TITLE[role])}</div>
        <div className="truncate text-xs text-fg-muted" data-share-reason={line.usable ? undefined : (line.reason ?? 'shareNotOffered')}>
          {sub}
        </div>
      </div>
      {line.copy && line.url ? <CopyButton which={which} url={line.url} onCopy={() => copy(which, line.url!)} /> : null}
    </div>
  );
}

/** The block: its label, a note for every row (people must sign in to the site), then a row per role. */
export function LinksBlock({ children, note }: { children: ReactNode; note?: string | undefined }) {
  return (
    <section data-share-block="links">
      <Label>{t('inviteLinks')}</Label>
      {note ? (
        <p data-share-links-note="" className="-mt-1 mb-1 text-xs text-fg-muted">
          {note}
        </p>
      ) : null}
      {children}
    </section>
  );
}
