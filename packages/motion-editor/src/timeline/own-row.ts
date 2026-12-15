/**
 * Taking a video scene off the strip into a row of its own (its menu, or dragging its card below the strip), as one
 * undo step; undo puts it back in the row of scenes.
 */

import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  HAND_TITLES_MODULE,
  LAID_MODULE,
  RECUT_MODULE,
  SCENES_MODULE,
  assetDocumentPath,
  isAssetDocument,
  parseLaidRecord,
  sceneModuleName,
  sceneRecutEntries,
  withRecutEntriesText,
} from '@openartifactsai/motion-core';
import { moduleDocuments, writeStep } from '../clips/edits.ts';
import { videoSceneFilm } from '../clips/remove-video.ts';
import { filmSource } from '../host/live-film.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { useFilm } from '../stores/film.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { readRecord, recordText, refusesLaterRecord } from '../tweaks/record-documents.ts';
import { focusSceneCard } from './move-scene.ts';
import { planOwnRow, type OwnRowPlan } from './own-row-plan.ts';
import * as words from './words.ts';

const FOCUS_TRIES = 40;
const FOCUS_EVERY_MS = 100;

function ownRowPlan(index: number): OwnRowPlan | null {
  if (refusesLaterRecord(LAID_MODULE, 'items')) return null;
  const parts = useFilm.getState().clock?.parts ?? [];
  const documents = filmSource.documents();
  return planOwnRow({
    parts,
    index,
    laid: readRecord(LAID_MODULE, parseLaidRecord),
    film: videoSceneFilm(documents),
    mimeOf: (name) => {
      const asset = documents.get(assetDocumentPath(name));
      return isAssetDocument(asset) ? asset.mime : undefined;
    },
  });
}

/** How many voiceover lines start before the one before them has ended. */
const overlapping = (lines: ReadonlyArray<{ at: number; dur: number }>): number => {
  const sorted = [...lines].sort((a, b) => a.at - b.at);
  return sorted.filter((line, at) => at > 0 && sorted[at - 1]!.at + sorted[at - 1]!.dur > line.at + 0.05).length;
};

/** Once the voiceover has been placed again after the move, says so when more of its lines now overlap. */
function watchVoiceOverlap(): void {
  const before = useVoiceover.getState().lines;
  if (before === null) return;
  const had = overlapping(before);
  const stop = useVoiceover.subscribe((state) => {
    if (state.lines === before) return;
    stop();
    if (state.lines !== null && overlapping(state.lines) > had) toast.add({ title: words.VOICEOVER_OVERLAP_AFTER_MOVE });
  });
}

/** The scene at `index` can go to its own row now. */
export const mayMoveToOwnRow = (index: number): boolean => ownRowPlan(index) !== null;

/** Focus on what `find` returns, once it is on the page. */
function focusOnceShown(find: () => HTMLElement | null): void {
  let left = FOCUS_TRIES;
  const look = (): void => {
    const element = find();
    if (element !== null) element.focus({ preventScroll: true });
    else if ((left -= 1) > 0) setTimeout(look, FOCUS_EVERY_MS);
  };
  look();
}

const laidBar = (id: string) => (): HTMLElement | null => document.querySelector<HTMLElement>(`[data-laid-id="${id}"]`);

/** Moves the scene at `index` to its own row; `false`, after saying why when it can, when it did not. */
export function moveToOwnRow(index: number): boolean {
  if (useWorking.getState().activity === 'working') {
    toast.add({ title: words.changeOnceDone(agentName()) });
    return false;
  }
  const sceneId = useFilm.getState().clock?.parts[index]?.key ?? null;
  const plan = ownRowPlan(index);
  if (plan === null || sceneId === null) return false;
  const number = index + 1;
  let undone = false;
  const kept = sceneRecutEntries(recordText(RECUT_MODULE), sceneId);
  const changes = new Map<string, string | null>([
    [SCENES_MODULE, plan.scenes],
    [sceneModuleName(sceneId), null],
    [LAID_MODULE, plan.laid],
  ]);
  if (plan.titles !== null) changes.set(HAND_TITLES_MODULE, plan.titles);
  const wrote = writeStep(
    moduleDocuments(changes),
    words.MOVE_TO_OWN_ROW,
    words.OWN_ROW_STALE,
    {
      undo: words.backInSceneRow(number),
      redo: words.movedToOwnRow(number),
      // Its trims, splits and names go back into the recut with it.
      alsoBack: () => {
        const text = withRecutEntriesText(recordText(RECUT_MODULE), kept);
        return text === undefined ? new Map() : moduleDocuments(new Map([[RECUT_MODULE, text]]));
      },
      then: () => {
        undone = !undone;
        if (undone)
          focusOnceShown(() => {
            if (useFilm.getState().clock?.parts[index]?.key !== sceneId) return null;
            focusSceneCard(index);
            return document.activeElement instanceof HTMLElement && document.activeElement.closest(`[data-scene-button="${index}"]`) !== null ? document.activeElement : null;
          });
        else focusOnceShown(laidBar(plan.item.id));
      },
    },
  );
  if (!wrote) return false;
  watchVoiceOverlap();
  announce(words.movedToOwnRow(number));
  focusOnceShown(laidBar(plan.item.id));
  return true;
}
