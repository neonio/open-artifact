import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AgentError,
  applyEdits,
  cellsChangedFromDefaults,
  cellsOrLinesOf,
  cellsOrLinesText,
  deleteNamedRangeEdit,
  type EditContext,
  type EngineMessage,
  type KeptEditContext,
  limitText,
  namedRangeIdOf,
  namedRangesListing,
  namesAndProtectionsEdit,
  protectionListing,
  readWorkbook,
  setNamedRangeEdit,
  setProtectionEdit,
  SheetView,
  sheetSettingsEdit,
  type WorkbookContents,
} from '../src/index.ts';

const ME = 'u_0000000000000000000001';

/** Sheet1: ten rows r.0…r.9, five columns c.0…c.4; one protection and one named range. */
function workbook(): WorkbookContents {
  return {
    revision: 3,
    locale: 'en-US',
    sheets: [
      {
        sheetId: 's1',
        name: 'Sheet1',
        rows: [{ base: 'r', first: 0, count: 10 }],
        columns: [{ base: 'c', first: 0, count: 5 }],
        protections: [
          { protectionId: 'p1', protection: { protects: { kind: 'range', range: { kind: 'wholeColumns', first: 'c.0', last: 'c.1' } }, editors: [ME] } },
          {
            protectionId: 'p2',
            protection: {
              protects: { kind: 'sheet', openRanges: [{ kind: 'cells', topLeft: { r: 'r.1', c: 'c.1' }, bottomRight: { r: 'r.8', c: 'c.2' } }, { kind: 'wholeRows', first: 'gone', last: 'r.3' }] },
              editors: [],
            },
          },
        ],
      },
      { sheetId: 's2', name: 'Hidden', rows: [{ base: 'h', first: 0, count: 2 }], columns: [{ base: 'k', first: 0, count: 2 }], isHidden: true },
    ],
    namedRanges: [{ namedRangeId: 'n1', namedRange: { name: 'Prices' }, address: 'Sheet1!B2:B9' }],
  };
}

const sheet1 = (): SheetView => new SheetView(workbook().sheets[0]!);

function refusal(make: () => unknown): string {
  try {
    make();
  } catch (error) {
    if (error instanceof AgentError) return error.code;
    throw error;
  }
  return 'made';
}

test('ranges of cells, rows and columns, there and back', () => {
  const view = sheet1();
  assert.deepEqual(cellsOrLinesOf(view, 'B2:C9', 'range'), { kind: 'cells', topLeft: { r: 'r.1', c: 'c.1' }, bottomRight: { r: 'r.8', c: 'c.2' } });
  assert.deepEqual(cellsOrLinesOf(view, '5:3', 'range'), { kind: 'wholeRows', first: 'r.2', last: 'r.4' });
  assert.deepEqual(cellsOrLinesOf(view, 'D', 'range'), { kind: 'wholeColumns', first: 'c.3', last: 'c.3' });
  assert.equal(refusal(() => cellsOrLinesOf(view, '11:12', 'range')), 'outsideTheSheet');
  assert.equal(refusal(() => cellsOrLinesOf(view, 'Sheet1!A1', 'range')), 'rangeNotReadable');
  for (const text of ['B2:C9', '3:5', 'D:D', 'A1']) assert.equal(cellsOrLinesText(view, cellsOrLinesOf(view, text, 'range')), text);
  assert.equal(cellsOrLinesText(view, { kind: 'wholeColumns', first: 'c.9', last: 'c.1' }), null);
});

test('protections as readSheets lists them', () => {
  const view = sheet1();
  const [one, two] = view.contents.protections!;
  assert.deepEqual(protectionListing(view, one!.protectionId, one!.protection), { protectionId: 'p1', range: 'A:B', editors: [ME] });
  // An open range whose rows are gone is left out of the list.
  assert.deepEqual(protectionListing(view, two!.protectionId, two!.protection), { protectionId: 'p2', range: null, openRanges: ['B2:C9'], editors: [] });
});

test('readSheets tells of hidden sheets, protections, named ranges and cells changed from their defaults', () => {
  const asked: EngineMessage[] = [];
  const answer = (request: EngineMessage): EngineMessage => {
    asked.push(request);
    if (request.kind === 'readNamedRanges') return { kind: 'namedRanges', namedRanges: [{ namedRange: { name: 'Prices' }, address: 'Sheet1!B2:B9', liveCells: {} }, { namedRange: { name: 'Old' } }, { namedRange: { name: 'Gone' }, address: '#REF!', liveCells: null }, 'junk'] };
    if (request.kind === 'readCellsChangedFromTheirDefaults') return { kind: 'cellsChanged', cells: [{ cell: { r: 'r.1', c: 'c.1' } }] };
    return { kind: 'refused' };
  };
  const book = workbook();
  book.sheets[0]!.cellFormats = [{ rows: [{ base: 'r', first: 1, count: 2 }], columns: [{ base: 'c', first: 1, count: 1 }], format: { defaultValue: { kind: 'number', value: 0 } } }];
  const context = { workbook: book, answer, utility: answer, timeZone: null };
  const read = readWorkbook({ kind: 'readSheets' }, context);
  const sheets = read.sheets as EngineMessage[];
  assert.equal(sheets[0]!.isHidden, undefined);
  assert.equal(sheets[1]!.isHidden, true);
  assert.equal((sheets[0]!.protections as unknown[]).length, 2);
  assert.equal(sheets[1]!.protections, undefined);
  assert.equal(sheets[0]!.cellsChangedFromDefaults, 1);
  assert.equal(sheets[1]!.cellsChangedFromDefaults, undefined);
  assert.match(String(sheets[0]!.linkFragment), /^#sheet-s1$/);
  assert.deepEqual(read.namedRanges, [
    { name: 'Prices', range: 'Sheet1!B2:B9' },
    { name: 'Old', range: null },
    { name: 'Gone', range: null },
  ]);
  assert.deepEqual(Object.keys(read).slice(0, 4), ['revision', 'sheets', 'namedRanges', 'locale']);
  // The reads these took the place of are gone.
  assert.equal(refusal(() => readWorkbook({ kind: 'readNamedRanges' }, context)), 'unknownReadKind');
  assert.equal(refusal(() => readWorkbook({ kind: 'readCellsChangedFromTheirDefaults', sheet: 'Sheet1' }, context)), 'unknownReadKind');

  // A workbook with no named ranges is not asked for them, and lists none.
  const bare = { ...workbook(), namedRanges: [] };
  assert.deepEqual(namedRangesListing(bare, () => assert.fail('asked')), []);
  assert.equal('namedRanges' in readWorkbook({ kind: 'readSheets' }, { ...context, workbook: bare }), false);
  assert.equal(cellsChangedFromDefaults(sheet1(), () => ({ kind: 'refused' })), 0);
});

test('setting and deleting named ranges', () => {
  const book = workbook();
  const views = book.sheets.map((s) => new SheetView(s));
  const set = (edit: EngineMessage) => setNamedRangeEdit({ kind: 'setNamedRange', ...edit }, views, book);
  assert.deepEqual(set({ name: 'Tax', range: 'Sheet1!A:B' }), { kind: 'saveNamedRange', namedRangeId: null, name: 'Tax', sheetId: 's1', address: 'Sheet1!A:B' });
  // A name already there names other cells; inPlaceOf renames one.
  assert.equal(set({ name: 'prices', range: 'Sheet1!C2:C9' }).namedRangeId, 'n1');
  assert.equal(set({ name: 'Costs', range: 'Sheet1!C2:C9', inPlaceOf: ' prices ' }).namedRangeId, 'n1');
  assert.equal(set({ name: 'Q', range: "'Hidden'!$A$1:$B$2" }).sheetId, 's2');
  assert.equal(refusal(() => set({ name: ' ', range: 'Sheet1!A1' })), 'nameOfNamedRangeNotAllowed');
  assert.equal(refusal(() => set({ name: 'X', range: 'A1' })), 'rangeNotReadable');
  assert.equal(refusal(() => set({ name: 'X', range: 3 })), 'rangeNotReadable');
  assert.equal(refusal(() => set({ name: 'X', range: 'Nope!A1' })), 'unknownSheetName');
  assert.equal(refusal(() => set({ name: 'X', range: 'Sheet1!A99' })), 'outsideTheSheet');
  assert.equal(refusal(() => set({ name: 'X', range: 'Sheet1!A1', inPlaceOf: 'Nope' })), 'namedRangeIsGone');
  assert.equal(refusal(() => set({ name: 'X', range: 'Sheet1!A1', sheet: 'Sheet1' })), 'unreadableEdit');
  assert.deepEqual(deleteNamedRangeEdit({ kind: 'deleteNamedRange', name: 'PRICES' }, book), { kind: 'removeNamedRange', namedRangeId: 'n1' });
  assert.throws(() => namedRangeIdOf(book, 'Tax'), /the workbook names Prices/);
});

test('defaults and limits, range by range', () => {
  const book = workbook();
  const view = new SheetView(book.sheets[0]!);
  const context: KeptEditContext = {
    sheet: () => view,
    sheets: () => [view],
    workbook: () => book,
    person: ME,
    ranges: (on, given) => (given as string[]).map((text) => on.range(text)),
    kindAt: (_on, row) => (row === 4 ? 'percent' : null),
  };
  const edits = (edit: EngineMessage) => namesAndProtectionsEdit(edit, context);
  const b2b4 = { sheetId: 's1', rows: [{ base: 'r', first: 1, count: 3 }], oneColumn: 'c.1', otherColumn: 'c.1' };
  assert.deepEqual(edits({ kind: 'saveAsDefaults', sheet: 'Sheet1', ranges: ['B2:B4'] }), [{ kind: 'setDefaultValuesAndLimits', cells: b2b4, defaultValue: { kind: 'whatEachCellHolds' } }]);
  assert.deepEqual(edits({ kind: 'removeDefaults', sheet: 'Sheet1', ranges: ['B2:B4'] }), [{ kind: 'setDefaultValuesAndLimits', cells: b2b4, defaultValue: { kind: 'none' } }]);
  assert.deepEqual(edits({ kind: 'resetToDefaults', sheet: 'Sheet1', ranges: ['B2:B4', 'D1'] })!.map((e) => e.kind), ['resetCellsToDefaultValues', 'resetCellsToDefaultValues']);
  assert.deepEqual(edits({ kind: 'setLimits', sheet: 'Sheet1', ranges: ['B2:B4'], minimum: 1, maximum: null }), [
    { kind: 'setDefaultValuesAndLimits', cells: b2b4, limits: { typedIn: { r: 'r.1', c: 'c.1' }, minimum: '1', maximum: '' } },
  ]);
  // A percent cell types 0.08 as 8%.
  assert.equal((edits({ kind: 'setLimits', sheet: 'Sheet1', ranges: ['B5'], minimum: 0.08, maximum: 1 })![0]!.limits as EngineMessage).minimum, '8%');
  assert.equal(refusal(() => edits({ kind: 'setLimits', sheet: 'Sheet1', ranges: ['B2'], minimum: 1 })), 'unreadableEdit');
  assert.equal(refusal(() => edits({ kind: 'saveAsDefaults', sheet: 'Sheet1', range: 'B2' })), 'unreadableEdit');
  assert.equal(limitText({ date: '2026-03-15' }, 'minimum', 'date'), '2026-03-15');
  assert.equal(limitText({ dateTime: '2026-03-15T09:30' }, 'minimum', null), '2026-03-15 09:30');
  assert.equal(limitText(null, 'maximum', null), '');
  assert.equal(refusal(() => limitText(Number.POSITIVE_INFINITY, 'maximum', null)), 'unreadableEdit');
  assert.equal(refusal(() => limitText({ day: 3 }, 'maximum', null)), 'unreadableEdit');
  assert.equal(edits({ kind: 'setCells', sheet: 'Sheet1' }), null);
});

test('setting and taking away protections', () => {
  const view = sheet1();
  const set = (edit: EngineMessage) => setProtectionEdit({ kind: 'setProtection', sheet: 'Sheet1', ...edit }, view, ME);
  // No editors named: whoever makes the edits.
  assert.deepEqual(set({ protection: { range: '1:1' } }), {
    kind: 'saveProtection',
    sheetId: 's1',
    protectionId: null,
    protection: { protects: { kind: 'range', range: { kind: 'wholeRows', first: 'r.0', last: 'r.0' } }, editors: [ME] },
  });
  assert.deepEqual(set({ protectionId: 'p2', protection: { range: null, openRanges: ['B2'], editors: [] } }), {
    kind: 'saveProtection',
    sheetId: 's1',
    protectionId: 'p2',
    protection: { protects: { kind: 'sheet', openRanges: [{ kind: 'cells', topLeft: { r: 'r.1', c: 'c.1' }, bottomRight: { r: 'r.1', c: 'c.1' } }] }, editors: [] },
  });
  // Nobody to name: no editors.
  assert.deepEqual((setProtectionEdit({ kind: 'setProtection', sheet: 'Sheet1', protection: { range: null } }, view, undefined).protection as EngineMessage).editors, []);
  assert.deepEqual(set({ protectionId: 'p1', protection: null }), { kind: 'removeProtection', sheetId: 's1', protectionId: 'p1' });
  assert.equal(refusal(() => set({ protection: null })), 'unreadableEdit');
  assert.equal(refusal(() => set({ protection: { range: 'A1', openRanges: [] } })), 'unreadableEdit');
  assert.equal(refusal(() => set({ protection: { range: null, openRanges: 'A1' } })), 'unreadableEdit');
  assert.equal(refusal(() => set({ protection: { range: null, editors: [7] } })), 'unreadableEdit');
  assert.equal(refusal(() => set({ protection: { open: ['A1'] } })), 'unreadableEdit');
  assert.equal(refusal(() => set({ protectionId: 'p9', protection: null })), 'protectionIsGone');
});

test('the edits go to the engine as queued, with who makes them and hidden sheets', () => {
  const queued: EngineMessage[] = [];
  const context: EditContext = {
    read: workbook,
    queue: (edit) => {
      queued.push(edit);
      return { kind: 'editQueued' };
    },
    apply: () => assert.fail('nothing is applied as operations'),
    answer: () => ({ kind: 'refused' }),
    utility: () => ({ kind: 'refused' }),
    person: ME,
  };
  applyEdits(
    [
      { kind: 'setProtection', sheet: 'Sheet1', protection: { range: 'C3' } },
      { kind: 'deleteNamedRange', name: 'Prices' },
      { kind: 'setSheetSettings', sheet: 'Hidden', settings: { isHidden: false } },
    ],
    context,
  );
  assert.deepEqual(queued.map((edit) => edit.kind), ['saveProtection', 'removeNamedRange', 'setSheetSettings']);
  assert.deepEqual((queued[0]!.protection as EngineMessage).editors, [ME]);
  assert.deepEqual(queued[2], { kind: 'setSheetSettings', sheetId: 's2', settings: { isHidden: false } });
  assert.equal(refusal(() => applyEdits([{ kind: 'setSheetSettings', sheet: 'Sheet1', settings: { isHidden: 'yes' } }], context)), 'unreadableEdit');
});

test('sheet settings: rows and columns become ids, flags stay true or false, and nothing else is taken', () => {
  const view = sheet1();
  const of = () => view;
  assert.deepEqual(sheetSettingsEdit({ kind: 'setSheetSettings', sheet: 'Sheet1', settings: { lastFrozenRow: 2, lastFrozenColumn: 'B', areGridlinesHidden: true, isHidden: false } }, of), {
    kind: 'setSheetSettings',
    sheetId: 's1',
    settings: { lastFrozenRow: 'r.1', lastFrozenColumn: 'c.1', areGridlinesHidden: true, isHidden: false },
  });
  assert.deepEqual(sheetSettingsEdit({ kind: 'setSheetSettings', sheet: 'Sheet1', settings: { lastFrozenRow: null, lastFrozenColumn: null } }, of).settings, { lastFrozenRow: null, lastFrozenColumn: null });
  for (const settings of [{}, { lastFrozenRow: 0 }, { lastFrozenRow: 11 }, { lastFrozenRow: 1.5 }, { isHidden: 1 }, { toString: true }, { constructor: true }, { zoom: 2 }]) {
    assert.equal(refusal(() => sheetSettingsEdit({ kind: 'setSheetSettings', sheet: 'Sheet1', settings }, of)), 'unreadableEdit', JSON.stringify(settings));
  }
  assert.equal(refusal(() => sheetSettingsEdit({ kind: 'setSheetSettings', sheet: 'Sheet1', settings: [] }, of)), 'unreadableEdit');
  // The keys are checked before the sheet is picked.
  assert.equal(refusal(() => sheetSettingsEdit({ kind: 'setSheetSettings', sheet: 'Nowhere', settings: {}, more: 1 }, () => { throw new AgentError('sheetNotFound', 'no'); })), 'unreadableEdit');
});
