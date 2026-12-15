/**
 * Import from a link: which pasted or dropped text opens the dialog (a share's link, or a claude.ai artifact's), what
 * each failure says, and the store's run of a copy (it opens the copy, or says first what the copy left out; says why
 * it failed in the dialog or in a notice; and makes one copy at a time).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PageApi } from '../src/api.ts';
import { en, fill, type Key, type Translate } from '../src/i18n.ts';
import { dragOffersLink, droppedLink, importFailure, isEditableTarget, sharedLinkIn } from '../src/import-link.ts';
import { folderList, importedView, RouteError, type ImportedArtifact, type OpenAnswer, type PageArtifact } from '../src/library/index.ts';
import { createPageStore, type PageHost } from '../src/store.ts';

const ID = 'abcdefghij0123456789';
const PAGE = `https://openartifacts.net/a/${ID}`;
const COPY = `${PAGE}/copy`;
const CLAUDE = 'https://claude.ai/artifact/Dzm1D2F2hB1Eg4wwGtfua2';
const CANVAS = `${CLAUDE}#page-dcb81aee8d83`;
const NOTE = 'An upload the canvas names is no longer on claude.ai, so the copy shows it missing: /_blob/gone_1.';

const item = (id: string, over: Partial<PageArtifact> = {}): PageArtifact => ({
  id,
  root: `/work/${id}`,
  type: 'slides',
  typeTitle: 'Slides',
  sessionId: '',
  ownerStatus: null,
  title: id,
  openedAt: '2026-12-01T00:00:00.000Z',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  pinned: false,
  shared: false,
  thumbnail: null,
  openable: true,
  viewUrl: `http://127.0.0.1:1/a/${id}`,
  ...over,
});

const t: Translate = (key, params) => fill(en[key], params);

/** A store over routes whose import answers with `importLink`, and what it showed. */
function setup(importLink?: (link: string) => Promise<ImportedArtifact>, folders?: PageApi['folders']) {
  let listed: PageArtifact[] = [];
  const shown: OpenAnswer[] = [];
  const asked: string[] = [];
  const api = {
    folders,
    list: async () => ({ artifacts: listed, types: [] }),
    open: async (id: string): Promise<OpenAnswer> => ({ url: `http://127.0.0.1:1/a/${id}`, sessionId: '', title: id }),
    events: () => null,
    ...(importLink
      ? {
          importLink: async (link: string) => {
            asked.push(link);
            const made = await importLink(link);
            const { notes: _notes, ...view } = made;
            listed = [...listed, view];
            return made;
          },
        }
      : {}),
  } as unknown as PageApi;
  const host = {
    canCreate: () => false,
    away: () => false,
    pendingWindow: () => null,
    show: async (answer: OpenAnswer) => {
      shown.push(answer);
      return { sessionGone: false };
    },
    visible: () => true,
  } as unknown as PageHost;
  const store = createPageStore({ api, host, t, eventDelayMs: 0 });
  return { store, shown, asked, list: (artifacts: PageArtifact[]) => { listed = artifacts; } };
}

/** A promise and its settle functions. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('a link pasted or dropped on the page', () => {
  it('is a copy link or a share page address, trimmed', () => {
    assert.equal(sharedLinkIn(COPY), COPY);
    assert.equal(sharedLinkIn(`  ${PAGE}/\n`), `${PAGE}/`);
    assert.equal(sharedLinkIn(`${COPY}.json`), `${COPY}.json`);
    assert.equal(sharedLinkIn(`http://127.0.0.1:8787/a/${ID}/copy`), `http://127.0.0.1:8787/a/${ID}/copy`);
  });

  it("is a claude.ai artifact's link: its page, with a fragment or a query, under /code/, or its content origin", () => {
    assert.equal(sharedLinkIn(CANVAS), CANVAS);
    assert.equal(sharedLinkIn(` ${CLAUDE}?from=share `), `${CLAUDE}?from=share`);
    assert.equal(sharedLinkIn('https://claude.ai/code/artifact/693e2d4e-459c-4f63-9946-2860cf8628cb'), 'https://claude.ai/code/artifact/693e2d4e-459c-4f63-9946-2860cf8628cb');
    assert.equal(sharedLinkIn('https://693e2d4e-459c-4f63-9946-2860cf8628cb.frame.claudeusercontent.com/'), 'https://693e2d4e-459c-4f63-9946-2860cf8628cb.frame.claudeusercontent.com/');
    for (const text of [`http://claude.ai/artifact/Dzm1D2F2hB1Eg4wwGtfua2`, 'https://claude.ai/artifact/abc', 'https://claude.ai/new', `see ${CLAUDE}`]) {
      assert.equal(sharedLinkIn(text), null, text);
    }
  });

  it('is not anything else', () => {
    for (const text of [
      '',
      '   ',
      null,
      undefined,
      'hello',
      `http://openartifacts.net/a/${ID}`,
      'https://openartifacts.net/a/short',
      `https://openartifacts.net/b/${ID}`,
      `see ${PAGE}`,
      `${PAGE}\n${PAGE}`,
      `https://user:pass@openartifacts.net/a/${ID}`,
      `${PAGE}?${'x'.repeat(3000)}`,
    ]) {
      assert.equal(sharedLinkIn(text), null, String(text));
    }
  });

  it('is dropped as text: a drag of files is left alone', () => {
    assert.equal(dragOffersLink(['text/uri-list']), true);
    assert.equal(dragOffersLink(['text/plain', 'text/html']), true);
    assert.equal(dragOffersLink(['Files']), false);
    assert.equal(dragOffersLink(['Files', 'text/uri-list']), false);
    assert.equal(dragOffersLink(['text/html']), false);
  });

  it("is a drop's first address, past comments, else its text", () => {
    const data = (values: Record<string, string>) => (type: string) => values[type] ?? '';
    assert.equal(droppedLink(data({ 'text/uri-list': `# a comment\r\n${COPY}\r\nhttps://example.com/` })), COPY);
    assert.equal(droppedLink(data({ 'text/uri-list': 'https://example.com/', 'text/plain': ` ${PAGE} ` })), PAGE);
    assert.equal(droppedLink(data({ 'text/uri-list': `${CANVAS}\r\n` })), CANVAS);
    assert.equal(droppedLink(data({ 'text/plain': ` ${CLAUDE} ` })), CLAUDE);
    assert.equal(droppedLink(data({ 'text/plain': 'https://example.com/' })), null);
    assert.equal(droppedLink(data({})), null);
  });

  it('is not read from a field or an editable element', () => {
    const element = (matches: boolean, editable = false) => ({ isContentEditable: editable, closest: () => (matches ? {} : null) });
    assert.equal(isEditableTarget(element(true)), true);
    assert.equal(isEditableTarget(element(false, true)), true);
    assert.equal(isEditableTarget(element(false)), false);
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget({}), false);
  });
});

describe('what a failed copy says', () => {
  const words: [string, Key][] = [
    ['invalid_argument', 'importLink.invalid'],
    ['not_found', 'importLink.notFound'],
    ['removed', 'importLink.removed'],
    ['copy_not_allowed', 'importLink.notAllowed'],
    ['checksum_mismatch', 'importLink.checksum'],
    ['too_large', 'importLink.tooLarge'],
    ['type_missing', 'importLink.typeMissing'],
  ];

  it("says each code in the page's words, any code read off the error", () => {
    for (const [code, key] of words) assert.equal(importFailure(new RouteError('daemon words', code), t), en[key], code);
    assert.equal(importFailure(Object.assign(new Error('x'), { code: 'removed' }), t), en['importLink.removed']);
  });

  it("says a claude.ai link's not_found and unsupported in words of their own; a share's keep theirs", () => {
    assert.equal(importFailure(new RouteError('Nothing is shared publicly', 'not_found'), t, CANVAS), en['importLink.claudeNotFound']);
    assert.equal(importFailure(new RouteError('a slide deck', 'unsupported'), t, CLAUDE), en['importLink.unsupported']);
    assert.equal(importFailure(new RouteError('gone', 'not_found'), t, COPY), en['importLink.notFound']);
    assert.equal(importFailure(new RouteError('gone', 'not_found'), t), en['importLink.notFound'], 'no link: the share words');
    assert.equal(importFailure(new RouteError('not this', 'unsupported'), t, COPY), 'Could not make the copy: not this');
    // The other codes say the same for either kind of link.
    assert.equal(importFailure(new RouteError('big', 'too_large'), t, CANVAS), en['importLink.tooLarge']);
    assert.equal(importFailure(new RouteError('a browser check', 'download_failed'), t, CANVAS), 'Could not make the copy: a browser check');
  });

  it('says any other failure with its own words', () => {
    assert.equal(importFailure(new RouteError('the download stopped', 'download_failed'), t), 'Could not make the copy: the download stopped');
    assert.equal(importFailure(new Error('offline'), t), 'Could not make the copy: offline');
    assert.equal(importFailure(new RouteError('no code'), t), 'Could not make the copy: no code');
    assert.equal(importFailure(new RouteError('proto', 'toString'), t), 'Could not make the copy: proto');
  });

  it("shows a claude.ai link's own words in the dialog", async () => {
    for (const [code, key] of [
      ['not_found', 'importLink.claudeNotFound'],
      ['unsupported', 'importLink.unsupported'],
    ] as [string, Key][]) {
      const { store } = setup(async () => {
        throw new RouteError('daemon words', code);
      });
      store.getState().openImport(CANVAS);
      await store.getState().importLink();
      assert.deepEqual(store.getState().importDialog, { link: CANVAS, error: en[key] }, code);
    }
  });

  it('shows the code in the dialog when the copy fails', async () => {
    for (const [code, key] of words) {
      const { store } = setup(async () => {
        throw new RouteError('daemon words', code);
      });
      store.getState().openImport(COPY);
      await store.getState().importLink();
      assert.deepEqual(store.getState().importDialog, { link: COPY, error: en[key] }, code);
      assert.equal(store.getState().importing, false);
      assert.equal(store.getState().toast, null);
    }
  });
});

describe('the store makes a copy from a link', () => {
  it('opens the copy as a card opens it, then says it made one', async () => {
    const { store, shown, asked } = setup(async () => item('copy1', { title: 'Q3 deck' }));
    store.getState().openImport(` ${COPY} `);
    await store.getState().importLink();
    assert.deepEqual(asked, [COPY]);
    assert.equal(store.getState().importDialog, null);
    assert.equal(store.getState().importing, false);
    assert.deepEqual(
      store.getState().artifacts.map((a) => a.id),
      ['copy1'],
    );
    assert.deepEqual(shown, [{ url: 'http://127.0.0.1:1/a/copy1', sessionId: '', title: 'copy1' }]);
    assert.equal(store.getState().toast?.kind, 'info');
    assert.equal(store.getState().toast?.message, 'Made a copy of “Q3 deck”.');
  });

  it('says in a notice why it failed once the dialog is closed, the copy going on meanwhile', async () => {
    const answer = deferred<PageArtifact>();
    const { store, shown } = setup(() => answer.promise);
    store.getState().openImport(PAGE);
    const run = store.getState().importLink();
    assert.equal(store.getState().importing, true);
    store.getState().closeImport();
    assert.equal(store.getState().importing, true);
    answer.reject(new RouteError('copies are off', 'copy_not_allowed'));
    await run;
    assert.equal(store.getState().importDialog, null);
    assert.deepEqual(
      { kind: store.getState().toast?.kind, message: store.getState().toast?.message },
      { kind: 'error', message: en['importLink.notAllowed'] },
    );
    assert.deepEqual(shown, []);
  });

  it('offers Open without leaving the page if the dialog was closed', async () => {
    const answer = deferred<PageArtifact>();
    const { store, shown } = setup(() => answer.promise);
    store.getState().openImport(PAGE);
    const run = store.getState().importLink();
    store.getState().closeImport();
    answer.resolve(item('copy2'));
    await run;
    assert.equal(shown.length, 0);
    assert.equal(store.getState().toast?.imported?.id, 'copy2');
    assert.equal(store.getState().toast?.message, 'Made a copy of “copy2”.');
  });

  it('makes one copy at a time, and the dialog opened again shows the link being copied', async () => {
    const answer = deferred<PageArtifact>();
    const { store, asked } = setup(() => answer.promise);
    store.getState().openImport(COPY);
    const first = store.getState().importLink();
    store.getState().closeImport();
    store.getState().openImport();
    assert.deepEqual(store.getState().importDialog, { link: COPY, error: '' });
    await store.getState().importLink();
    store.getState().closeImport();
    // A link pasted meanwhile does not take the place of the one being copied.
    store.getState().openImport(PAGE);
    assert.deepEqual(store.getState().importDialog, { link: COPY, error: '' });
    await store.getState().importLink();
    assert.deepEqual(asked, [COPY]);
    answer.resolve(item('copy3'));
    await first;
    assert.equal(store.getState().importing, false);
  });

  it('asks nothing for a link that is not one, and offers nothing without the route', async () => {
    const { store, asked } = setup(async () => item('never'));
    store.getState().openImport('https://example.com/a/b');
    await store.getState().importLink();
    assert.deepEqual(asked, []);
    store.getState().setImportLink(COPY);
    assert.deepEqual(store.getState().importDialog, { link: COPY, error: '' });

    const without = setup().store;
    without.getState().openImport(COPY);
    assert.equal(without.getState().importDialog, null);
  });

  it('clears the failure once the link changes, and the settings view closes the dialog', async () => {
    const { store } = setup(async () => {
      throw new RouteError('gone', 'not_found');
    });
    store.getState().openImport(COPY);
    await store.getState().importLink();
    assert.equal(store.getState().importDialog?.error, en['importLink.notFound']);
    store.getState().setImportLink(PAGE);
    assert.deepEqual(store.getState().importDialog, { link: PAGE, error: '' });
    store.getState().openSettings();
    assert.equal(store.getState().importDialog, null);
  });
});

describe('a copy that left something out', () => {
  it('stays in the dialog, saying what, and opens only when the person opens it', async () => {
    const { store, shown, asked } = setup(async () => ({ ...item('canvas1', { type: 'design', title: 'Spring Menu Poster' }), notes: [NOTE] }));
    store.getState().openImport(CANVAS);
    await store.getState().importLink();
    assert.deepEqual(asked, [CANVAS]);
    assert.equal(store.getState().importing, false);
    assert.deepEqual(shown, [], 'nothing opens yet');
    const dialog = store.getState().importDialog;
    assert.equal(dialog?.link, CANVAS, 'the link stays');
    assert.equal(dialog?.error, '');
    assert.equal(dialog?.done?.artifact.id, 'canvas1');
    assert.equal(dialog?.done?.artifact.title, 'Spring Menu Poster');
    assert.equal('notes' in (dialog?.done?.artifact ?? {}), false, 'the artifact without its notes');
    assert.deepEqual(dialog?.done?.notes, [NOTE]);
    assert.deepEqual(
      store.getState().artifacts.map((a) => a.id),
      ['canvas1'],
      'the list has the copy',
    );
    assert.equal(store.getState().toast, null);
    // Make a copy again does nothing while the dialog says this one is made.
    await store.getState().importLink();
    assert.deepEqual(asked, [CANVAS]);

    await store.getState().openImported();
    assert.equal(store.getState().importDialog, null, 'the dialog closes');
    assert.deepEqual(shown, [{ url: 'http://127.0.0.1:1/a/canvas1', sessionId: '', title: 'canvas1' }]);
    // Nothing more to open.
    await store.getState().openImported();
    assert.equal(shown.length, 1);
  });

  it('offers Open and says what the copy left out in the notice when the dialog was closed meanwhile', async () => {
    const answer = deferred<ImportedArtifact>();
    const { store, shown } = setup(() => answer.promise);
    store.getState().openImport(CANVAS);
    const run = store.getState().importLink();
    store.getState().closeImport();
    answer.resolve({ ...item('canvas2', { title: 'Poster' }), notes: [NOTE, 'Another thing.'] });
    await run;
    assert.equal(store.getState().importDialog, null);
    assert.equal(shown.length, 0);
    assert.equal(store.getState().toast?.imported?.id, 'canvas2');
    assert.deepEqual(
      { kind: store.getState().toast?.kind, message: store.getState().toast?.message },
      { kind: 'info', message: `Made a copy of “Poster”. Not everything came over: ${NOTE} Another thing.` },
    );
  });

  it('starts a new import with a new link, or when the dialog is opened again', async () => {
    const { store } = setup(async () => ({ ...item('canvas3'), notes: [NOTE] }));
    store.getState().openImport(CANVAS);
    await store.getState().importLink();
    assert.ok(store.getState().importDialog?.done);
    store.getState().setImportLink(COPY);
    assert.deepEqual(store.getState().importDialog, { link: COPY, error: '' });

    store.getState().openImport(CANVAS);
    await store.getState().importLink();
    assert.ok(store.getState().importDialog?.done);
    store.getState().openImport(PAGE);
    assert.deepEqual(store.getState().importDialog, { link: PAGE, error: '' });
  });

  it("reads the daemon's notes off its answer only when they are some sentences", () => {
    const view = { id: 'art_1', title: 'Poster', type: 'design', root: '/x', createdAt: '2026-12-01T00:00:00Z' };
    assert.deepEqual(importedView({ ...view, notes: [NOTE] }, 'dsh').notes, [NOTE]);
    assert.equal('notes' in importedView({ ...view, notes: [] }, 'dsh'), false);
    assert.equal('notes' in importedView(view, 'dsh'), false);
    assert.equal('notes' in importedView({ ...view, notes: 'one' }, 'dsh'), false);
    assert.deepEqual(importedView({ ...view, notes: [NOTE, 7, ''] }, 'dsh').notes, [NOTE]);
    assert.equal(importedView({ ...view, notes: [NOTE] }, 'dsh').id, 'art_1');
  });
});

describe('filing the copy made by a link or a zip', () => {
  const imported = item('new', { title: 'New board', folderId: null });
  const preview = (digest: string) => new RouteError('confirm', digest === 'old' ? 'move_preview_required' : 'move_preview_stale', {
    preview: { gains: { people: 1, link: false }, loses: { people: 0, link: false }, from: null, to: 'Team', digest },
  });

  function library(answers: Array<Error | null>, download: Promise<ImportedArtifact> = Promise.resolve(imported)) {
    const moves: unknown[][] = [];
    const team = { id: 'fld_team', name: 'Team' };
    const other = { id: 'fld_other', name: 'Other' };
    const all = folderList({ folders: [team, other] });
    const folders = {
      list: async () => all,
      move: async (...args: Parameters<NonNullable<PageApi['folders']>['move']>) => {
        moves.push(args);
        const failure = answers.shift();
        if (failure) throw failure;
        test.list([{ ...imported, folderId: args[1] }]);
      },
    } as NonNullable<PageApi['folders']>;
    const test = setup(() => download, folders);
    test.store.setState({ ...all, foldersRead: true, folder: team.id });
    return {
      ...test, moves, state: test.store.getState, team: all.folders[0]!, other, all,
      start: () => {
        test.store.getState().openImport(COPY);
        return test.store.getState().importLink();
      },
    };
  }

  it('waits for each preview, keeps notes and never posts the link twice', async () => {
    const { state, moves, shown, start, asked } = library([preview('old'), preview('new'), null], Promise.resolve({ ...imported, notes: ['Missing photo'] }));
    await start();
    assert.equal(state().moveConfirm?.preview.digest, 'old');
    assert.equal(shown.length, 0);
    await state().confirmMove(true);
    assert.equal(state().moveConfirm?.stale, true);
    assert.equal(shown.length, 0);
    await state().confirmMove(false);
    assert.equal(state().moveConfirm, null);
    assert.equal(state().importing, false);
    assert.deepEqual(state().importDialog?.done?.notes, ['Missing photo']);
    assert.equal(shown.length, 0);
    await state().openImported();
    assert.equal(shown.length, 1);
    assert.deepEqual(asked, [COPY]);
    assert.deepEqual(moves.map((args) => args[3]), [undefined, { confirm: 'old', publish: true }, { confirm: 'new', publish: false }]);
  });

  it('uses the original folder even when the person closes the dialog and visits another folder', async () => {
    const download = deferred<PageArtifact>();
    const { start, state, moves, shown, team, other } = library([null], download.promise);
    const run = start();
    state().closeImport();
    state().openFolder(other.id);
    download.resolve(imported);
    await run;
    assert.equal(moves[0]?.[1], team.id);
    assert.equal(state().folder, other.id);
    assert.equal(shown.length, 0);
    assert.equal(state().toast?.imported?.folderId, team.id);
  });

  it('keeps a copy at the top level on Cancel and offers a retry of the move only', async () => {
    const { start, state, moves, shown, asked } = library([preview('old'), preview('new'), null]);
    await start();
    await state().cancelMove();
    assert.equal(state().moveConfirm, null);
    assert.equal(state().importing, false);
    assert.equal(shown.length, 0);
    assert.match(state().toast?.message ?? '', /top level/);
    await state().toast?.retryMove?.();
    assert.equal(state().moveConfirm?.preview.digest, 'new');
    await state().confirmMove(false);
    assert.deepEqual(asked, [COPY]);
    assert.equal(moves.length, 3);
    assert.equal(moves[1]?.[3], undefined, 'never retries a sharing decision');
    assert.equal(state().toast?.imported?.id, imported.id);
  });

  it('asks for a sharing decision from the notice when the import dialog has already closed', async () => {
    const download = deferred<PageArtifact>();
    const { start, state, moves, shown, asked } = library([preview('old'), preview('new')], download.promise);
    const run = start();
    state().closeImport();
    download.resolve(imported);
    await run;
    assert.equal(state().moveConfirm, null);
    assert.equal(state().importing, false);
    assert.equal(shown.length, 0);
    assert.match(state().toast?.message ?? '', /Confirm before/);
    await state().toast?.retryMove?.();
    assert.equal(state().moveConfirm?.preview.digest, 'new');
    await state().cancelMove();
    assert.equal(moves.length, 2);
    assert.deepEqual(asked, [COPY]);
    assert.equal(state().toast?.imported?.id, imported.id);
  });

  it('reports the actual location of an item moved elsewhere and never moves it out on retry', async () => {
    const { state, shown, list, team, other } = library([new RouteError('other', 'moved_elsewhere')]);
    list([{ ...imported, folderId: other.id }]);
    await state().finishUpload(imported, team);
    assert.equal(state().toast?.imported?.folderId, other.id);
    assert.match(state().toast?.message ?? '', /Other/);
    assert.equal(state().toast?.retryMove, undefined);
    assert.equal(shown.length, 0);
  });

  it('does not move a zip into a read-only folder, or silently switch destinations when a folder disappears', async () => {
    const { state, moves, list, team, all } = library([new RouteError('gone', 'not_found')]);
    list([imported]);
    await state().finishUpload(imported, { ...team, can: [] });
    assert.equal(moves.length, 0);
    assert.equal(state().toast?.imported?.id, imported.id);
    all.folders = [];
    await state().finishUpload(imported, team);
    assert.equal(moves.length, 1);
    assert.equal(state().toast?.imported?.id, imported.id);
    assert.equal(state().toast?.retryMove, undefined);
    assert.match(state().toast?.message ?? '', /top level/);
  });

  it('rechecks the position and offers Open when a move fails after confirmation', async () => {
    const { state, shown, list, team } = library([preview('old'), new RouteError('offline')]);
    list([imported]);
    await state().finishUpload(imported, team);
    assert.equal(state().moveConfirm?.preview.digest, 'old');
    await state().confirmMove();
    assert.equal(state().moveConfirm, null);
    assert.equal(shown.length, 0);
    assert.equal(state().toast?.imported?.id, imported.id);
    assert.match(state().toast?.message ?? '', /top level/);
    assert.match(state().toast?.message ?? '', /offline/);
  });
});
