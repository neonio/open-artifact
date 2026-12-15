/**
 * One site's card in the Share tab. Every card starts collapsed: the site, a short state and Share. Expanded: the same
 * blocks on every site, each drawn only as far as the site offers it (`blocksOf`):
 *
 * 1. the way of sharing, where the site has both ("The version I update" or "Live"); on a shared card, picking the
 *    other one turns the share into it after one confirmation (`ShareFacts.convert`);
 * 2. not shared yet: signing in (a second approval for live where the site keeps them elsewhere), or, once this
 *    computer can share there, the confirmation itself (opening the card goes straight to it; after Cancel, one
 *    sentence and Share… bring it back), and one line for what is locked (a paid feature, coming soon);
 * 3. shared: people with access, general access and the links (changed here, read-only, or managed on the site), and
 *    a notice when the site keeps a live share read-only (`locked`);
 * 4. the content (a snapshot's revision, a live share's sync and the earlier link that leads to it);
 * 5. the footer (Stop sharing, the accounts, Sign out).
 */

import { SiteIcon } from '@openartifactsai/library-page';
import { viewerInvite, type GeneralAccess, type ShareRole, type ShareSiteView, type SitePeopleKind, type SyncMode, type WebShareEnded } from '@openartifactsai/protocol';
import { ChevronDown, ChevronRight, Globe, LoaderCircle, Lock, Network, TriangleAlert } from 'lucide-react';
import { Button, cn } from '@openartifactsai/ui';
import { accessRequest, peopleKindsOf } from '../../../lib/cloud.ts';
import { locale, t } from '../../../lib/i18n.ts';
import { hostLabel } from '../../../lib/publish.ts';
import {
  accessChoices,
  blocksOf,
  cardSummary,
  currentAccess,
  editableView,
  isLocal,
  joinWords,
  linkLines,
  lockedLine,
  lockedWords,
  signedInOnly,
  signInNeed,
  siteName,
  syncOptions,
  type LockedPart,
  type SyncOption,
} from '../../../lib/share-targets.ts';
import { typeNameOf } from '../../../lib/usage.ts';
import { endedText } from '../../../lib/web-share.ts';
import { shellLink } from '../../actions.ts';
import { openExternal } from '../../bridge.ts';
import { useTitle } from '../../hooks.ts';
import {
  cancelSignIn,
  changeSharing,
  closeShareConfirm,
  convertShare,
  copyNetworkLink,
  copySiteLink,
  openShareConfirm,
  openCard,
  pickSync,
  setCardOpen,
  shareOnNetwork,
  signInSite,
  startShare,
  toggleCard,
} from '../../share-actions.ts';
import { useBoot, useShell } from '../../store.ts';
import { AccessBlock, NetworkAccess, SiteAccess } from './blocks/Access.tsx';
import { LiveContent, SnapshotContent } from './blocks/Content.tsx';
import { CardFooter } from './blocks/Footer.tsx';
import { LinkLineRow, LinkRow, LinksBlock } from './blocks/Links.tsx';
import { PeopleBlock, type ShareChange } from './blocks/People.tsx';
import { ConvertConfirmBox, ShareConfirmBox } from './Confirm.tsx';
import { Circle, CopyButton, OutLink, PILL, ROW, said } from './parts.tsx';
import { SignInBox, SignInCode } from './SignIn.tsx';

/**
 * The choice between "the version I update" and "live", on a site that has both (or names live as coming or paid).
 * Before it is shared, a pick; once shared, picking the other way opens the one confirmation of turning it into that.
 */
function SyncChoice({ card, options, current }: { card: ShareSiteView; options: SyncOption[]; current: SyncMode | null }) {
  const busy = useShell((state) => state.sharing.busy);
  const site = card.site.id;
  const pick = (sync: SyncMode): void => {
    if (sync === current) return;
    if (!card.target) return pickSync(site, sync);
    void openShareConfirm(site, sync);
  };
  return (
    <div role="radiogroup" aria-label={t('syncChoiceLabel')} data-share-sync-choice={site} className="mt-2 grid grid-cols-2 gap-2">
      {options.map((option) => {
        const on = option.sync === current;
        const usable = option.usable && !busy;
        return (
          <div
            key={option.sync}
            role="radio"
            aria-checked={on}
            aria-disabled={!option.usable || !!busy}
            tabIndex={option.usable ? 0 : -1}
            data-share-sync-option={option.sync}
            data-share-standing={option.standing}
            className={cn(
              'rounded-xl border p-2.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-accent',
              on ? 'border-accent bg-surface-2' : 'border-line',
              option.usable ? 'cursor-default hover:bg-surface-2' : 'text-fg-muted',
            )}
            onClick={() => usable && pick(option.sync)}
            onKeyDown={(event) => {
              if ((event.key === 'Enter' || event.key === ' ') && usable) {
                event.preventDefault();
                pick(option.sync);
              }
            }}
          >
            <div className="font-medium">{t(option.sync === 'snapshot' ? 'syncSnapshot' : 'syncLive')}</div>
            <div className="text-xs text-fg-muted" data-share-sync-reason={option.usable ? undefined : (option.reason ?? '')}>
              {option.usable ? t(option.sync === 'snapshot' ? 'syncSnapshotSub' : 'syncLiveSub') : option.reason ? t(option.reason) : null}
              {option.upgradeUrl ? (
                <>
                  {' · '}
                  <OutLink href={option.upgradeUrl} data-share-upgrade={option.sync}>
                    {t('shareUpgrade')}
                  </OutLink>
                </>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** "Comment and edit: paid feature · Upgrade": what a card not shared yet cannot have, in one line. */
function LockedLine({ parts }: { parts: LockedPart[] }) {
  if (!parts.length) return null;
  return (
    <div data-share-locked-line="" className="mt-1 flex items-start gap-1.5 text-xs text-fg-muted">
      <Lock className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        {parts.map((part, i) => {
          const what = joinWords(lockedWords(part).map((key) => t(key)), t('lockAnd'), t('lockComma'), locale !== 'zh-CN');
          return (
            <span key={part.standing} data-share-locked={part.standing}>
              {i > 0 ? ' · ' : null}
              {t(part.standing === 'upgrade' ? 'lockedPaid' : 'lockedSoon', { what })}
              {part.url ? (
                <>
                  {' · '}
                  <OutLink href={part.url} data-share-upgrade="locked">
                    {t('shareUpgrade')}
                  </OutLink>
                </>
              ) : null}
            </span>
          );
        })}
      </span>
    </div>
  );
}

/** This network's card when the type cannot be shared on it: only this computer, and its link here. */
function LocalCannot() {
  const boot = useBoot();
  return (
    <AccessBlock>
      <div className={ROW}>
        <Circle>
          <Lock className="size-4" />
        </Circle>
        <div className="min-w-0 flex-1">
          <div>{t('onlyThisComputer')}</div>
          <div className="text-xs text-fg-muted">{t('cannotShare', { type: typeNameOf(boot.typeTitle, boot.type) })}</div>
        </div>
        <CopyButton which="page" url={shellLink()} label={t('copyArtifactAddress')} />
      </div>
    </AccessBlock>
  );
}

/**
 * The kinds of people the site lets an artifact shared as `sync` be shared with by name: what it says for that way
 * (none when it names none), every kind for a site that says nothing of that way.
 */
function siteKinds(card: ShareSiteView, sync: SyncMode | null): SitePeopleKind[] {
  const caps = sync ? card.site.caps[sync] : undefined;
  return caps ? peopleKindsOf(caps.people ?? []) : peopleKindsOf(undefined);
}

/** A shared card's people, general access and links, for the way it shares. */
function SharingBlocks({ card, sync }: { card: ShareSiteView; sync: SyncMode | null }) {
  const site = card.site.id;
  const blocks = blocksOf(card, sync);
  const change: ShareChange = (request) => changeSharing(site, request);
  const editable = editableView(card);
  if (isLocal(card)) {
    if (card.refusal) return <LocalCannot />;
    if (!editable) return <div className="py-2 text-xs text-fg-muted">{t('loading')}</div>;
    return (
      <>
        <PeopleBlock view={editable} change={change} />
        <AccessBlock>
          <NetworkAccess view={editable} change={change} />
        </AccessBlock>
        <LinksBlock>
          {(['editor', 'commenter', 'viewer'] as const).map((role) => (
            <LinkRow key={role} role={role} view={editable} change={change} copy={(r, url) => void copyNetworkLink(r, url, !editable.lan)} />
          ))}
        </LinksBlock>
      </>
    );
  }
  if (!card.target) return null;
  const choices = accessChoices(card, sync);
  const lines = linkLines(card, sync);
  const offeredRoles = lines.filter((line) => line.usable).map((line) => line.role) as ShareRole[];
  const shown = currentAccess(card);
  const signedIn = signedInOnly(card, sync);
  const name = siteName(card.site);
  const copy = (which: string, url: string): void => void copySiteLink(which, url);
  return (
    <>
      {blocks.people && editable ? <PeopleBlock view={editable} change={change} roles={offeredRoles} kinds={siteKinds(card, sync)} /> : null}
      {blocks.access && choices.length ? (
        <AccessBlock direct={!!editable?.cloud?.inherited?.length}>
          <SiteAccess current={shown} choices={choices} signedIn={signedIn} onPick={blocks.editable ? (access: GeneralAccess) => void change(accessRequest(access)) : undefined} />
        </AccessBlock>
      ) : null}
      {blocks.access && shown !== 'restricted' ? (
        <LinksBlock note={signedIn ? t('linksSignIn', { site: name }) : undefined}>
          {lines.map((line) =>
            line.toggle && editable ? (
              <LinkRow key={line.role} role={line.role} view={editable} change={change} copy={(role, url) => copy(`${site}:${role}`, url)} />
            ) : (
              <LinkLineRow key={line.role} line={line} which={`${site}:${line.role}`} copy={copy} />
            ),
          )}
        </LinksBlock>
      ) : null}
      {blocks.reconnect ? (
        <div data-share-reconnect={site} className="mt-3 flex items-center gap-2 text-xs text-fg-muted">
          <span className="min-w-0 flex-1">{t('reconnectLine', { site: name })}</span>
          <Button size="sm" variant="soft" className={PILL} onClick={() => void signInSite(site, 'live')}>
            {t('pubReconnect')}
          </Button>
        </div>
      ) : null}
      {blocks.manageOnSite && (card.live?.view_url ?? card.target?.url ?? card.site.url) ? (
        <p data-share-manage-site={site} className="mb-0 mt-3 text-xs text-fg-muted">
          {t('manageOnSiteNote', { site: name })} <OutLink href={(card.live?.view_url ?? card.target?.url ?? card.site.url)!}>{t('manageOnSite')}</OutLink>
        </p>
      ) : null}
    </>
  );
}

/** The start of a first share: one sentence and Share…, or its confirmation (loading, then what goes). */
function StartBlock({ card, sync, choiceShown }: { card: ShareSiteView; sync: SyncMode; choiceShown: boolean }) {
  const confirm = useShell((state) => (state.sharing.confirm?.site === card.site.id ? state.sharing.confirm : null));
  const busy = useShell((state) => state.sharing.busy);
  const site = card.site.id;
  const loading = confirm?.step === 'loading' || busy === `${site}:start`;
  const sentence = choiceShown ? t(sync === 'live' ? 'shareStartLive' : 'shareStartSnapshot') : t(sync === 'snapshot' ? 'wsIntro' : 'shareStartLive');
  return (
    <div className={ROW}>
      <div className="min-w-0 flex-1 text-xs text-fg-muted" data-share-intro="">
        {sentence}
      </div>
      <Button
        size="lg"
        variant="primary"
        data-share-start={site}
        disabled={loading || !!busy}
        icon={loading ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
        onClick={() => void openShareConfirm(site, sync)}
      >
        {loading ? t('wsChecking') : t('wsShareButton')}
      </Button>
    </div>
  );
}

/** The confirmation open on a card: a first share's, or the one before turning its share into the other way. */
function OpenConfirm({ card }: { card: ShareSiteView }) {
  const title = useTitle();
  const confirm = useShell((state) => (state.sharing.confirm?.site === card.site.id ? state.sharing.confirm : null));
  if (confirm?.step !== 'open') return null;
  const site = card.site.id;
  const facts = confirm.facts;
  if (facts.convert) {
    return (
      <ConvertConfirmBox
        facts={facts}
        site={siteName(card.site)}
        title={title}
        newLink={facts.convert.to === 'snapshot' && !!card.live && facts.convert.url === card.live.view_url}
        onConvert={(request) => void convertShare(site, request)}
        onCancel={() => closeShareConfirm()}
      />
    );
  }
  return (
    <ShareConfirmBox
      facts={facts}
      title={title}
      site={siteName(card.site)}
      terms={card.site.terms_url}
      privacy={card.site.privacy_url}
      onShare={(request) => void startShare(site, request)}
      onCancel={() => closeShareConfirm()}
    />
  );
}

/** A live share the site keeps read-only (its plan ended): the site's words, turning it back, Upgrade. */
function LockedNotice({ card }: { card: ShareSiteView }) {
  const busy = useShell((state) => state.sharing.busy);
  const locked = card.target?.locked;
  if (!locked) return null;
  const site = card.site.id;
  return (
    <div role="status" data-share-locked-notice={locked.code} className="mt-2 rounded-xl border border-warning/40 bg-warning/5 p-3 text-xs">
      <div className="flex items-start gap-1.5 font-medium text-warning">
        <TriangleAlert className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">{t('lockedTitle', { site: siteName(card.site) })}</span>
      </div>
      <p className="mb-0 mt-1 break-words text-fg-muted" data-share-locked-message="">
        {locked.message}
      </p>
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        {locked.snapshot ? (
          <Button size="sm" variant="soft" className={PILL} disabled={!!busy} data-share-locked-back={site} onClick={() => void openShareConfirm(site, 'snapshot')}>
            {t('lockedBack')}
          </Button>
        ) : null}
        {locked.url ? (
          <Button size="sm" variant="primary" data-share-locked-upgrade={site} onClick={() => openExternal(locked.url!)}>
            {t('shareUpgrade')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** A failure on the card, with what it offers: Upgrade, or signing in again. */
function CardError({ card }: { card: ShareSiteView }) {
  const site = card.site.id;
  const error = useShell((state) => state.sharing.errors[site] ?? '');
  const action = useShell((state) => state.sharing.actions[site] ?? null);
  if (!error) return null;
  return (
    <div role="alert" data-share-error={site} data-share-error-action={action?.kind} className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-danger">
      <span className="min-w-0 flex-1 break-words">
        {error}
        {action?.kind === 'upgrade' && action.url ? (
          <>
            {' '}
            <OutLink href={action.url} data-share-upgrade="error">
              {t('shareUpgrade')}
            </OutLink>
          </>
        ) : null}
      </span>
      {action?.kind === 'reconnect' ? (
        <Button size="sm" variant="soft" className={PILL} data-share-signin-again={site} onClick={() => void signInSite(site, 'live')}>
          {t('shareSignInAgain')}
        </Button>
      ) : null}
    </div>
  );
}

/** What the last change did not do (`warnings`): said, not as an error. */
function CardNotices({ site }: { site: string }) {
  const notices = useShell((state) => state.sharing.notices[site] ?? null);
  if (!notices?.length) return null;
  return (
    <div role="status" data-share-warnings={site} className="mt-2 flex items-start gap-1.5 text-xs text-warning">
      <TriangleAlert className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 break-words">
        {t('changeWarnings')} {notices.join(' ')}
      </span>
    </div>
  );
}

/** A share being turned into the other way: what runs now. */
function Converting({ site }: { site: string }) {
  const busy = useShell((state) => state.sharing.busy);
  const to = busy?.startsWith(`${site}:convert:`) ? busy.slice(`${site}:convert:`.length) : null;
  if (!to) return null;
  return (
    <div role="status" data-share-converting={to} className="mt-2 flex items-center gap-2 rounded-xl border border-line p-3 text-fg-muted">
      <LoaderCircle className="size-4 animate-spin" />
      {t(to === 'live' ? 'convertingLive' : 'convertingSnapshot')}
    </div>
  );
}

export function TargetCard({ card, enabled, ended }: { card: ShareSiteView; enabled: boolean; ended?: WebShareEnded | undefined }) {
  const site = card.site.id;
  const local = isLocal(card);
  const open = useShell((state) => state.sharing.open[site] ?? false);
  const picked = useShell((state) => state.sharing.picked[site] ?? null);
  const signIn = useShell((state) => state.sharing.signIns[site]);
  const confirmStep = useShell((state) => (state.sharing.confirm?.site === site ? state.sharing.confirm.step : null));
  const busy = useShell((state) => state.sharing.busy);
  const blocks = blocksOf(card, picked);
  const name = local ? t('siteLocal') : siteName(card.site);
  const host = card.site.url ? hostLabel(card.site.url) : name;
  const boot = useBoot();
  const summary = cardSummary(card, typeNameOf(boot.typeTitle, boot.type));
  const options = local ? null : syncOptions(card);
  const shared = !!card.target;
  const cloud = card.sharing?.cloud;
  const invite = !local && card.target?.sync === 'live' && card.site.enabled && card.site.state === 'ready'
    && card.manage === 'here' && card.sharing && cloud && card.site.caps.live?.roles.includes('viewer')
    ? viewerInvite(cloud.access, card.sharing.links) : null;
  const endedSaid = !shared && ended ? endedText(ended) : null;
  const need = signInNeed(card.site, blocks.sync);
  const signInHost = need.url ? hostLabel(need.url) : host;
  const locked = shared || local ? [] : lockedLine(card, blocks.sync, !!options);

  /** The collapsed row's Share: opens the card and takes the first step (opening alone never signs in or shares). */
  const begin = (): void => {
    if (local) {
      setCardOpen(site, true);
      return void shareOnNetwork();
    }
    if (blocks.signIn) {
      setCardOpen(site, true);
      return void signInSite(site, blocks.sync ?? undefined);
    }
    openCard(site);
  };
  const canBegin = !shared && (local ? !card.refusal && !!card.local : blocks.signIn || blocks.start);

  return (
    <section
      data-share-card={site}
      data-open={open ? 'true' : 'false'}
      data-shared={shared ? card.target!.sync : 'no'}
      aria-label={name}
      className={cn('mt-2 rounded-2xl border border-line', open ? 'px-3.5 pb-3.5' : 'px-3.5')}
    >
      <div className="flex min-h-12 items-center gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-label={t(open ? 'shareCardClose' : 'shareCardOpen', { site: name })}
          data-share-card-toggle={site}
          className="-ml-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1.5 pl-1.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-accent"
          onClick={() => toggleCard(site)}
        >
          {open ? <ChevronDown className="size-4 shrink-0 text-fg-muted" /> : <ChevronRight className="size-4 shrink-0 text-fg-muted" />}
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2">
            {local ? <Network className="size-4" /> : <SiteIcon site={card.site} size={20} className="size-5 rounded text-accent" fallback={<Globe className="size-4" />} />}
          </span>
          <span className="min-w-0 flex-1" title={local && card.refusal ? card.refusal.message : undefined}>
            <span className="flex items-center gap-1.5">
              <span className="truncate font-medium" data-share-name="">
                {name}
              </span>
              {card.site.isDefault && !local ? (
                <span data-share-default="" className="shrink-0 rounded bg-surface-2 px-1 text-[11px] text-fg-muted">
                  {t('siteDefault')}
                </span>
              ) : null}
            </span>
            <span data-share-summary="" className={cn('block truncate text-xs', shared ? (card.target!.locked ? 'text-warning' : 'text-success') : 'text-fg-muted')}>
              {said(summary)}
              {!local && card.site.url ? <span className="text-fg-muted"> · {host}</span> : null}
            </span>
          </span>
        </button>
        {invite && (
          <CopyButton primary which={`${site}:viewer`} url={invite} label={t('copyViewerInvite')} onCopy={() => void copySiteLink(`${site}:viewer`, invite)} />
        )}
        {!open && canBegin ? (
          <Button size="lg" variant="soft" className={PILL} data-share-begin={site} disabled={!!busy} onClick={begin}>
            {t('share')}
          </Button>
        ) : null}
      </div>
      {open ? (
        <div data-share-card-body={site}>
          {card.site.problem ? (
            <div role="status" className="mt-1 flex items-start gap-1.5 text-xs text-warning">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{card.site.problem}</span>
            </div>
          ) : null}
          {card.site.insecure ? <div className="mt-1 text-xs text-warning">{t('pubInsecureWarning')}</div> : null}
          {endedSaid ? (
            <div role="status" data-share-ended={ended?.status} className="mt-1 flex items-start gap-1.5 text-xs text-warning">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">
                {said(endedSaid)} {t(ended?.status === 'removed' ? 'wsShareAgainRemoved' : 'wsShareAgain')}
              </span>
            </div>
          ) : null}
          {options ? <SyncChoice card={card} options={options} current={blocks.sync} /> : null}
          {blocks.refusal && !local ? (
            <div role="status" data-share-refusal={blocks.refusal.code} className="mt-2 text-xs text-fg-muted">
              {blocks.refusal.message}
            </div>
          ) : null}
          {!signIn && card.site.signIn && card.site.url ? (
            // A site set up on this computer, waiting for the person to approve it there (nothing opened by itself).
            <SignInCode start={{ url: card.site.signIn.sync === 'live' ? (card.site.liveUrl ?? card.site.url) : card.site.url, ...card.site.signIn }} which={site} />
          ) : (blocks.signIn || signIn) && !shared ? (
            <SignInBox
              flow={signIn}
              host={signInHost}
              which={site}
              intro={need.second ? t('signInSecond', { host: signInHost }) : options ? undefined : blocks.sync === 'live' ? t('shareStartLive') : t('wsIntro')}
              second={need.second}
              onStart={() => void signInSite(site, blocks.sync ?? undefined)}
              onCancel={() => cancelSignIn(site)}
            />
          ) : blocks.start && blocks.sync && confirmStep !== 'open' ? (
            <StartBlock card={card} sync={blocks.sync} choiceShown={!!options} />
          ) : null}
          {shared && confirmStep === 'loading' ? (
            <div role="status" className="mt-2 flex items-center gap-2 text-xs text-fg-muted">
              <LoaderCircle className="size-3.5 animate-spin" />
              {t('wsChecking')}
            </div>
          ) : null}
          {confirmStep === 'open' ? <OpenConfirm card={card} /> : null}
          {!shared ? <LockedLine parts={locked} /> : null}
          {shared && signIn ? (
            <SignInBox flow={signIn} host={hostLabel(signInNeed(card.site, signIn.step === 'code' ? signIn.start.sync : 'live').url ?? card.site.url ?? '') || host} which={site} onStart={() => void signInSite(site, 'live')} onCancel={() => cancelSignIn(site)} />
          ) : null}
          <Converting site={site} />
          <LockedNotice card={card} />
          <SharingBlocks card={card} sync={blocks.sync} />
          {blocks.content === 'snapshot' ? <SnapshotContent card={card} enabled={enabled} /> : blocks.content === 'live' ? <LiveContent card={card} /> : null}
          {shared && card.target!.sync === 'snapshot' && !card.site.signedIn.includes('snapshot') && enabled && !signIn ? (
            <SignInBox flow={undefined} host={host} which={site} compact onStart={() => void signInSite(site, 'snapshot')} onCancel={() => cancelSignIn(site)} />
          ) : null}
          <CardNotices site={site} />
          <CardError card={card} />
          <CardFooter card={card} />
        </div>
      ) : null}
    </section>
  );
}
