import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FIELD_NOTICE_MS, announceFromField, noticeFromField, prepareFieldAnnounce, repeatGate, showFieldNoticesWith, type FieldAnnounceTarget } from '../src/field-announce.ts';

/** A span of the tiny DOM below. */
interface FakeSpan {
  attrs: Record<string, string>;
  textContent: string | null;
  setAttribute(name: string, value: string): void;
  remove(): void;
}

/** A host that keeps what is appended to it. */
const host = () => ({ children: [] as FakeSpan[], appendChild(node: FakeSpan) { this.children.push(node); } });

/** A field in `dialog` (or straight in the body), in a document whose language is `lang`. */
function fakeField(dialog: ReturnType<typeof host> | null, body = host(), lang = 'en') {
  const field: FieldAnnounceTarget<FakeSpan> = {
    ownerDocument: {
      createElement: () => {
        const span: FakeSpan = { attrs: {}, textContent: '', setAttribute: (name, value) => { span.attrs[name] = value; }, remove() {} };
        return span;
      },
      body,
      documentElement: { lang },
    },
    closest: () => dialog,
  };
  return { field, body };
}

describe('a number field saying what it did', () => {
  it('speaks into one quiet region in the page body, made when a field takes the focus', () => {
    const { field, body } = fakeField(null);
    prepareFieldAnnounce(field);
    assert.equal(body.children.length, 1);
    const region = body.children[0]!;
    assert.equal(region.attrs['aria-live'], 'polite');
    assert.equal(region.attrs['aria-atomic'], 'true');
    assert.equal(region.attrs.lang, 'en');
    announceFromField(field, 'Changed to 1. Rows can’t go lower.');
    assert.equal(region.textContent, 'Changed to 1. Rows can’t go lower.');
    const other = fakeField(null, body).field;
    announceFromField(other, 'Minus sign ignored. Rows doesn’t take negative numbers.');
    assert.equal(body.children.length, 1, 'fields in one host share its region');
  });

  it('speaks inside the dialog it is in, since a modal dialog hides the page', () => {
    const dialog = host();
    const { field, body } = fakeField(dialog);
    announceFromField(field, 'Changed to 99. Columns can’t go higher.');
    assert.equal(body.children.length, 0);
    assert.equal(dialog.children[0]!.textContent, 'Changed to 99. Columns can’t go higher.');
  });

  it('says the same message again, and nothing for an empty one', () => {
    const { field, body } = fakeField(null);
    announceFromField(field, 'Changed to 0. Blur can’t go lower.');
    const region = body.children[0]!;
    announceFromField(field, 'Changed to 0. Blur can’t go lower.');
    assert.equal(region.textContent, 'Changed to 0. Blur can’t go lower. ');
    announceFromField(field, 'Changed to 0. Blur can’t go lower.');
    assert.equal(region.textContent, 'Changed to 0. Blur can’t go lower.');
    announceFromField(field, '');
    assert.equal(region.textContent, 'Changed to 0. Blur can’t go lower.');
  });
});

describe('a number field telling what it did, with nothing else to take it', () => {
  it('lets the same message through once in its window, and others meanwhile', () => {
    const gate = repeatGate(6000);
    assert.equal(gate('Changed to 32.', 0), true);
    assert.equal(gate('Changed to 32.', 5999), false);
    assert.equal(gate('Changed to 0.', 100), true);
    assert.equal(gate('Changed to 32.', 6000), true);
  });

  it('shows it in a toast for six seconds where the page shows toasts, not twice in that time', () => {
    const shown: string[] = [];
    const stop = showFieldNoticesWith((message) => {
      shown.push(message);
      return true;
    });
    try {
      const { field, body } = fakeField(null);
      noticeFromField(field, 'Changed to 32. Size can\u2019t go higher.', 1000);
      noticeFromField(field, 'Changed to 32. Size can\u2019t go higher.', 1000 + FIELD_NOTICE_MS - 1);
      noticeFromField(field, 'Changed to 1. Size can\u2019t go lower.', 2000);
      noticeFromField(field, 'Changed to 32. Size can\u2019t go higher.', 1000 + FIELD_NOTICE_MS);
      assert.deepEqual(shown, ['Changed to 32. Size can\u2019t go higher.', 'Changed to 1. Size can\u2019t go lower.', 'Changed to 32. Size can\u2019t go higher.']);
      assert.equal(body.children.length, 0, 'the toast is what screen readers hear');
    } finally {
      stop();
    }
  });

  it('also says it from the field when the toast cannot reach screen readers', () => {
    const stop = showFieldNoticesWith(() => false);
    try {
      const dialog = host();
      const { field } = fakeField(dialog);
      noticeFromField(field, 'Nothing changed. Size takes a number in px.', 0);
      assert.equal(dialog.children[0]!.textContent, 'Nothing changed. Size takes a number in px.');
    } finally {
      stop();
    }
  });

  it('only says it from the field on a page without toasts', () => {
    const { field, body } = fakeField(null);
    noticeFromField(field, 'Minus sign ignored. Size doesn\u2019t take negative numbers.', 0);
    noticeFromField(field, 'Minus sign ignored. Size doesn\u2019t take negative numbers.', 1);
    assert.equal(body.children[0]!.textContent, 'Minus sign ignored. Size doesn\u2019t take negative numbers.\u00a0', 'said again: no toasts, no gate');
  });
});
