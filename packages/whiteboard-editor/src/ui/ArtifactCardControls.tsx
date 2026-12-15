import { uiText } from '../i18n/locale.ts';
import { useRef } from 'react';
import { ARTIFACT_FRAME, isElementLocked, type LinkElement } from '@openartifactsai/whiteboard-core';
import { canEditBoard, editElements } from '../services/actions.ts';
import { LOCKED_MESSAGE } from '../services/announce.ts';
import { cardSource, useLinkInfo } from '../services/linked-artifacts.ts';
import { maybeSession } from '../services/session.ts';
import { ChromeButton, Tip, type ChromeSide } from './chrome.tsx';

/** Toggling the face preserves its size for the next toggle and keeps its destination. */
export function ArtifactCardControls({ link, side }: { link: LinkElement; side: ChromeSide }) {
  const info = useLinkInfo(link.href);
  const last = useRef<LinkElement['preview']>(undefined);
  const active = link.preview;
  const canShow = cardSource(link, info, maybeSession()?.shell, canEditBoard());
  if (!canShow && !active) return null;
  const locked = isElementLocked(link);
  const change = (preview: LinkElement['preview']): void => {
    if (!canEditBoard() || locked) return;
    if (active) last.current = active;
    editElements((elements) => elements.map((item) => {
      if (item.id !== link.id || item.type !== 'link' || item.href !== link.href || isElementLocked(item)) return item;
      const { preview: _, ...card } = item;
      return preview ? { ...card, preview } : card;
    }), { label: uiText('Change link view') });
  };
  const label = active ? uiText('Show as card') : uiText('Show in page');
  return (
    <>
      <Tip side={side} label={locked ? LOCKED_MESSAGE : active ? label : uiText('Show this artifact in the page?')}>
        <ChromeButton data-wb-card-switch="" disabled={locked} onClick={() => change(active ? undefined : last.current ?? ARTIFACT_FRAME)}>
          {label}
        </ChromeButton>
      </Tip>
      {active && canShow && (
        <Tip side={side} label={locked ? LOCKED_MESSAGE : active.editable ? uiText('People with edit access can edit it here.') : uiText('View only here')}>
          <ChromeButton data-wb-card-edit="" disabled={locked} aria-pressed={active.editable} pressed={active.editable}
            onClick={() => change({ ...active, editable: !active.editable })}>
            {uiText("Allow edits")}
          </ChromeButton>
        </Tip>
      )}
    </>
  );
}
