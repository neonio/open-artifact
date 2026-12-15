/**
 * What the board says in a few places that had no words before: a screen
 * sketch's parts, an arrow's route, a form answer's question, the keys of
 * typing, a group reached with Tab, the cursor chat line, crops, uploads,
 * hidden layers, comment mode, comments shown from the list and hidden
 * agent work.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { ArrowElement, BoardElement, NoteElement, SketchPart, SketchPartRole, TextElement } from '@openartifactsai/whiteboard-core';
import { uploadStatusText } from '../src/collab/upload-store.ts';
import { describeAnswer, describeElement } from '../src/elements/describe.ts';
import { cursorAskAboutWords, mentionsName, NOT_SENT_TO_AGENT } from '../src/lib/cursor-ask.ts';
import { CHAT_ASK_IDLE_MS, CHAT_IDLE_MS, lineIdle } from '../src/lib/line-idle.ts';
import { FOLLOW_AGENT_ANNOUNCEMENTS } from '../src/lib/follow-agent.ts';
import { itemHintTexts, typingHintText } from '../src/lib/item-hints.ts';
import { layerHiddenEndedMessage, LAYER_MESSAGES } from '../src/lib/layer-picking.ts';
import { SCREEN_LAYER_MESSAGES } from '../src/lib/screen-parts.ts';
import { mediaRefusalMessage, mediaReplaceRefusalMessage } from '../src/lib/media.ts';
import { sketchPartSentence, sketchPartsSummary } from '../src/lib/sketch-summary.ts';
import { commentItemMessage, inGroupMessage, NOW_ON_COMMENT_ITEM } from '../src/services/announce.ts';
import { cropEndMessage } from '../src/selection/crop-guard.ts';
import { returnGoesIntoGroup, type GroupEntryState } from '../src/services/group-keys.ts';
import { COMMENT_MODE_TOOL_GRACE_MS, commentModeLeftOnPurpose, markCommentModeLeaving } from '../src/state/tool.ts';

/** Words set apart from the sentence around them, as parts say them. */
const iso = (words: string): string => `\u2068${words}\u2069`;

/** A sketch part with `role`. */
function part(role: SketchPartRole | undefined, extra: Partial<SketchPart> = {}): SketchPart {
  return { tag: 'div', start: 0, text: '', first: '', box: [0, 0, 10, 10], moved: [0, 0], hidden: false, holds: false, ...(role ? { role } : {}), ...extra };
}

describe('a screen sketch\u2019s parts', () => {
  it('says each part by its role and words', () => {
    assert.equal(sketchPartSentence({ kind: 'heading', words: 'Sign in.' }), `Heading: ${iso('Sign in')}.`);
    assert.equal(sketchPartSentence({ kind: 'button', words: 'Go' }), `Button: ${iso('Go')}.`);
    assert.equal(sketchPartSentence({ kind: 'field', words: 'Email' }), `Field: ${iso('Email')}.`);
    assert.equal(sketchPartSentence({ kind: 'image', words: 'Logo' }), `Field: ${iso('Logo')}.`);
    assert.equal(sketchPartSentence({ kind: 'button', words: '' }), 'Button.');
    assert.equal(sketchPartSentence({ kind: 'bar', words: '' }), 'Progress bar.');
    assert.equal(sketchPartSentence({ kind: 'checkbox', words: 'Remember me', on: true }), `Checkbox: ${iso('Remember me')}, checked.`);
    assert.equal(sketchPartSentence({ kind: 'checkbox', words: '', on: false }), 'Checkbox, not checked.');
    assert.equal(sketchPartSentence({ kind: 'radio', words: 'Monthly', on: false }), `Radio button: ${iso('Monthly')}, not selected.`);
    assert.equal(sketchPartSentence({ kind: 'radio', words: '', on: true }), 'Radio button, selected.');
  });

  it('cuts long words to 40 letters', () => {
    const said = sketchPartSentence({ kind: 'heading', words: 'x'.repeat(60) });
    assert.equal(said, `Heading: ${iso(`${'x'.repeat(39)}\u2026`)}.`);
  });

  it('says a list\u2019s items, the current one marked, numbers for empty ones, the rest counted', () => {
    assert.equal(sketchPartSentence({ kind: 'tabs', items: [{ words: 'Home', on: true }, { words: '', on: false }] }), `Tabs: ${iso('Home')} (current), 2.`);
    const items = Array.from({ length: 11 }, (_, index) => ({ words: `S${index + 1}`, on: index === 9 }));
    assert.equal(
      sketchPartSentence({ kind: 'steps', items }),
      `Steps: ${items.slice(0, 8).map((item) => iso(item.words)).join(', ')}, ${iso('S10')} (current), and 2 others.`,
    );
    assert.equal(sketchPartSentence({ kind: 'menu', items: [] }), '');
  });

  it('says only parts that have a role and drew something, the rest past 12 counted', () => {
    assert.equal(sketchPartsSummary([part({ kind: 'button', words: 'Go' }), part(undefined), part({ kind: 'heading', words: 'Hi' }, { empty: true })]), `Button: ${iso('Go')}.`);
    const many = Array.from({ length: 14 }, () => part({ kind: 'button', words: '' }));
    assert.equal(sketchPartsSummary(many), `${Array.from({ length: 12 }, () => 'Button.').join(' ')} and 2 others`);
    assert.equal(sketchPartsSummary([]), '');
  });

  it('has a hint about changing its words', () => {
    assert.equal(itemHintTexts().sketch, 'To change its words, ask the agent.');
  });
});

describe('an arrow\u2019s route', () => {
  const a: NoteElement = { id: 'a', type: 'note', x: 0, y: 0, w: 100, h: 100, color: 'yellow', text: 'A', tilt: 0 };
  const b: NoteElement = { ...a, id: 'b', x: 300, text: 'B' };
  const byId = new Map<string, BoardElement>([a, b].map((element) => [element.id, element]));
  const arrow: ArrowElement = { id: 'r', type: 'arrow', from: 'a', to: 'b', head: 'end', dash: false, color: '#1f1e1d' };

  it('is said after the ends when straight or curved, not for the elbow', () => {
    assert.doesNotMatch(describeElement(arrow, byId), /straight|curved/);
    assert.match(describeElement({ ...arrow, bow: 0 }, byId), /, straight$/);
    assert.match(describeElement({ ...arrow, bow: 0.3 }, byId), /, curved$/);
  });
});

describe('a form answer', () => {
  const question: TextElement = { id: 'q', type: 'text', x: 0, y: 0, text: 'Your name?', size: 'body', color: '#1f1e1d', wrap: 200, groups: ['f'] };
  const answer: TextElement = { id: 'a', type: 'text', x: 0, y: 40, text: '', size: 'body', color: '#1f1e1d', wrap: 200, groups: ['f'], placeholder: 'Jane' };

  it('names the question right above it in its group', () => {
    assert.equal(describeAnswer(answer, [question, answer]), 'Not answered yet: \u201cYour name?\u201d');
    assert.equal(describeAnswer({ ...answer, text: 'Sam' }, [question, { ...answer, text: 'Sam' }]), 'Answer to \u201cYour name?\u201d');
  });

  it('says nothing for text outside a group, without a placeholder, or under another answer', () => {
    assert.equal(describeAnswer({ ...answer, groups: undefined }, [question, answer]), undefined);
    assert.equal(describeAnswer({ ...answer, placeholder: undefined }, [question, answer]), undefined);
    assert.equal(describeAnswer(answer, [{ ...question, x: 30 }, answer]), undefined);
    assert.equal(describeAnswer(answer, [question, { ...answer, id: 'a0', y: 20 }, answer]), undefined);
  });
});

describe('the keys of typing', () => {
  it('names Return and the key that adds the next one', () => {
    assert.equal(typingHintText(true), 'Return starts a new line and Tab indents. Press Escape to finish, or Command Return to finish and add the next one.');
    assert.equal(typingHintText(false), 'Enter starts a new line and Tab indents. Press Escape to finish, or Ctrl+Enter to finish and add the next one.');
  });
});

describe('a group reached with Tab', () => {
  const board: BoardElement[] = [
    { id: 'n1', type: 'note', x: 0, y: 0, w: 100, h: 100, color: 'yellow', text: '', tilt: 0, groups: ['g1', 'g2'] },
    { id: 'n2', type: 'note', x: 0, y: 0, w: 100, h: 100, color: 'yellow', text: '', tilt: 0, groups: ['g1', 'g2'] },
    { id: 'n3', type: 'note', x: 0, y: 0, w: 100, h: 100, color: 'yellow', text: '', tilt: 0, groups: ['g2'] },
  ];
  const plain: GroupEntryState = { commenting: false, readOnly: false, placing: false, connecting: false, acts: false };

  it('is said with its size, and the key that goes in when Return would', () => {
    assert.equal(inGroupMessage(3), 'In a group of 3.');
    assert.equal(inGroupMessage(3, 'Return'), 'In a group of 3. Press Return to go in.');
  });

  it('goes in with Return unless commenting, placing or connecting, or Return acts on the item', () => {
    const outer = new Set(['n1', 'n2', 'n3']);
    const inner = new Set(['n1', 'n2']);
    assert.equal(returnGoesIntoGroup(board, 'n1', outer, plain), true);
    assert.equal(returnGoesIntoGroup(board, 'n1', outer, { ...plain, commenting: true }), false);
    assert.equal(returnGoesIntoGroup(board, 'n1', outer, { ...plain, placing: true }), false);
    assert.equal(returnGoesIntoGroup(board, 'n1', outer, { ...plain, connecting: true, readOnly: true }), true);
    assert.equal(returnGoesIntoGroup(board, 'n1', outer, { ...plain, acts: true }), true);
    assert.equal(returnGoesIntoGroup(board, 'n1', inner, { ...plain, acts: true }), false);
  });
});

describe('the cursor chat line', () => {
  it('says what a request is about, cut to 80 letters', () => {
    assert.equal(cursorAskAboutWords('Yellow sticky note'), 'Your comment is about Yellow sticky note.');
    assert.equal(cursorAskAboutWords('y'.repeat(100)), `Your comment is about ${'y'.repeat(80)}.`);
  });

  it('tells when a chat line names the agent as a word of its own', () => {
    assert.equal(mentionsName('hey @Agent look', 'Agent'), true);
    assert.equal(mentionsName('@agent.', 'Agent'), true);
    assert.equal(mentionsName('@Agent', 'Agent'), true);
    assert.equal(mentionsName('mail@Agent', 'Agent'), false);
    assert.equal(mentionsName('@Agents', 'Agent'), false);
    assert.equal(mentionsName('@Agent\u2019s', 'Agent'), false);
    assert.equal(mentionsName('@Agent.io', 'Agent'), false);
    assert.equal(mentionsName('no mention', 'Agent'), false);
    assert.equal(NOT_SENT_TO_AGENT, 'Not sent to the agent. You can\u2019t ask the agent from here.');
  });

  describe('left alone', () => {
    beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
    afterEach(() => mock.timers.reset());

    /** A line's wait, with what happened to it so far. */
    function line(): { idle: ReturnType<typeof lineIdle>; seen: string[] } {
      const seen: string[] = [];
      return { idle: lineIdle(600, () => seen.push('fade'), () => seen.push('close')), seen };
    }

    it('fades after 5 seconds as a chat line, and closes after the fade', () => {
      const { idle, seen } = line();
      idle.keep(false);
      mock.timers.tick(CHAT_IDLE_MS - 1);
      assert.deepEqual(seen, []);
      mock.timers.tick(1);
      assert.deepEqual(seen, ['fade']);
      mock.timers.tick(600);
      assert.deepEqual(seen, ['fade', 'close']);
    });

    it('waits 20 seconds as a request, and each keep starts the wait again', () => {
      assert.equal(CHAT_IDLE_MS, 5000);
      assert.equal(CHAT_ASK_IDLE_MS, 20_000);
      const { idle, seen } = line();
      idle.keep(true);
      mock.timers.tick(CHAT_ASK_IDLE_MS - 10);
      idle.keep(true);
      mock.timers.tick(CHAT_ASK_IDLE_MS - 10);
      assert.deepEqual(seen, []);
      mock.timers.tick(10 + 600);
      assert.deepEqual(seen, ['fade', 'close']);
    });

    it('stops', () => {
      const { idle, seen } = line();
      idle.keep(false);
      idle.stop();
      mock.timers.tick(CHAT_ASK_IDLE_MS + 600);
      assert.deepEqual(seen, []);
    });
  });
});

describe('a crop ending', () => {
  const natural = { w: 200, h: 100 };
  const box = { x: 0, y: 0, w: 200, h: 100 };

  it('says what it kept', () => {
    assert.equal(cropEndMessage({ box, crop: undefined }, { box, crop: { zoom: 2, x: 0.3, y: 0.5 } }, natural), 'Cropped.');
    assert.equal(cropEndMessage({ box, crop: undefined }, { box: { ...box, w: 150 }, crop: undefined }, natural), 'Cropped.');
    assert.equal(cropEndMessage({ box, crop: { zoom: 2, x: 0.3, y: 0.5 } }, { box, crop: undefined }, natural), 'Crop removed.');
  });

  it('says nothing when it is as it was', () => {
    assert.equal(cropEndMessage({ box, crop: undefined }, { box, crop: undefined }, natural), undefined);
    assert.equal(cropEndMessage({ box, crop: { zoom: 2, x: 0.3, y: 0.5 } }, { box, crop: { zoom: 2, x: 0.3, y: 0.5 } }, natural), undefined);
  });
});

describe('pictures and videos added', () => {
  it('say when an SVG took too long or adding failed', () => {
    assert.equal(mediaRefusalMessage('svg_timeout', false), 'Reading this SVG took too long. Try a PNG or JPEG instead.');
    assert.equal(mediaRefusalMessage('add_failed', false), 'Couldn\u2019t add the image.');
    assert.equal(mediaRefusalMessage('add_failed', true), 'Couldn\u2019t add the video.');
    assert.equal(mediaReplaceRefusalMessage('add_failed', true), 'Couldn\u2019t add the video.');
  });

  it('say what this page is uploading', () => {
    const box = { id: 'u', x: 0, y: 0, w: 10, h: 10 };
    assert.equal(uploadStatusText([]), '');
    assert.equal(uploadStatusText([box]), 'Uploading image');
    assert.equal(uploadStatusText([{ ...box, video: true }, box]), 'Uploading video');
  });
});

describe('hiding a picked layer', () => {
  it('says what went and that the whole is selected again', () => {
    assert.match(layerHiddenEndedMessage('Sun', LAYER_MESSAGES.ended), /Sun.* hidden\. Whole drawing selected$/);
    assert.match(layerHiddenEndedMessage('Logo', SCREEN_LAYER_MESSAGES.ended), /Logo.* hidden\. Whole screen sketch selected$/);
  });
});

describe('comment mode', () => {
  it('ending a moment after a tool was picked in it is said', () => {
    markCommentModeLeaving(1000);
    assert.equal(commentModeLeftOnPurpose(1000 + COMMENT_MODE_TOOL_GRACE_MS - 1), true);
    assert.equal(commentModeLeftOnPurpose(1000 + COMMENT_MODE_TOOL_GRACE_MS), false);
    assert.equal(COMMENT_MODE_TOOL_GRACE_MS, 700);
  });
});

describe('a comment shown from the list', () => {
  it('says the keyboard is on its item, with the zoom when it changed', () => {
    assert.equal(commentItemMessage(false, 1), NOW_ON_COMMENT_ITEM);
    assert.equal(commentItemMessage(true, 1.5), 'Now on the item with this comment. Zoom 150%');
  });
});

describe('agent work hidden', () => {
  it('is said before what is still out of view', () => {
    assert.equal(FOLLOW_AGENT_ANNOUNCEMENTS.outOfView(2, 'e', FOLLOW_AGENT_ANNOUNCEMENTS.hidden), 'Hidden. 2 new items to the right, out of view.');
  });
});
