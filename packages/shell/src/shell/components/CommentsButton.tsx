import { ChevronDown, MessageCircle } from 'lucide-react';
import type { ChromeCommand, ChromeReport } from '@openartifactsai/protocol';
import { Menu, MenuItem, Tooltip, cn } from '@openartifactsai/ui';
import { t } from '../../lib/i18n.ts';
import { useShell } from '../store.ts';
import { useAgentName } from '../hooks.ts';
import { commentsButtonWords } from '../labels.ts';
import { actionOf, commentPinsRow, commentsButtonOf, commentsViewOnly, countText, showsComments } from '../model.ts';

/** Why Show / Hide comment pins is off. */
const PINS_OFF = { commenting: 'pinsAlwaysShow', writing: 'finishCommentFirst', saving: 'availableOnceSaved' } as const;

/**
 * The comments button: comment mode on and off, a filled bubble
 * while on ("Done commenting"), an outlined one with a dot while open
 * comments wait ("Comment, N open"), and a dot with ", new activity" while
 * the page says the viewer has comment news they have not looked at; and a
 * caret whose menu shows the comments list ("Show all comments N") or hides
 * it ("Hide comments"), and Show / Hide comment pins where the page lets its
 * pins be hidden outside comment mode. Where the page's button only shows
 * and hides the list, it is one "Comments" button, filled while the list is
 * open. Where the page says the viewer may only read the comments
 * (view-only access), the button and its caret are off, saying why.
 * Where the page offers marks in comment mode (`annotate`), the tip reads
 * "Comment or mark  C" over a sentence on what to do, and the menu
 * starts with "Mark…", which turns comment mode on with the pen.
 */
export function CommentsButton({ comments, command, readOnly = false, disabled = false }: {
  comments: ChromeReport['comments'];
  command: (command: ChromeCommand) => void;
  readOnly?: boolean;
  disabled?: boolean;
}) {
  const selection = useShell(state => actionOf(state.report, 'comment_selection'));
  const agent = useAgentName();
  if (!comments || !showsComments({ comments })) return null;
  const listOnly = comments.listOnly === true;
  const { pressed, press, menu } = commentsButtonOf(comments, readOnly);
  const on = comments.on;
  const filled = listOnly ? pressed : on;
  const count = Math.max(0, comments.count || 0);
  const waiting = !listOnly && !on && count > 0;
  const unread = comments.unread === true;
  const viewOnly = commentsViewOnly(comments);
  const words = commentsButtonWords(comments, readOnly, agent);
  const blocked = words.blocked;
  const pins = commentPinsRow(comments);
  const annotate = words.annotate;
  return (
    <span data-comments-button="" data-comments-annotate={words.shortcut ? '' : undefined} className="inline-flex items-center">
      <Tooltip label={words.title} shortcut={words.shortcut} description={words.description}>
        <button
          type="button"
          aria-label={words.label}
          aria-description={words.ariaDescription}
          aria-keyshortcuts={words.shortcut}
          disabled={disabled || !!blocked}
          aria-pressed={pressed}
          data-comments-list-only={listOnly ? '' : undefined}
          className={cn(
            'inline-flex size-8 shrink-0 items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-hover hover:text-fg',
            'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent',
            filled && 'text-fg',
            listOnly && pressed && 'bg-hover',
          )}
          onClick={() => command(press)}
        >
          <span className="relative inline-flex">
            <MessageCircle className="size-4" fill={filled ? 'currentColor' : 'none'} />
            {waiting || unread ? <span aria-hidden data-comments-dot="" data-comments-unread={unread ? '' : undefined} className="absolute -right-0.5 -top-px size-1.5 rounded-full bg-accent ring-[1.5px] ring-surface" /> : null}
          </span>
        </button>
      </Tooltip>
      {menu && <Menu
        align="end"
        trigger={
          <button
            type="button"
            aria-label={t('commentOptions')}
            disabled={disabled || viewOnly}
            title={t('commentOptions')}
            className="-ml-0.5 inline-flex h-8 w-5 shrink-0 items-center justify-center rounded-control text-fg-muted hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent data-[popup-open]:bg-hover"
          >
            <ChevronDown className="size-3" />
          </button>
        }
      >
        {annotate && (
          <MenuItem
            disabled={annotate.off !== undefined}
            title={annotate.off}
            description={annotate.off}
            data={{ 'data-comments-annotate-item': '' }}
            onSelect={() => command(annotate.command)}
          >
            {t('annotateMenu')}
          </MenuItem>
        )}
        {selection && !readOnly && (
          <MenuItem disabled={selection.disabled} onSelect={() => command({ cmd: 'action', id: selection.id })}>
            {t('actionCommentSelection')}
          </MenuItem>
        )}
        {comments.open ? (
          <MenuItem onSelect={() => command({ cmd: 'comments_list', open: false })}>{t('hideComments')}</MenuItem>
        ) : (
          <MenuItem onSelect={() => command({ cmd: 'comments_list', open: true })}>
            <span className="flex items-center gap-6">
              <span className="flex-1" aria-hidden={count ? true : undefined}>{t('showAllComments')}</span>
              {count ? (
                <>
                  <span aria-hidden className="text-xs text-fg-subtle">{countText(count)}</span>
                  <span className="sr-only">{t('showAllCommentsCount', { count: countText(count) })}</span>
                </>
              ) : null}
            </span>
          </MenuItem>
        )}
        {pins && (
          <MenuItem
            disabled={pins.off !== undefined}
            title={pins.off === undefined ? undefined : t(PINS_OFF[pins.off])}
            description={pins.off === undefined ? undefined : t(PINS_OFF[pins.off])}
            onSelect={() => command({ cmd: 'comment_pins', show: pins.show })}
          >
            {pins.show ? t('showCommentPins') : t('hideCommentPins')}
          </MenuItem>
        )}
      </Menu>}
    </span>
  );
}
