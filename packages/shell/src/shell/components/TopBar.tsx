/**
 * The Shell's bar: the host's home button (`caps.home`), the title menu, the working indicator and the page's save
 * state on the left; who else is here, History, Share, Translate (when the page
 * can be translated; hidden for now), comments, Ask agent and Close on the right. A snapshot view (`boot.snapshot`) shows the home
 * link, the title (which opens the snapshot's menu) and the read-only mark on
 * the left, and the embedding page's main action on the right.
 */

import { PanelLeft, CloudAlert, CloudOff, History, House, LoaderCircle, Lock, MessageSquare, RotateCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, IconButton, cn } from '@openartifactsai/ui';
import { StatusDot } from '../../components/OwnerBadge.tsx';
import { t } from '../../lib/i18n.ts';
import { command, runAction } from '../bridge.ts';
import { closeShell, openSession, showAsk } from '../actions.ts';
import { Account } from '../../components/Account.tsx';
import { SiteBrand } from '../../components/SiteBrand.tsx';
import { barSlots } from '../bar.ts';
import { useAgentName, useCanOpenSession, useCloud, useMayAsk, useOwner, useOwnerState, useTitle, useWorking } from '../hooks.ts';
import { SAVING_SHOWN_AFTER_MS, saveIndicator } from '../model.ts';
import { useBoot, useShell } from '../store.ts';
import { Peers } from './Peers.tsx';
import { SharePanel } from './SharePanel.tsx';
import { CommentsButton } from './CommentsButton.tsx';
import { TitleMenu } from './TitleMenu.tsx';
import { TranslateButton } from './TranslateButton.tsx';
import { AiBadge } from './AiBadge.tsx';
import { modelText, sessionTip, useOwnerSession } from './OwnerSession.tsx';
import { SnapshotBrand, SnapshotMain, SnapshotReadOnly, SnapshotTitleMenu } from './SnapshotBar.tsx';
import { useSnapshot } from '../snapshot.ts';

/**
 * "<Agent> is working…" while the owner session runs, then the session's title in its app and the model with its
 * effort, as far as the bar has room; the tooltip says them all.
 */
function Working() {
  const agent = useAgentName();
  const session = useOwnerSession();
  if (!useWorking()) return null;
  const model = modelText(session);
  return (
    <span role="status" data-testid="shell-working" title={sessionTip(session)} className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs text-fg-muted">
      <LoaderCircle className="size-3.5 shrink-0 animate-spin text-accent motion-reduce:animate-none" />
      <span className="truncate max-sm:hidden">{t('working', { agent })}</span>
      {session?.title ? <span className="max-w-[16rem] truncate text-fg-muted/80 max-lg:hidden">· {session.title}</span> : null}
      {model ? <span className="shrink-0 text-fg-muted/80 max-md:hidden">· {model}</span> : null}
    </span>
  );
}

/** `active` has held for `ms` (false again as soon as it stops). */
function useLasting(active: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!active) {
      setLasting(false);
      return;
    }
    const timer = setTimeout(() => setLasting(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && lasting;
}

/** The page's save state (the header indicator): Saving…, a retry after a failed save, Read-only. */
function SaveState() {
  const indicated = useShell(s => s.boot?.type === 'docs' && s.report.saved === 'reconnecting' ? 'reconnecting' : saveIndicator(s.report));
  const why = useShell(s => s.report.savedWhy);
  const canSaveNow = useShell(s => s.report.actions?.some(action => action.id === 'save_now' && action.disabled !== true) === true);
  // Saving… only once a save lasts, so the bar does not flicker on every edit.
  const lasting = useLasting(indicated === 'saving', SAVING_SHOWN_AFTER_MS);
  const state = indicated === 'saving' && !lasting ? 'none' : indicated;
  const quiet = 'inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs text-fg-muted';
  switch (state) {
    case 'saving':
    case 'reconnecting':
      return (
        <span role="status" data-shell-save-state={state} className={quiet}>
          <LoaderCircle className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
          <span className="max-sm:hidden">{t(state)}</span>
        </span>
      );
    case 'waiting': {
      // The why is read out with the state; it also shows on hover.
      const face = (
        <>
          <CloudOff className="size-3.5 shrink-0" />
          <span className="max-sm:hidden">{t('changesWaiting')}</span>
          {why ? <span className="sr-only">{why}</span> : null}
        </>
      );
      return (
        <span role="status" data-shell-save-state="waiting" title={why} className={quiet}>
          {canSaveNow ? (
            <Button size="sm" variant="ghost" title={why ?? t('saveNowTitle')} onClick={() => runAction('save_now')}>
              {face}
            </Button>
          ) : (
            face
          )}
        </span>
      );
    }
    case 'unsaved':
      return (
        <span role="status" data-shell-save-state="unsaved" title={t('notSavedTitle')} className={cn(quiet, 'text-danger')}>
          <CloudAlert className="size-3.5 shrink-0" />
          <span className="max-sm:hidden">{t('notSaved')}</span>
        </span>
      );
    case 'retry':
      return (
        <Button data-shell-save-state="unsaved" size="sm" variant="ghost" tone="danger" title={t('retryTitle')} icon={<RotateCw className="size-3.5" />} onClick={() => runAction('save_now')}>
          <span className="max-sm:hidden">{t('saveRetry')}</span>
        </Button>
      );
    case 'readonly':
      return (
        <span title={t('readOnlyTitle')} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-muted">
          <Lock className="size-3" />
          {t('readOnly')}
        </span>
      );
    default:
      return null;
  }
}

/** Version history (`report.history`): the page opens its own panel. */
function HistoryButton() {
  const history = useShell(s => s.report.history ?? (!s.pageReady && s.rememberedChrome.history));
  const enabled = useShell(s => s.pageReady && !!s.report.history);
  if (!history) return null;
  return <IconButton label={t('versionHistory')} icon={<History className="size-4" />} size="lg" disabled={!enabled} onClick={() => command({ cmd: 'history' })} />;
}


/** Ask agent: shows the owner session in the host when it can, else toggles the ask pane. */
function AskButton() {
  const agent = useAgentName();
  const open = useShell((state) => state.askOpen);
  const canOpen = useCanOpenSession();
  const owner = useOwner();
  const status = useOwnerState();
  const title = canOpen && owner ? t('openHarnessSession', { harness: owner.harnessTitle ?? owner.harness }) : open ? t('hideAsk') : t('messageAgent', { agent });
  return (
    <Button
      size="lg"
      variant="ghost"
      title={title}
      aria-expanded={open}
      className={cn(open && 'bg-hover')}
      icon={
        <span className="relative">
          <MessageSquare className="size-4" />
          <StatusDot state={status} className="absolute -right-0.5 -top-0.5 size-1.5" />
        </span>
      }
      onClick={() => (canOpen && !open ? openSession() : showAsk(!open))}
    >
      <span className="max-sm:hidden">{t('ask', { agent })}</span>
    </Button>
  );
}

/** These editors zoom their content in a separate frame. Pinching above it must not magnify the Shell. */
const ZOOMABLE_EDITORS = new Set(['design', 'whiteboard', 'slides', 'sheets', 'docs', 'motion']);

function keepTitleBarScale(bar: HTMLElement) {
  const controller = new AbortController();
  const options = { signal: controller.signal, passive: false, capture: true };
  bar.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  }, options);
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    bar.addEventListener(type, event => event.preventDefault(), options);
  }
  return () => controller.abort();
}

/** The bar: its controls as {@link barSlots} gives them for the boot, the role and the host. */
export function TopBar() {
  const comments = useShell(s => s.report.comments ?? (s.pageReady ? undefined : s.rememberedChrome.comments));
  const commentsReady = useShell(s => s.pageReady && !!s.report.comments);
  const boot = useBoot();
  const title = useTitle();
  const hostToolbar = useShell((state) => !!state.host?.caps.toolbar);
  const hosted = useShell((state) => !!state.host);
  const hostHome = useShell((state) => !!state.host?.caps.home);
  const canAsk = useMayAsk();
  const cloud = useCloud();
  const snapshotRows = useSnapshot((state) => state.menu.length > 0);
  const bar = barSlots(boot, { hosted, hostToolbar, hostHome, canAsk, snapshotRows });
  const docs = bar.short;
  return (
    <header
      ref={ZOOMABLE_EDITORS.has(boot.type) ? keepTitleBarScale : undefined}
      aria-label={t('topBar')}
      data-shell-snapshot={bar.snapshot ? '' : undefined}
      className={cn("flex shrink-0 items-center gap-2 border-b border-line bg-surface pl-2.5 pr-2 max-sm:gap-1 max-sm:px-1.5", docs ? 'h-10' : 'h-12')}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {bar.brand === 'site' && cloud?.site?.brand ? (
          <a href={cloud.user ? `${cloud.appOrigin}/` : undefined} className={cn('flex min-w-0 max-w-40 shrink-0 items-center rounded px-1', cloud.user && 'hover:bg-hover')}>
            <SiteBrand site={cloud.site} compact />
          </a>
        ) : null}
        {bar.brand === 'snapshot' ? <SnapshotBrand /> : null}
        {bar.home ? <IconButton label={t('backHome')} icon={<House className="size-4" />} size="lg" data-shell-home="" onClick={closeShell} /> : null}
        {docs && <button aria-label={t('documentTabs')} className="hidden size-7 shrink-0 items-center justify-center [@media(max-width:480px)_and_(pointer:coarse)]:inline-flex"
          onClick={() => runAction('open_page_list')}><PanelLeft className="size-4" /></button>}
        {bar.title === 'snapshot-menu' ? <SnapshotTitleMenu title={title ?? ''} />
          : bar.title === 'text' ? <span {...(bar.snapshot && { title, 'data-shell-title': '' })} className={cn('truncate font-medium', bar.snapshot && 'min-w-0 px-2')}>{title}</span>
          : <TitleMenu />}
        {bar.working ? <Working /> : null}
        {bar.saveState ? <SaveState /> : null}
        {bar.readOnlyMark ? <SnapshotReadOnly /> : null}
        {bar.aiBadge ? <AiBadge /> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {bar.peers ? <Peers /> : null}
        <TranslateButton />
        {bar.history && !docs ? <HistoryButton /> : null}
        {bar.share ? <SharePanel /> : null}
        {bar.history && docs ? <HistoryButton /> : null}
        {bar.comments ? <CommentsButton comments={comments} command={command} disabled={!commentsReady} readOnly={bar.comments === 'read'} /> : null}
        {bar.ask ? <AskButton /> : null}
        {bar.account && cloud ? <Account cloud={cloud} /> : null}
        {bar.snapshot ? <SnapshotMain /> : null}
        {bar.close ? <IconButton label={t('close')} icon={<X className="size-4" />} size="lg" onClick={closeShell} /> : null}
      </div>
    </header>
  );
}
