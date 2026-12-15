/**
 * The owner session as its app shows it: which conversation what the person sends goes to (its title there), and the
 * model and reasoning effort it works with. The daemon reads them from the app's own records (its profile's
 * `sessionInfo`); a part it does not know is left out.
 */

import { MessagesSquare } from 'lucide-react';
import { t } from '../../lib/i18n.ts';
import { useOwner } from '../hooks.ts';
import { ownerSessionOf, type OwnerSessionView } from '../model.ts';

/** The model with its effort, short (`Gemini 4 Carbon (High)`); `null` when neither is known. */
export function modelText(view: OwnerSessionView | null): string | null {
  if (!view) return null;
  if (view.model && view.effort) return t('modelWithEffort', { model: view.model, effort: view.effort });
  if (view.model) return view.model;
  return view.effort ? t('sessionEffort', { effort: view.effort }) : null;
}

/** Each known part on a line of its own, for a tooltip: the session in its app, the model, the effort. */
export function sessionTip(view: OwnerSessionView | null): string | undefined {
  if (!view || (!view.title && !view.model && !view.effort)) return undefined;
  return [
    view.title ? t('sessionInApp', { app: view.app, title: view.title }) : view.app,
    view.model ? t('sessionModel', { model: view.model }) : null,
    view.effort ? t('sessionEffort', { effort: view.effort }) : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** The owner session, as the person knows it in its app; `null` with no owner. */
export function useOwnerSession(): OwnerSessionView | null {
  return ownerSessionOf(useOwner());
}

/** The Ask pane's card on the owner session: its title, then its app and model with its effort (the whole in its tooltip). Nothing when none is known. */
export function OwnerSessionCard() {
  const view = useOwnerSession();
  if (!view || (!view.title && !view.model && !view.effort)) return null;
  const details = [view.app, modelText(view)].filter(Boolean).join(' · ');
  return (
    <div data-testid="owner-session" title={sessionTip(view)} className="mb-3.5 flex items-start gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-2">
      <MessagesSquare className="mt-0.5 size-3.5 shrink-0 text-fg-muted" aria-hidden />
      <div className="min-w-0 flex-1">
        {view.title ? <p className="m-0 truncate text-[13px] font-medium text-fg">{view.title}</p> : null}
        <p className="m-0 text-xs text-fg-muted [overflow-wrap:anywhere]">{details}</p>
      </div>
    </div>
  );
}
