/**
 * Display strings for what the page reports: its actions' names and why an
 * action or export format is disabled.
 */

import type { ChromeAction, ChromeCommand, ChromeReport, ChromeWhy } from '@openartifactsai/protocol';
import { t, type MessageKey } from '../lib/i18n.ts';
import { commentsViewOnly, countText, humanize } from './model.ts';

const ACTION_NAME: Record<string, MessageKey> = {
  save_now: 'actionSaveNow',
  open_find: 'actionOpenFind',
  undo: 'actionUndo',
  redo: 'actionRedo',
  edit_page: 'actionEditPage',
  use_page: 'actionUsePage',
  comment_selection: 'actionCommentSelection',
  open_page_list: 'actionOpenPageList',
  hand_off_code: 'actionHandOffCode',
};

const WHY_TEXT: Record<ChromeWhy, MessageKey> = {
  older_version: 'whyOlderVersion',
  agent_working: 'whyAgentWorking',
  draft_open: 'whyDraftOpen',
  comments_on: 'whyCommentsOn',
  needs_agent: 'whyNeedsAgent',
  unsaved: 'whyUnsaved',
  other: 'whyOther',
};

/** A page action's name: the Shell's own for built-in ids, else the page's label, else the id. */
export function actionLabel(action: ChromeAction): string {
  const key = ACTION_NAME[action.id];
  return key ? t(key) : (action.label ?? humanize(action.id));
}

/** Why an action or format is disabled, for its tooltip. */
export function whyText(why: ChromeWhy | undefined, agent: string, say: typeof t = t): string | undefined {
  return why ? say(WHY_TEXT[why], { agent }) : undefined;
}

/** The comments button's words: its tooltip, its accessible name and description, and the caret menu's Annotate row. */
export interface CommentsButtonWords {
  /** The tooltip's first (or only) line. */
  title: string;
  /** The key that turns comment mode on and off, shown after the title; only where the tip has a second line. */
  shortcut?: string;
  /** The tooltip's second line. */
  description?: string;
  /** The button's accessible name. */
  label: string;
  /** The button's accessible description. */
  ariaDescription?: string;
  /** Why the viewer cannot comment now, or null. */
  blocked: string | null;
  /**
   * The caret menu's "Mark…" row, where the page annotates and the viewer may write: its command turns comment
   * mode on with the pen; `off`: why it is off.
   */
  annotate?: { command: ChromeCommand; off?: string };
}

/** "Mark…": comment mode on, starting with the pen. */
const ANNOTATE_COMMAND: ChromeCommand = Object.freeze({ cmd: 'comments_mode', on: true, tool: 'pen' });

/**
 * What the comments button says. A page that reports `annotate` offers marks in comment mode: while the viewer may
 * comment there, the tip reads "Comment or mark" with the C key and a sentence under it, and the button is named
 * the same way. Everywhere else it says what it always has: "Comments", "Done commenting", "Comment, N open", with
 * ", new activity" for unread news, or why commenting is off. `readOnly`: the viewer may only read the comments.
 */
export function commentsButtonWords(comments: NonNullable<ChromeReport['comments']>, readOnly: boolean, agent: string, say: typeof t = t): CommentsButtonWords {
  const listOnly = comments.listOnly === true;
  const count = Math.max(0, comments.count || 0);
  const viewOnly = commentsViewOnly(comments);
  const blocked = viewOnly
    ? say('commentingViewOnly')
    : comments.blocked
      ? comments.blocked === 'older_version' ? say('cantCommentOlderVersion') : (whyText(comments.blocked, agent, say) ?? null)
      : null;
  const writes = comments.annotate === true && !listOnly && !readOnly && !viewOnly;
  const annotating = writes && !blocked;
  const open = count > 0 && !comments.open;
  const said = listOnly
    ? say('comments')
    : comments.on
      ? say('doneCommenting')
      : annotating
        ? open ? say('commentOrAnnotateCount', { count: countText(count) }) : say('commentOrAnnotate')
        : open ? say('commentCount', { count: countText(count) }) : say('comments');
  const unread = comments.unread === true;
  const title = blocked ?? (unread ? say('newActivity', { label: said }) : said);
  const annotate = writes ? { command: ANNOTATE_COMMAND, ...(blocked ? { off: blocked } : {}) } : undefined;
  if (!annotating) {
    return { title, label: say('comments'), ariaDescription: blocked ?? (unread ? say('hasUnreadComments') : undefined), blocked, ...(annotate ? { annotate } : {}) };
  }
  // In comment mode the tip says how to leave it; the sentence on how to use it is for before.
  const description = comments.on ? undefined : say('commentOrAnnotateHint');
  return { title, shortcut: 'C', ...(description ? { description } : {}), label: title, ...(description ? { ariaDescription: description } : {}), blocked, annotate: annotate ?? { command: ANNOTATE_COMMAND } };
}
