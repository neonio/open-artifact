/**
 * Table edits with undo steps of their own.
 *
 * Board steps never change a table's cells, rows or columns (so undoing a
 * move never takes back someone's typing); table content goes through the
 * table editor sync installs ({@link setTableEditor}), whose steps undo
 * only what they changed.
 *
 * Typing in a cell writes at once without a step; the cell is *pending*
 * until its edit leaves the cell, and then records one step from the text
 * it had when the typing started ({@link flushTableCell}). Anything else
 * done to the table first flushes the pending cell, so steps stay in the
 * order they happened.
 */

import { uiText } from '../i18n/locale.ts';
import {
  TEXT_CUT_NOTICE,
  exceedsTableCellLimit,
  isElementLocked,
  parseTsvGrid,
  tableCellValue,
  tableColumnIds,
  tableRowIds,
  trimPastedTableCells,
  type ElementId,
  type FillColor,
  type TableAxis,
  type TableEditor,
  type TableElement,
  type TextAlign,
} from '@openartifactsai/whiteboard-core';
import { TABLE_TINT_MESSAGES, heatChangeMessage, heatColorFor } from '../lib/table-heat.ts';
import { TABLE_LINE_WORDS, lineMoves, pickedLinesTint, tableMoveTarget, type PickedLines, type TableMoveCommand } from '../lib/table-lines.ts';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { useTableHeat } from '../state/table-heat.ts';
import { TABLE_MESSAGES, ensureEditable } from './actions.ts';
import { LOCKED_MESSAGE, announce, notify, refuse, textAlignedMessage } from './announce.ts';

/** Names of the buttons that add a row or a column. */
export const TABLE_ADD_LABELS = { row: uiText('Add a row'), column: uiText('Add a column') } as const;

/** Read to screen readers while a cell is being edited. */
export const TABLE_EDITOR_HINT = uiText('Tab and Return move between cells. Shift+F10 opens row and column actions. Escape goes back to the table.');

/** What the table edits say beyond the editor's own refusals. */
export const TABLE_EDIT_MESSAGES = {
  fullTyping: uiText('This table is full: what you type from here won\u2019t be kept. Put it in another table.'),
} as const;

/** The running table editor (set while the live board is up). */
let editor: TableEditor | null = null;

/** Installs (or, with `null`, removes) the table editor. */
export function setTableEditor(next: TableEditor | null): void {
  editor = next;
}

/** The table editor, or `null` before sync started. */
export function tableEditor(): TableEditor | null {
  return editor;
}

/** A cell being typed into whose step is not recorded yet. */
interface PendingCell {
  id: ElementId;
  row: string;
  col: string;
  /** The text before the typing started. */
  from: string;
  /** The latest typed text. */
  text: string;
  /** The latest text the table kept (when typing past its limit was dropped). */
  last?: string;
  /** Whether the person was told the table is full. */
  told?: boolean;
}

let pending: PendingCell | undefined;

/** A cell position. */
export interface CellAt {
  id: ElementId;
  row: string;
  col: string;
}

const sameCell = (a: CellAt, b: CellAt): boolean => a.id === b.id && a.row === b.row && a.col === b.col;

/**
 * Records the pending cell's step. With `only`, records it only when it is
 * that cell (an edit that ended late does not record a newer cell's typing).
 */
export function flushTableCell(only?: CellAt): void {
  const cell = pending;
  if (cell === undefined || (only !== undefined && !sameCell(cell, only))) return;
  pending = undefined;
  editor?.setCell(cell.id, cell.row, cell.col, cell.text, cell.from, cell.last, cell.told);
}

/** Sets a cell's text as a step of its own; returns whether the cell now holds it. */
export function setTableCellText(id: ElementId, row: string, col: string, text: string): boolean {
  if (editor === null) return false;
  flushTableCell();
  return editor.setCell(id, row, col, text);
}

/** Writes typed text into a cell (no step until the edit leaves the cell). */
export function typeTableCell(id: ElementId, row: string, col: string, text: string): void {
  if (editor === null) return;
  if (pending !== undefined && !sameCell(pending, { id, row, col })) flushTableCell();
  if (pending === undefined) {
    const table = useBoard.getState().byId.get(id);
    pending = { id, row, col, from: table?.type === 'table' ? tableCellValue(table, row, col) : '', text };
  }
  pending.text = text;
  if (editor.typeCell(id, row, col, text)) pending.last = text;
  else if (pending.told !== true) {
    pending.told = true;
    refuse(TABLE_EDIT_MESSAGES.fullTyping);
  }
}

/**
 * Pastes tab-separated text into a table from a cell, growing the table as
 * needed, and ends the edit. Returns `false` when the text is not a grid
 * (a plain paste into the cell).
 */
export function pasteTableCells(id: ElementId, row: string, col: string, text: string): boolean {
  const grid = parseTsvGrid(text);
  if (grid === undefined || editor === null) return false;
  flushTableCell();
  const { lists, cut } = trimPastedTableCells(grid);
  if (!editor.fill(id, row, col, lists)) return true;
  if (cut) notify(TEXT_CUT_NOTICE);
  useSelection.getState().edit(null);
  return true;
}

/** Adds a row at the bottom or a column at the right end; returns its key. */
export function addTableLine(id: ElementId, line: 'row' | 'column'): string | undefined {
  const table = useBoard.getState().byId.get(id);
  if (editor === null || table?.type !== 'table') return undefined;
  flushTableCell();
  const rows = tableRowIds(table).length;
  const cols = tableColumnIds(table).length;
  if (line === 'row' ? exceedsTableCellLimit(rows + 1, cols) : exceedsTableCellLimit(rows, cols + 1)) {
    refuse(TABLE_MESSAGES.full);
    return undefined;
  }
  const key = line === 'row' ? editor.addRow(id, rows) : editor.addCol(id, cols);
  if (key !== undefined) announce(TABLE_MESSAGES.added(line));
  return key;
}

/** The table `id` and the editor when the viewer may change its colors (refusing, with the reason, otherwise). */
function tintableTable(id: ElementId): { table: TableElement; tables: TableEditor } | undefined {
  if (!ensureEditable()) return undefined;
  const table = useBoard.getState().byId.get(id);
  if (table?.type !== 'table' || editor === null) return undefined;
  if (isElementLocked(table)) return void refuse(LOCKED_MESSAGE);
  flushTableCell();
  return { table, tables: editor };
}

/** Sets the fill of table cells (`""` clears it) as one step. */
export function setTableCellFill(id: ElementId, cells: readonly { row: string; col: string }[], color: FillColor | ''): boolean {
  const target = tintableTable(id);
  if (target === undefined) return false;
  const changed = target.tables.setFills(
    id,
    cells.map(({ row, col }) => [row, col, color] as const),
  );
  if (changed) announce(color === '' ? TABLE_TINT_MESSAGES.fillRemoved : TABLE_TINT_MESSAGES.fillUpdated(color));
  return changed;
}

/**
 * Sets the heat map of one column or row (`""` takes it off) as one step;
 * turning one on takes the other axis's heat maps off and clears the
 * fills of the cells it shades.
 */
export function setTableLineHeat(id: ElementId, axis: TableAxis, line: string, color: FillColor | ''): boolean {
  const target = tintableTable(id);
  if (target === undefined) return false;
  const changed = target.tables.setHeat(id, axis, line, color);
  if (changed) announce(heatChangeMessage(target.table.heat, axis, line, color));
  return changed;
}

/** Turns the heat map of one column or row on (in the color it would take) or off. */
export function toggleTableLineHeat(id: ElementId, axis: TableAxis, line: string): boolean {
  const table = useBoard.getState().byId.get(id);
  if (table?.type !== 'table') return false;
  const on = table.heat?.[axis]?.[line] !== undefined;
  return setTableLineHeat(id, axis, line, on ? '' : heatColorFor(table, axis, line, useTableHeat.getState().lastPicked));
}

/**
 * Colors the cells of lines picked with the handles (`""` clears them), or
 * the heat map of a single picked line that has one (`""` takes it off),
 * as one step, and says the fill color changed.
 */
export function tintPickedTableLines(id: ElementId, picked: PickedLines, color: FillColor | ''): boolean {
  const target = tintableTable(id);
  const tint = target === undefined ? undefined : pickedLinesTint(target.table, picked);
  if (target === undefined || tint === undefined) return false;
  const [line] = picked.keys;
  const changed =
    tint.heat !== undefined && line !== undefined
      ? target.tables.setHeat(id, picked.axis, line, color)
      : target.tables.setFills(
          id,
          tint.cells.map(({ row, col }) => [row, col, color] as const),
        );
  if (changed) {
    announce(tint.heat !== undefined && line !== undefined
      ? heatChangeMessage(target.table.heat, picked.axis, line, color)
      : color === '' ? TABLE_TINT_MESSAGES.fillRemoved : TABLE_TINT_MESSAGES.fillUpdated(color));
  }
  return changed;
}

/** Sets a heat map's color, remembering it for the next heat map turned on. */
export function pickTableHeatColor(id: ElementId, axis: TableAxis, line: string, color: FillColor): boolean {
  useTableHeat.getState().remember(color);
  return setTableLineHeat(id, axis, line, color);
}

/** The table `id` and the editor when the viewer may change its rows and columns (refusing, with the reason, otherwise). */
function editableTable(id: ElementId): { table: TableElement; tables: TableEditor } | undefined {
  if (!ensureEditable()) return undefined;
  const table = useBoard.getState().byId.get(id);
  if (table?.type !== 'table' || editor === null) return undefined;
  if (isElementLocked(table)) return void refuse(LOCKED_MESSAGE);
  flushTableCell();
  return { table, tables: editor };
}

/** Turns the header row of table `id` on or off, and says which. */
export function setTableHeadRow(id: ElementId, head: boolean): boolean {
  const target = editableTable(id);
  if (target === undefined) return false;
  const changed = target.tables.setHead(id, head);
  if (changed) announce(TABLE_LINE_WORDS.headerNow(head));
  return changed;
}

/** Deletes rows or columns of table `id` as one step, and says so. */
export function removeTableLines(id: ElementId, axis: TableAxis, keys: readonly string[]): boolean {
  const target = editableTable(id);
  if (target === undefined || keys.length === 0) return false;
  const changed = keys.length === 1 ? (axis === 'rows' ? target.tables.removeRow(id, keys[0]!) : target.tables.removeCol(id, keys[0]!)) : target.tables.removeLines(id, axis, keys);
  if (changed) announce(keys.length === 1 ? TABLE_MESSAGES.removed(axis === 'rows' ? 'row' : 'column') : TABLE_LINE_WORDS.removed(axis, keys.length));
  return changed;
}

/** Moves rows or columns of table `id` (keys in table order) to the edge `edge` as one step, and says so. */
export function moveTableLines(id: ElementId, axis: TableAxis, keys: readonly string[], edge: number): boolean {
  const target = editableTable(id);
  if (target === undefined) return false;
  const order = axis === 'rows' ? tableRowIds(target.table) : tableColumnIds(target.table);
  const moves = lineMoves(
    keys.map((key) => order.indexOf(key)).filter((index) => index >= 0),
    edge,
  ).map(([from, to]) => [order[from]!, to] as const);
  if (moves.length === 0) return false;
  const changed = moves.length === 1 && keys.length === 1 ? target.tables.moveLine(id, axis, moves[0]![0], moves[0]![1]) : target.tables.moveLines(id, axis, moves);
  if (changed) announce(TABLE_LINE_WORDS.moved(axis, keys.length));
  return changed;
}

/** Moves a cell's row or column one place (a cell menu's Move rows), and says so. */
export function moveTableCellLine(id: ElementId, cell: { row: string; col: string }, command: TableMoveCommand): boolean {
  const target = editableTable(id);
  if (target === undefined) return false;
  const rows = tableRowIds(target.table);
  const cols = tableColumnIds(target.table);
  const move = tableMoveTarget(command, { row: rows.indexOf(cell.row), col: cols.indexOf(cell.col), rows: rows.length, cols: cols.length, head: target.table.head });
  if (move === undefined) return false;
  const changed = target.tables.moveLine(id, move.axis, move.axis === 'rows' ? cell.row : cell.col, move.to);
  if (changed) announce(TABLE_LINE_WORDS.moved(move.axis, 1));
  return changed;
}

/** Sets the alignment of columns of table `id` as one step. */
export function setTableColumnAligns(id: ElementId, cols: readonly string[], align: TextAlign | undefined): boolean {
  const target = editableTable(id);
  const changed = target !== undefined && target.tables.setAligns(id, cols, align);
  if (changed) announce(align === undefined ? uiText('Columns follow the table alignment') : textAlignedMessage(align));
  return changed;
}
