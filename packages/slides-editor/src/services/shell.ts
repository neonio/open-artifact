/**
 * The bridge to an Open Artifacts Shell framing this page. The editor
 * reports its agent status, save state, page actions, export formats and
 * comments; the Shell sends commands back (actions, exports, comment mode).
 * File changes are merged live by the sync service, so the Shell never
 * reloads the frame under the viewer.
 */

import type { ChromeExportState, ChromeReport } from '@openartifactsai/runtime';
import { slideHistory } from './history.ts';
import { agentChrome, chromeReporter, mayExportHere, openMessageCount } from '@openartifactsai/editor-kit';
import { create } from 'zustand';
import { isDirty, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { useAgent } from './agent.ts';
import { currentSlide, redo, undo } from './commands.ts';
import { canComment, elementAnchor, parseAnchor, useComments } from './comments.ts';
import { writingShortfall, type WritingProgress } from './creation.ts';
import { exportBusy, runExport, type ExportRequest } from './exports.ts';
import { playableSlides } from './present.ts';
import { startShow } from './show.ts';
import { shellSaved } from './save-state.ts';
import { session } from './session.ts';
import { flush, retryNow } from './sync.ts';

type ChromeAction = NonNullable<ChromeReport['actions']>[number];
type ChromeFormat = NonNullable<ChromeReport['formats']>[number];

/** Only Shell-initiated downloads have a request to answer. */
type ExportReporter = (state: ChromeExportState, reason?: string) => void;

/** Options and progress shared by the toolbar and Shell downloads. */
interface ExportUi {
  /** A download awaiting PDF options. */
  pdf: { report?: ExportReporter } | null;
  /** A pending web page request, the same way. */
  html: { report?: ExportReporter } | null;
  /** The last run: what the export could not do. */
  notes: { name: string; notes: string[] } | null;
  /** An export asked for while the agent is still writing the deck, waiting for "Download anyway". */
  partial: { request: ExportRequest; report?: ExportReporter; progress: WritingProgress } | null;
  running: boolean;
  openPdf(report?: ExportReporter): void;
  closePdf(): void;
  openHtml(report?: ExportReporter): void;
  closeHtml(): void;
  setNotes(notes: ExportUi['notes']): void;
}

/** A Shell PowerPoint variant as a request. */
export function pptxRequest(variant: string | undefined): ExportRequest {
  switch (variant) {
    case 'basic':
      return { format: 'pptx', fonts: 'basic' };
    case 'embed':
      return { format: 'pptx', fonts: 'embed' };
    case 'pictures':
      return { format: 'pptx', fonts: 'current', pictures: true };
    default:
      return { format: 'pptx', fonts: 'current' };
  }
}

/** The export dialogs' state. */
export const useExportUi = create<ExportUi>()((set) => ({
  pdf: null,
  html: null,
  notes: null,
  partial: null,
  running: false,
  openPdf(report) {
    set({ pdf: { report } });
  },
  closePdf() {
    set({ pdf: null });
  },
  openHtml(report) {
    set({ html: { report } });
  },
  closeHtml() {
    set({ html: null });
  },
  setNotes(notes) {
    set({ notes });
  },
}));

export function hasSlidesToExport(state = useDeck.getState()): boolean {
  return state.status === 'ready' && playableSlides(state).length > 0;
}

/**
 * PowerPoint's kinds. Share → Export lists each under "PowerPoint" (`PowerPoint · Current fonts`), with its own line;
 * the Download menu lists them on their own, so it names the format (`PowerPoint, current fonts`).
 */
export const PPTX_VARIANTS = [
  { id: 'current', label: 'Current fonts', menu: 'PowerPoint, current fonts', description: 'Editable; uses the deck’s fonts' },
  { id: 'basic', label: 'Basic fonts', menu: 'PowerPoint, basic fonts', description: 'Editable; fonts every computer has' },
  { id: 'pictures', label: 'Slides as pictures', menu: 'PowerPoint, slides as pictures', description: 'Each slide as one picture; text can’t be edited' },
] as const;

/** A variant's name in the Download menu, where no format name stands before it. */
export function menuLabel(format: string, variant: { id: string; label?: string }): string {
  const pptx = format === 'pptx' ? PPTX_VARIANTS.find((v) => v.id === variant.id) : undefined;
  return pptx?.menu ?? variant.label ?? variant.id;
}

/** The same formats and availability in the toolbar and Share → Export. */
export function exportFormats(hasSlides: boolean, hasCurrent: boolean, running: boolean): ChromeFormat[] {
  if (!mayExportHere(session().viewer.role, session().downloads)) return [];
  const disabled = !hasSlides || running;
  return [
    { format: 'pdf', label: 'PDF', description: 'One page per slide, with selectable text', interactive: true, disabled },
    {
      format: 'pptx',
      label: 'PowerPoint',
      description: 'Editable slides',
      disabled,
      variants: PPTX_VARIANTS.map(({ id, label, description }) => ({ id, label, description })),
    },
    { format: 'html', label: 'Web page (.html)', interactive: true, description: 'A self-contained page that presents the deck', disabled },
    { format: 'png', label: 'Current slide as image (.png)', disabled: disabled || !hasCurrent },
  ];
}

/** The page actions offered. */
function actions(): ChromeAction[] {
  const deck = useDeck.getState();
  return [
    { id: 'undo', disabled: deck.undo.length === 0 || deck.readOnly },
    { id: 'redo', disabled: deck.redo.length === 0 || deck.readOnly },
    { id: 'open_find' },
    ...(canComment() && currentSlide() ? [{ id: 'comment_selection' }] : []),
    { id: 'save_now', disabled: !isDirty(deck) || deck.readOnly },
    { id: 'present', label: 'Present', disabled: playableSlides().length === 0 },
  ];
}

/**
 * Runs the selected export. While the agent is
 * still writing the deck, the person is first asked whether to download the
 * slides written so far (`confirmed` skips the question).
 */
export async function startExport(request: ExportRequest, report?: ExportReporter, confirmed = false): Promise<void> {
  if (exportBusy()) {
    report?.('busy');
    return;
  }
  const writing = writingShortfall();
  if (writing && !confirmed) {
    useExportUi.setState({ partial: { request, report, progress: writing } });
    return;
  }
  report?.('started');
  useExportUi.setState({ running: true });
  try {
    const result = await runExport(request, undefined, { writing: writing ?? undefined });
    report?.('done');
    useExportUi.getState().setNotes(result.notes.length ? { name: result.name, notes: result.notes } : null);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    report?.('failed', reason);
    useExportUi.getState().setNotes({ name: 'Download failed', notes: [reason] });
  } finally {
    useExportUi.setState({ running: false });
  }
}

/** Answers the "only x of y slides so far" question. */
export function answerPartialExport(download: boolean): void {
  const waiting = useExportUi.getState().partial;
  if (!waiting) return;
  useExportUi.setState({ partial: null });
  if (download) void startExport(waiting.request, waiting.report, true);
  else waiting.report?.('declined', 'The deck is still being written.');
}

/** Routes a format choice to its options dialog or directly to the exporter. */
export function requestExport(format: string, variant?: string, report?: ExportReporter): void {
  if (!mayExportHere(session().viewer.role, session().downloads)) {
    report?.('unsupported');
    return;
  }
  const ui = useExportUi.getState();
  if (ui.running || exportBusy() || ui.pdf || ui.html || ui.partial) {
    report?.('busy');
    return;
  }
  ui.setNotes(null);
  switch (format) {
    case 'pdf': return ui.openPdf(report);
    case 'html': return ui.openHtml(report);
    case 'pptx': return void startExport(pptxRequest(variant), report);
    case 'png': {
      const id = useView.getState().current;
      if (id) return void startExport({ format, slideId: id }, report);
    }
  }
  report?.('unsupported');
}

/** Starts reporting to the Shell, if there is one. */
export function startShellBridge(): void {
  const shell = session().shell;
  if (!shell) return;
  const report = chromeReporter(shell, () => {
    const deck = useDeck.getState();
    const comments = useComments.getState();
    return {
      agent: agentChrome(useAgent.getState().status),
      exports: false,
      history: slideHistory.store.getState().available,
      ...(deck.status === 'ready' ? { saved: shellSaved(deck.save) } : {}),
      leaveLosesWork: isDirty(deck) && deck.save !== 'saved',
      actions: actions(),
      formats: exportFormats(hasSlidesToExport(deck), !!useView.getState().current, useExportUi.getState().running),
      ...(comments.available
        ? { comments: { available: true, on: comments.on, open: comments.listOpen, count: openMessageCount(comments.threads), pageButton: false } }
        : {}),
    };
  });
  report();
  useAgent.subscribe(report);
  useDeck.subscribe(report);
  useComments.subscribe(report);
  useView.subscribe((state, previous) => {
    if (state.current !== previous.current) report();
  });
  useExportUi.subscribe(report);
  slideHistory.store.subscribe(report);
  shell.onFilesChanged(() => true);
  shell.onCommand((command) => {
    switch (command.cmd) {
      case 'history':
        slideHistory.toggle();
        return;
      case 'exports':
        return [];
      case 'action':
        switch (command.id) {
          case 'undo':
            undo();
            break;
          case 'redo':
            redo();
            break;
          case 'comment_selection': {
            const slide = currentSlide();
            if (slide && canComment()) {
              const view = useView.getState();
              if (view.mode !== 'edit') view.setMode('edit');
              const comments = useComments.getState();
              comments.setOn(true);
              comments.setDraft(elementAnchor(slide, view.selection.length === 1 ? view.selection[0]! : null));
            }
            break;
          }
          case 'open_find':
            useView.getState().toggle('findOpen', true);
            break;
          case 'save_now':
            retryNow();
            void flush();
            break;
          case 'present':
            startShow('current', 'screen');
            break;
        }
        return;
      case 'comments_mode': {
        const comments = useComments.getState();
        const on = command.on ?? !comments.on;
        if (on && !canComment()) return;
        comments.setOn(on);
        if (on && command.anchor) {
          const anchor = parseAnchor(command.anchor);
          if (anchor.slide === useView.getState().current) comments.setDraft(anchor);
        }
        return;
      }
      case 'comments_list': {
        const comments = useComments.getState();
        comments.setListOpen(command.open ?? !comments.listOpen);
        return;
      }
      case 'export_format':
        requestExport(command.format, command.variant, (state, reason) => shell.exportState(command.request, state, reason));
        return;
      default:
        return;
    }
  });
}
