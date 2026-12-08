/**
 * The top-right card: Download, Present, the properties-panel toggle, the zoom readout
 * with its menu (which also holds undo and redo) while a slide is on stage,
 * and the sync dot.
 */

import { Fragment, type ReactNode } from 'react';
import { Menu } from '@base-ui/react/menu';
import { AppWindow, ArrowDownToLine, Check, ChevronDown, History, Maximize, Play, Rewind, SlidersHorizontal, SquareArrowOutUpRight } from 'lucide-react';
import { ZOOM_PRESETS } from '@openartifactsai/canvas-engine/camera';
import { cn, swallowFollowUpClicks } from '@openartifactsai/ui';
import { zoomStep } from '../keyboard.ts';
import { playableSlides } from '../services/present.ts';
import { deckHasNotes, fullscreenAvailable, startShow } from '../services/show.ts';
import { useCoarsePointer } from '../services/pointer.ts';
import { ALL_SKIPPED, PRESENT_TIP, notesUnavailable, touchPresentTip } from '../lib/present-start.ts';
import { useDeck } from '../state/deck.ts';
import { maxStageScale, stageScale, useView } from '../state/view.ts';
import { redo, undo } from '../services/commands.ts';
import { slideHistory } from '../services/history.ts';
import { retryNow } from '../services/sync.ts';
import { Card, ChromeButton, ChromeDivider, ChromeMenu, ChromeMenuCheckboxItem, ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, MOD, SHIFT, Tip, TipButton, useShellDraw } from '@openartifactsai/editor-kit/react';
import { session } from '../services/session.ts';
import { exportFormats, hasSlidesToExport, menuLabel, requestExport, useExportUi } from '../services/shell.ts';

const ICON = { className: 'size-4', strokeWidth: 1.5 } as const;

/** Choose a download format from the stage, including when opened on its own. */
function DownloadMenu(): ReactNode {
  const hasSlides = useDeck(hasSlidesToExport);
  const hasCurrent = useView((s) => !!s.current);
  const running = useExportUi((s) => s.running);
  const formats = exportFormats(hasSlides, hasCurrent, running);
  if (!formats.length) return null;
  if (formats.every((item) => item.disabled)) {
    return (
      <TipButton tip={running ? 'Exporting…' : 'Nothing to export yet'} square aria-label="Download" disabled>
        <ArrowDownToLine {...ICON} />
      </TipButton>
    );
  }
  return (
    <ChromeMenu
      tip={{ label: 'Download' }}
      trigger={<ChromeButton square aria-label="Download"><ArrowDownToLine {...ICON} /></ChromeButton>}
    >
      {formats.filter((item) => !item.variants).map((item) => (
        <ChromeMenuItem key={item.format} disabled={item.disabled} onSelect={() => requestExport(item.format)}>
          {item.label}
        </ChromeMenuItem>
      ))}
      {formats.filter((item) => item.variants).map((item) => (
        <Fragment key={item.format}>
          <ChromeMenuSeparator />
          {item.variants?.map((variant) => (
            <ChromeMenuItem key={variant.id} disabled={item.disabled || variant.disabled} onSelect={() => requestExport(item.format, variant.id)}>
              {menuLabel(item.format, variant)}
            </ChromeMenuItem>
          ))}
        </Fragment>
      ))}
    </ChromeMenu>
  );
}

/**
 * ▷ Present: full screen, in this window or in a new one (and from the
 * start), plus the remembered "Speaker notes" box. On a touch screen it is
 * one Play button: full screen where it can, with notes when there are some.
 */
function PresentMenu(): ReactNode {
  const hasSlides = useDeck((s) => s.index.order.length > 0);
  const canPlay = useDeck(() => playableSlides().length > 0);
  const hasNotes = useDeck(deckHasNotes);
  const readOnly = useDeck((s) => s.readOnly);
  const presenting = useView((s) => s.presenting !== null);
  const notesOn = useView((s) => s.presentNotes);
  const coarse = useCoarsePointer();
  const fullscreen = fullscreenAvailable();
  const tip = hasSlides && !canPlay ? ALL_SKIPPED : coarse ? touchPresentTip(fullscreen, hasNotes) : PRESENT_TIP;
  const disabled = !canPlay || presenting;
  // Touch screens get one button; a disabled one keeps its tip (the reason) without a menu.
  if (coarse || disabled) {
    return (
      <TipButton tip={tip} square aria-label="Present" disabled={disabled} onClick={() => startShow('current', 'screen', true)}>
        <Play {...ICON} />
      </TipButton>
    );
  }
  return (
    <ChromeMenu
      align="end"
      tip={{ label: tip, shortcut: `${MOD}↵` }}
      trigger={
        <ChromeButton square aria-label="Present">
          <Play {...ICON} />
        </ChromeButton>
      }
    >
      <div role="group" aria-label="Present">
        <ChromeMenuLabel>Present</ChromeMenuLabel>
        {fullscreen ? (
          <ChromeMenuItem icon={<Maximize {...ICON} />} shortcut={`${MOD}↵`} onSelect={() => startShow('current', 'screen')}>
            Full screen
          </ChromeMenuItem>
        ) : null}
        <ChromeMenuItem icon={<AppWindow {...ICON} />} shortcut={fullscreen ? undefined : `${MOD}↵`} onSelect={() => startShow('current', 'page')}>
          This window
        </ChromeMenuItem>
        <ChromeMenuItem icon={<SquareArrowOutUpRight {...ICON} />} onSelect={() => startShow('current', 'window')}>
          New window
        </ChromeMenuItem>
        <ChromeMenuItem icon={<Rewind {...ICON} />} shortcut={`${SHIFT}${MOD}↵`} onSelect={() => startShow('start', 'screen')}>
          From the start
        </ChromeMenuItem>
      </div>
      <ChromeMenuSeparator />
      <ChromeMenuCheckboxItem
        checked={notesOn && hasNotes}
        disabled={!hasNotes}
        title={hasNotes ? undefined : notesUnavailable(readOnly)}
        onCheckedChange={(on) => useView.getState().setPresentNotes(on)}
      >
        Speaker notes
      </ChromeMenuCheckboxItem>
    </ChromeMenu>
  );
}

/** "32% ⌄": the zoom readout and its menu (with undo and redo). */
function ZoomMenu(): ReactNode {
  const scale = useView(stageScale);
  const fitScale = useView((s) => s.fitScale);
  const setZoom = useView((s) => s.setZoom);
  const canUndo = useDeck((s) => s.undo.length > 0 && !s.readOnly);
  const canRedo = useDeck((s) => s.redo.length > 0 && !s.readOnly);
  const readOnly = useDeck((s) => s.readOnly);
  const minPercent = Math.round(fitScale * 100);
  const maxPercent = Math.round(maxStageScale(fitScale) * 100);
  const percent = Math.round(scale * 100);
  const preset = ZOOM_PRESETS.find((z) => z * 100 === percent);
  return (
    <ChromeMenu
      align="end"
      className="slides-zoom-menu"
      tip={{ label: 'Zoom', shortcut: `${MOD}+ / ${MOD}− / ${MOD}0` }}
      trigger={
        <ChromeButton aria-label="Zoom" className="w-[66px] gap-1 aria-expanded:bg-chrome-selected">
          <span className="min-w-[4ch] text-center text-[13px] tabular-nums">{percent}%</span>
          <ChevronDown className="size-3 shrink-0 text-chrome-muted" strokeWidth={2} />
        </ChromeButton>
      }
    >
      <ChromeMenuItem keys={{ mod: true, key: '+' }} disabled={percent >= maxPercent} closeOnClick={false} onSelect={() => zoomStep(1)}>
        Zoom in
      </ChromeMenuItem>
      <ChromeMenuItem keys={{ mod: true, key: '-' }} disabled={percent <= minPercent} closeOnClick={false} onSelect={() => zoomStep(-1)}>
        Zoom out
      </ChromeMenuItem>
      <ChromeMenuItem keys={{ mod: true, key: '0' }} onSelect={() => setZoom('fit')}>
        Fit the slide
      </ChromeMenuItem>
      <ChromeMenuSeparator />
      <Menu.RadioGroup aria-label="Zoom level" value={preset ?? null} onValueChange={setZoom}>
        {preset === undefined ? <div className="px-2.5 py-0.5 text-chrome-muted tabular-nums">Now {percent}%</div> : null}
        {ZOOM_PRESETS.map((z) => (
          <Menu.RadioItem
            key={z}
            value={z}
            disabled={z * 100 < minPercent || z * 100 > maxPercent}
            closeOnClick
            onClick={(event) => swallowFollowUpClicks(event.nativeEvent)}
            className="flex h-7 cursor-default select-none items-center justify-between rounded-[8px] px-2.5 tabular-nums outline-none data-[highlighted]:bg-chrome-hover data-[disabled]:opacity-40"
          >
            {z * 100}%
            <Menu.RadioItemIndicator><Check {...ICON} /></Menu.RadioItemIndicator>
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
      {!readOnly && (
        <>
          <ChromeMenuSeparator />
          <ChromeMenuItem keys={{ mod: true, key: 'Z' }} disabled={!canUndo} closeOnClick={false} onSelect={undo}>
            Undo
          </ChromeMenuItem>
          <ChromeMenuItem keys={{ mod: true, shift: true, key: 'Z' }} disabled={!canRedo} closeOnClick={false} onSelect={redo}>
            Redo
          </ChromeMenuItem>
        </>
      )}
    </ChromeMenu>
  );
}

/** The sync dot: saving, couldn't save (click to retry), or all saved. */
function SyncDot(): ReactNode {
  const save = useDeck((s) => s.save);
  if (save === 'readonly') return null;
  const offline = save === 'offline';
  const busy = save === 'saving' || save === 'dirty';
  const label = offline ? 'Couldn’t sync — click to retry' : busy ? 'Syncing…' : 'All changes synced';
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        disabled={!offline}
        onClick={retryNow}
        className="flex h-8 w-[22px] shrink-0 items-center justify-center rounded-[6px] outline-none enabled:hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-accent"
      >
        <span
          className={cn(
            'size-1.5 rounded-full transition-colors',
            offline ? 'bg-danger' : busy ? 'animate-pulse bg-chrome-muted' : 'bg-success',
          )}
        />
      </button>
    </Tip>
  );
}

/** Props of {@link EndCard}. */
export interface EndCardProps {
  /** A slide is on stage: the properties toggle is live. */
  onStage: boolean;
}

/** The top-right card. */
export function EndCard({ onStage }: EndCardProps): ReactNode {
  const showProperties = useView((s) => s.showProperties);
  const readOnly = useDeck((s) => s.readOnly);
  const historyAvailable = slideHistory.store(s => s.available);
  const label = showProperties ? 'Hide the properties panel' : 'Show the properties panel';
  // In a Shell its Share panel's Export tab lists the formats and its bar shows the save state.
  const shellSaved = useShellDraw(session().shell, 'saved');
  return (
    <Card data-open-artifacts-end-row="" className="h-9 px-1">
      {!session().shell && historyAvailable ? <Tip label="Version history">
        <ChromeButton square aria-label="Version history" onClick={() => slideHistory.toggle(true)}><History {...ICON} /></ChromeButton>
      </Tip> : null}
      <DownloadMenu />
      <PresentMenu />
      {!readOnly ? (
        <>
          <ChromeDivider />
          <Tip label={onStage ? label : 'Open a slide to edit its properties'} shortcut={onStage ? `${MOD}\\` : undefined}>
            <ChromeButton square pressed={showProperties && onStage} disabled={!onStage} aria-label="Properties" onClick={() => useView.getState().toggle('showProperties')}>
              <SlidersHorizontal {...ICON} />
            </ChromeButton>
          </Tip>
        </>
      ) : null}
      {onStage ? (
        <>
          <ChromeDivider />
          <ZoomMenu />
        </>
      ) : null}
      {shellSaved ? null : <SyncDot />}
    </Card>
  );
}
