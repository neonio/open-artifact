import { uiText } from '../i18n/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { Maximize2, X } from 'lucide-react';
import { isElementLocked, type LinkElement } from '@openartifactsai/whiteboard-core';
import { canEditBoard } from '../services/actions.ts';
import { cardSource, useLinkInfo } from '../services/linked-artifacts.ts';
import { useBoardRecovery } from '../services/load-recovery.ts';
import { maybeSession } from '../services/session.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { focusBoardHome } from './embed-control.ts';

/** The surrounding board owns pointer gestures until the person enters the frame. */
export function ArtifactFrame({ item }: { item: LinkElement }) {
  const info = useLinkInfo(item.href);
  const paused = useBoardRecovery(s => s.paused);
  const selected = useSelection(s => s.ids.length === 1 && s.ids[0] === item.id);
  const comments = useTool(s => s.commentMode);
  const [entered, enter] = useState<string>();
  const frame = useRef<HTMLIFrameElement>(null);
  const source = cardSource(item, info, maybeSession()?.shell, canEditBoard() && !isElementLocked(item));
  const current = !paused && !comments && !!source && source.url === entered && selected;
  useEffect(() => {
    if (!current) enter(undefined);
    else frame.current?.focus({ preventScroll: true });
  }, [current]);
  if (paused || !source || !info) return <div className="wb-linked-fallback">{paused ? uiText('Preview paused') : uiText('Open link to view this artifact')}</div>;
  const label = current ? uiText('Return to board') : source.editing ? uiText('Edit in page') : uiText('View in page');
  return (
    <div className="wb-linked-preview" data-entered={current || undefined}>
      <iframe
        ref={frame} key={source.url} title={info.title} src={source.url} loading="lazy" referrerPolicy="no-referrer"
        tabIndex={current ? 0 : -1} inert={!current} aria-hidden={!current}
      />
      <button type="button" aria-label={label} disabled={comments} data-no-pan="" data-wb-chrome=""
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation();
          if (current) {
            enter(undefined);
            focusBoardHome();
          } else {
            useSelection.getState().select([item.id]);
            enter(source.url);
          }
        }}>
        {current ? <X size={16} /> : <Maximize2 size={16} />}
        {label}
      </button>
    </div>
  );
}
