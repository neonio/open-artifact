import { uiText } from '../i18n/labels.ts';
export const WHOLE_ANIMATION = uiText('The whole animation');
export const YOU = uiText('You');
export const COMMENTS_HINT = uiText('Click the picture to comment on that moment. R marks a stretch, Enter comments on it.');
export const RANGE_TOO_SHORT = uiText('That stretch is too short to comment on, so the comment is on this moment.');
export const rangeFrom = (time: string): string => uiText('Stretch from {0}: Enter to comment on it', time);
export const LEAVE_COMMENT_MODE = uiText('Leave comment mode');
export const MARK_STRETCH = uiText('Mark the start of a stretch to comment on');
export const COMMENT_HERE = uiText('Comment on this moment (or the marked stretch)');
export const TOGGLE_COMMENT_MODE = uiText('Comment mode');
export const COMMENTS_ON_TIMELINE = uiText('Comments');
export const commentNumberAt = (number: number, time: string, scene: string, resolved: boolean, drawn = false): string =>
  uiText('Comment {0} at {1}{2}{3}{4}', number, time, scene.trim() === '' ? '' : `, ${scene}`,
    drawn ? uiText(', with a drawing') : '', resolved ? uiText(', resolved') : '');
export const commentOnStretch = (number: number, start: string, end: string, resolved: boolean): string =>
  uiText('Comment {0} on {1}\u2013{2}{3}', number, start, end, resolved ? uiText(', resolved') : '');
export const plusCount = (count: number): string => `+${count}`;
export const moreCommentsNear = (count: number, time: string): string => (count === 1 ? uiText('+1 comment near {0}', time) : uiText('+{0} comments near {1}', count, time));
export const firstCommentsNear = (time: string): string => uiText('Back to the first comments near {0}', time);
export const commentPictureAt = (time: string): string => uiText('Comment on the picture at {0}', time);
export const COMMENT_PICTURE_NOW = uiText('Comment on the picture at the current moment');
export const commentPictureFrom = (start: string, end: string): string => uiText('Comment on the picture from {0} to {1}', start, end);
export const MARKED_HELP = uiText('Return comments on this stretch of time; Left and Right arrow move its end; Escape or R goes back to one moment');
export const MARKED_HELP_NO_ESCAPE = uiText('Return comments on this stretch of time; Left and Right arrow move its end; R goes back to one moment');
export const RETURN_OR_SPACE = uiText('Return or Space comments here');
export const ARROWS_CHANGE_MOMENT = uiText('Left and Right arrow change the moment');
export const R_MARKS_STRETCH = uiText('R marks the start of a stretch of time');
export const MARKS_HOLD_FRAME = uiText('Your marks are on this frame. Write the comment or clear the marks to move the film.');
export const CLEAR_MARKS = uiText('Clear marks');
