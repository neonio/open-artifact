import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SCREEN_SKETCH_LIMITS,
  findScreenPart,
  hideScreenPart,
  listedScreenParts,
  moveScreenPart,
  screenPartEdit,
  screenPartHolder,
  screenPartPlace,
  screenParts,
  screenPartsAt,
  setScreenInlineStyle,
  arrowGeometry,
  indexElementsById,
  layoutBoxResolver,
  normalizeElement,
  parseBoardContent,
  screenPartNamed,
  type ArrowElement,
  type BoardElement,
  type ScreenPart,
} from '../src/index.ts';

const PLANS =
  '<main title="Plans" class="p-6"><h2>Choose a plan</h2><nav><a aria-current="page">Monthly</a><a>Yearly</a></nav>' +
  '<div class="flex gap-4"><div class="border p-4 rounded"><h3>Free</h3><p>For trying it out.</p><button>Start</button></div>' +
  '<div class="border p-4 rounded bg-yellow-100" style="color:red;"><h3>Pro</h3><p>Everything.</p><button class="bg-blue-500">Upgrade</button></div></div>' +
  '<img alt="Team photo"></main>';
const WIDTH = 520;

function part(first: string, tag?: string): ScreenPart {
  const screen = screenParts(PLANS, WIDTH)!;
  const found = screen.every.find((item) => item.first === first && (tag === undefined || item.tag === tag));
  assert.ok(found, `no part ${first}`);
  return found;
}

describe('screen sketch parts', () => {
  it('lists the top parts, each knowing what it is in', () => {
    const screen = screenParts(PLANS, WIDTH)!;
    assert.deepEqual(
      screen.parts.map((item) => `${item.tag}:${item.first}`),
      ['h2:Choose a plan', 'nav:Monthly', 'div:Free', 'div:Pro', 'img:'],
    );
    const pro = part('Pro', 'div');
    const upgrade = part('Upgrade');
    assert.equal(screenPartHolder(screen, upgrade), pro);
    assert.equal(screenPartHolder(screen, pro), undefined);
    assert.equal(listedScreenParts(screen).length, screen.every.length);
    assert.ok(screen.room[2] > screen.room[0] && screen.room[3] > screen.room[1]);
  });

  it('goes into the one part that holds all the rest', () => {
    const screen = screenParts('<main><div class="border p-4"><h2>Inbox</h2><button>Compose</button></div></main>', 400)!;
    assert.deepEqual(
      screen.parts.map((item) => item.first),
      ['Inbox', 'Compose'],
    );
  });

  it('finds the smallest part under a point', () => {
    const screen = screenParts(PLANS, WIDTH)!;
    const upgrade = part('Upgrade');
    const [x, y] = [(upgrade.box[0] + upgrade.box[2]) / 2, (upgrade.box[1] + upgrade.box[3]) / 2];
    assert.equal(screenPartsAt(screen.every, x, y, 0)[0]?.first, 'Upgrade');
    assert.equal(screenPartsAt(screen.parts, x, y, 0)[0]?.first, 'Pro');
  });

  it('moves a part by writing a rounded translate, and back to nothing', () => {
    const pro = part('Pro', 'div');
    const moved = moveScreenPart(PLANS, WIDTH, pro, [5.4, 2.6]);
    assert.equal(typeof moved, 'string');
    assert.match(moved, /style="color:red;translate:5px 3px"/);
    const after = findScreenPart(screenParts(moved, WIDTH)!.every, pro)!;
    assert.deepEqual(after.moved, [5, 3]);
    assert.equal(after.key, pro.key);
    assert.equal(moveScreenPart(moved, WIDTH, pro, [-5, -3]), PLANS);
  });

  it('keeps a moved part inside the screen', () => {
    const screen = screenParts(PLANS, WIDTH)!;
    const pro = part('Pro', 'div');
    const moved = moveScreenPart(PLANS, WIDTH, pro, [5000, 0]) as string;
    const after = findScreenPart(screenParts(moved, WIDTH)!.every, pro)!;
    assert.ok(after.box[2] <= screen.room[2] + 0.5, `right edge ${String(after.box[2])}`);
    assert.equal(after.moved[1], 0);
  });

  it('hides and shows a part with visibility, adding a style when it had none', () => {
    const image = part('', 'img');
    const hidden = hideScreenPart(PLANS, WIDTH, image, true) as string;
    assert.ok(hidden.includes('<img style="visibility:hidden" alt="Team photo">'));
    assert.equal(findScreenPart(screenParts(hidden, WIDTH)!.every, image)?.hidden, true);
    assert.equal(hideScreenPart(hidden, WIDTH, image, false), PLANS);
  });

  it('says a part that is gone is gone', () => {
    assert.equal(moveScreenPart(PLANS, WIDTH, { n: 3, key: 'nothing like it' }, [1, 0]), 'gone');
  });

  it('refuses a style it cannot write and markup that grows past the limit', () => {
    assert.equal(setScreenInlineStyle('<div style class="p-4">', 0, 'translate', '1px 0px'), undefined);
    assert.equal(setScreenInlineStyle(`<div style=a:"b';>`, 0, 'visibility', 'hidden'), undefined);
    assert.equal(setScreenInlineStyle(`<div style='a:"b"'>`, 0, 'translate', '1px 0px'), `<div style='a:"b";translate:1px 0px'>`);
    const full = PLANS.replace('Everything.', `Everything.${' '.repeat(SCREEN_SKETCH_LIMITS.chars - PLANS.length - 5)}`);
    assert.equal(moveScreenPart(full, WIDTH, part('Pro', 'div'), [3, 0]), 'long');
  });

  it('undoes a move by its start tag, keeping words the agent changed meanwhile', () => {
    const pro = part('Pro', 'div');
    const edit = screenPartEdit(pro, (markup, width) => moveScreenPart(markup, width, pro, [10, 0]));
    const moved = edit.apply(PLANS, WIDTH) as string;
    const rewritten = moved.replace('Everything.', 'All of it.');
    const undone = edit.revert(rewritten, WIDTH) as string;
    assert.ok(undone.includes('All of it.'));
    assert.ok(!undone.includes('translate'));
    // A part without a move or hide is named by its words too: once they changed, redo finds nothing.
    assert.equal(edit.apply(undone, WIDTH), 'gone');
    const again = screenPartEdit(pro, (markup, width) => moveScreenPart(markup, width, pro, [10, 0]));
    const twice = again.apply(PLANS, WIDTH) as string;
    assert.equal(again.revert(twice, WIDTH), PLANS);
    assert.equal(again.apply(PLANS, WIDTH), twice);
  });

  it('tells the agent where a part is in its HTML', () => {
    const screen = screenParts('<main><button>Save</button><button>Save</button><img></main>', 400)!;
    const [first, second, image] = screen.every;
    assert.deepEqual(screenPartPlace(screen.every, second!), { n: 2, id: '2 of 2 in its HTML: button “Save”' });
    assert.deepEqual(screenPartPlace(screen.every, first!), { n: 1, id: '1 of 2 in its HTML: button “Save”' });
    assert.deepEqual(screenPartPlace(screen.every, image!), { n: 1, id: 'in its HTML: img' });
  });
});

describe('arrows to a part of a screen sketch', () => {
  const sketch = (id: string, x: number, markup = PLANS) => normalizeElement({ type: 'image', id, x, y: 0, w: WIDTH, by: 'agent', sketch: markup });
  const note = (id: string, x: number, y: number): BoardElement => ({ type: 'note', id, x, y, w: 100, h: 100, color: 'yellow', text: id }) as BoardElement;

  it('finds a part by its words, its place in the markup or its tag', () => {
    const screen = screenParts(PLANS, WIDTH)!;
    assert.equal(screenPartNamed(screen, 'Upgrade')?.tag, 'button');
    assert.equal(screenPartNamed(screen, 'pro')?.first, 'Pro');
    assert.equal(screenPartNamed(screen, 'Everything')?.tag, 'p');
    assert.equal(screenPartNamed(screen, 'img')?.tag, 'img');
    assert.equal(screenPartNamed(screen, 'h3 2')?.first, 'Pro');
    assert.equal(screenPartNamed(screen, 'in its HTML: button “Start”')?.text, 'Start');
    assert.equal(screenPartNamed(screen, 'nothing like it'), undefined);
  });

  it('skips a hidden part', () => {
    const image = screenParts(PLANS, WIDTH)!.every.find((part) => part.tag === 'img')!;
    const hidden = hideScreenPart(PLANS, WIDTH, image, true) as string;
    assert.equal(screenPartNamed(screenParts(hidden, WIDTH)!, 'img'), undefined);
  });

  it('keeps a part name as a side only where the end is a screen sketch', () => {
    const arrow = normalizeElement({ type: 'arrow', id: 'a1', from: 'n1', to: 's1', fromSide: 'Upgrade', toSide: 'Upgrade' });
    assert.equal(arrow?.type === 'arrow' ? arrow.toSide : undefined, 'Upgrade');
    const board = parseBoardContent({ elements: [sketch('s1', 400), { type: 'note', id: 'n1', x: 0, y: 0, w: 100, h: 100, color: 'yellow', text: '' }, arrow] });
    const parsed = board.elements.find((element) => element.id === 'a1');
    assert.equal(parsed?.type === 'arrow' ? parsed.toSide : undefined, 'Upgrade');
    assert.equal(parsed?.type === 'arrow' ? parsed.fromSide : 'kept', undefined);
  });

  it('ends at the part, entering from the side that faces the other end', () => {
    const upgrade = screenPartNamed(screenParts(PLANS, WIDTH)!, 'Upgrade')!;
    const [left, top, right, bottom] = upgrade.box;
    const board = indexElementsById([sketch('s1', 0)!, note('n1', 700, (top + bottom) / 2 - 50)]);
    const toPart = arrowGeometry({ from: 'n1', to: 's1', toSide: 'Upgrade' }, board, layoutBoxResolver())!;
    const whole = arrowGeometry({ from: 'n1', to: 's1', toSide: 'right' }, board, layoutBoxResolver())!;
    assert.ok(Math.abs(toPart.x2 - right - (whole.x2 - WIDTH)) < 0.01, `stops as short of the part as of a whole screen: ${String(toPart.x2)} vs ${String(right)}`);
    assert.ok(toPart.y2 > top && toPart.y2 < bottom, `level with it: ${String(toPart.y2)} in ${String(top)}..${String(bottom)}`);
    assert.ok(left < right);
  });

  it('stops at the edge of the screen when other parts lie between, coming the way that crosses fewest', () => {
    const board = indexElementsById([sketch('s1', 400)!, note('n1', 0, 300)]);
    const toPart = arrowGeometry({ from: 'n1', to: 's1', toSide: 'Upgrade' }, board, layoutBoxResolver())!;
    const screen = board.get('s1')!;
    const bottom = screen.type === 'image' ? screen.y + screen.h : Number.NaN;
    assert.ok(toPart.y2 > bottom && toPart.y2 < bottom + 10, `enters from below, where only the picture is in the way, and stops at the edge: ${String(toPart.y2)}`);
  });

  it('routes a stored arrow to a part the same as its draft', () => {
    const arrow = normalizeElement({ type: 'arrow', id: 'a1', from: 'n1', to: 's1', toSide: 'Start' })!;
    const board = indexElementsById([sketch('s1', 400)!, note('n1', 0, 0), arrow]);
    const layoutBox = layoutBoxResolver();
    const stored = arrowGeometry(arrow as ArrowElement, board, layoutBox);
    const draft = arrowGeometry({ id: 'a1', from: 'n1', to: 's1', toSide: 'Start' }, board, layoutBox);
    assert.ok(stored !== undefined);
    assert.deepEqual([stored.x2, stored.y2], [draft?.x2, draft?.y2]);
  });
});
