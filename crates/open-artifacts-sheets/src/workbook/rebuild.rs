//! A sheet made again from nothing, under its own ids: what takes back its removal (`deleteSheet` with `removedAs`,
//! format 59) in a page's history. A removed sheet is gone, ids and all, so its undeletion would name
//! nothing; the page's history keeps instead the operations that make the sheet as it was before the edit removing it.
//!
//! The order: the sheet; its lines, every one, deleted too, as runs of ids in the order of the lines,
//! each inserted at the top, the last run of rows and of columns first, then the other runs from the last on (rows
//! before columns); its hiding, when hidden; its dropdowns and formats; the deleted lines deleted; column widths and row heights; the cells;
//! then groups, conditional formats, merged ranges, named views, cell tables, placements and the sheet's other settings.

use hashbrown::HashMap;

use crate::ids::{listed_runs::RowRuns, Axis, Bases, IdRun, LineId};
use crate::workbook::formats;
use crate::workbook::grid::CellForm;
use crate::workbook::layout::{
    ColumnsToSize, EndsOfGroup, GroupPatch, GroupToSet, IdKey, RowsToSize, SheetSettings, SheetToSet,
};
use crate::workbook::load::{CellToSet, CellsToFormat, Op};
use crate::workbook::objects::{
    CellTableToSet, ConditionalFormatPatch, ConditionalFormatToSet, DropdownToSet, NamedViewToSet, PlacementToSet,
};
use crate::workbook::{Sheet, Workbook};

/// The operations that make the sheet (`index` among the workbook's) again as it is, after the sheet before it.
pub fn rebuild(workbook: &Workbook, index: usize) -> Vec<Op> {
    let s = &workbook.sheets[index];
    let bases = &workbook.bases;
    let id = || s.id.clone();
    // After the sheet not deleted before it.
    let after = workbook
        .sheet_order
        .iter()
        .position(|other| *other == s.id)
        .and_then(|at| workbook.sheet_order[..at].iter().rev().find(|other| workbook.sheet_index(other).is_some()))
        .cloned();
    let mut ops = vec![Op::InsertSheet { sheet_id: id(), name: s.name.clone(), after }];

    // The lines.
    let (mut rows, mut columns) = (line_runs(bases, &s.rows), line_runs(bases, &s.columns));
    let (last_rows, last_columns) = (rows.pop(), columns.pop());
    let insert_rows = |rows: IdRun| Op::InsertRows { sheet_id: id(), after: None, rows };
    let insert_columns = |columns: IdRun| Op::InsertColumns { sheet_id: id(), after: None, columns };
    ops.extend(last_rows.map(insert_rows));
    ops.extend(last_columns.map(insert_columns));
    ops.extend(rows.into_iter().rev().map(insert_rows));
    ops.extend(columns.into_iter().rev().map(insert_columns));
    // A hidden sheet is hidden as soon as its lines are there; its other settings come last.
    if s.is_hidden {
        let settings = SheetSettings { is_hidden: Some(true), ..SheetSettings::default() };
        ops.push(Op::SetSheetSettings { sheets: vec![SheetToSet { sheet_id: id(), settings }] });
    }

    if !s.dropdowns.is_empty() {
        let dropdowns = s
            .dropdowns
            .values()
            .map(|(dropdown_id, options, allows_several)| DropdownToSet {
                dropdown_id: dropdown_id.clone(),
                options: Some(options.clone()),
                allows_several: *allows_several,
            })
            .collect();
        ops.push(Op::SetDropdowns { sheet_id: id(), dropdowns });
    }
    let blocks = formats::leaf_blocks(bases, s.formats.iter());
    if !blocks.is_empty() {
        let formats = blocks
            .into_iter()
            .map(|(rows, columns, leaves)| CellsToFormat { rows, columns, format: formats::write_format(&leaves) })
            .collect();
        ops.push(Op::SetCellFormats { sheet_id: id(), formats });
    }

    let deleted_rows = deleted_runs(bases, &s.rows);
    if !deleted_rows.is_empty() {
        ops.push(Op::DeleteRows { sheet_id: id(), rows: RowRuns::written(deleted_rows) });
    }
    let deleted_columns = deleted_runs(bases, &s.columns);
    if !deleted_columns.is_empty() {
        ops.push(Op::DeleteColumns { sheet_id: id(), columns: deleted_columns });
    }

    let widths = sizes(bases, &s.columns, &s.column_widths);
    if !widths.is_empty() {
        let widths = widths.into_iter().map(|(columns, w)| ColumnsToSize { columns, width_in_pixels: Some(w) }).collect();
        ops.push(Op::SetColumnWidths { sheet_id: id(), widths });
    }
    let heights = sizes(bases, &s.rows, &s.row_heights);
    if !heights.is_empty() {
        let heights = heights.into_iter().map(|(rows, h)| RowsToSize { rows, height_in_pixels: Some(h) }).collect();
        ops.push(Op::SetRowHeights { sheet_id: id(), heights });
    }

    // The cells of lines not deleted (those of deleted lines are left behind), in the order of their ids' text.
    let mut cells: Vec<CellToSet> = s
        .cells
        .iter()
        .filter(|((r, c), _)| s.rows.contains(*r) && s.columns.contains(*c))
        .map(|(&(r, c), cell)| CellToSet { r: bases.text(r), c: bases.text(c), input: Some(cell.input.clone()) })
        .collect();
    cells.sort_by(|a, b| (&a.r, &a.c).cmp(&(&b.r, &b.c)));
    if !cells.is_empty() {
        ops.push(Op::SetCells { sheet_id: id(), cells, form: CellForm::Auto });
    }

    let groups = |groups: &std::collections::BTreeMap<IdKey, (String, crate::workbook::layout::Group)>| {
        groups
            .values()
            .map(|(group_id, g)| GroupToSet {
                group_id: group_id.clone(),
                group: Some(GroupPatch {
                    ends: Some(EndsOfGroup { first: g.ends.first.clone(), last: g.ends.last.clone() }),
                    is_collapsed: Some(g.is_collapsed),
                }),
            })
            .collect::<Vec<_>>()
    };
    if !s.row_groups.is_empty() {
        ops.push(Op::SetRowGroups { sheet_id: id(), groups: groups(&s.row_groups) });
    }
    if !s.column_groups.is_empty() {
        ops.push(Op::SetColumnGroups { sheet_id: id(), groups: groups(&s.column_groups) });
    }
    if !s.conditional_formats.is_empty() {
        let conditional_formats = s
            .conditional_formats
            .values()
            .map(|(conditional_format_id, cf)| ConditionalFormatToSet {
                conditional_format_id: conditional_format_id.clone(),
                conditional_format: Some(ConditionalFormatPatch {
                    ranges: Some(cf.ranges.clone()),
                    priority: Some(cf.priority),
                    effect: Some(cf.effect.clone()),
                }),
            })
            .collect();
        ops.push(Op::SetConditionalFormats { sheet_id: id(), conditional_formats });
    }
    if !s.merged_ranges.is_empty() {
        ops.push(Op::MergeCells { sheet_id: id(), ranges: s.merged_ranges.clone() });
    }
    if !s.named_views.is_empty() {
        let named_views = s
            .named_views
            .values()
            .map(|(named_view_id, view)| NamedViewToSet {
                named_view_id: named_view_id.clone(),
                named_view: Some(view.clone()),
            })
            .collect();
        ops.push(Op::SetNamedViews { sheet_id: id(), named_views });
    }
    if !s.cell_tables.is_empty() {
        let cell_tables = s
            .cell_tables
            .values()
            .map(|(cell_table_id, table)| CellTableToSet {
                cell_table_id: cell_table_id.clone(),
                cell_table: Some(table.clone()),
            })
            .collect();
        ops.push(Op::SetCellTables { sheet_id: id(), cell_tables });
    }
    if !s.placements.is_empty() {
        let placements = s
            .placements
            .values()
            .map(|(placement_id, placement)| PlacementToSet {
                placement_id: placement_id.clone(),
                placement: Some(placement.clone()),
            })
            .collect();
        ops.push(Op::SetPlacements { sheet_id: id(), placements });
    }
    if let Some(settings) = settings(bases, s) {
        ops.push(Op::SetSheetSettings { sheets: vec![SheetToSet { sheet_id: id(), settings }] });
    }
    ops
}

/// The one sheet an operation names as its `sheetId`, if it names one so.
pub fn sheet_of(op: &Op) -> Option<String> {
    if let Op::SetSheetSettings { sheets } = op {
        return match sheets.as_slice() {
            [one] => Some(one.sheet_id.clone()),
            _ => None,
        };
    }
    serde_json::to_value(op).ok()?.get("sheetId")?.as_str().map(str::to_owned)
}

/// Whether an operation is on a sheet one of `later` removes: what it did goes with the sheet, which the removal's
/// reverse makes again whole.
pub fn on_sheet_removed(op: &Op, later: &[Op]) -> bool {
    fn removed(l: &Op) -> Option<&str> {
        match l {
            Op::DeleteSheet { sheet_id, removed_as: Some(_) } => Some(sheet_id.as_str()),
            _ => None,
        }
    }
    later.iter().any(|l| removed(l).is_some()) && sheet_of(op).is_some_and(|s| later.iter().any(|l| removed(l) == Some(s.as_str())))
}

/// The sheet's settings that are not as a new sheet's.
fn settings(bases: &Bases, s: &Sheet) -> Option<SheetSettings> {
    let any = s.last_frozen_row.is_some()
        || s.last_frozen_column.is_some()
        || s.are_gridlines_hidden
        || s.interactive.is_some();
    any.then(|| SheetSettings {
        last_frozen_row: s.last_frozen_row.map(|r| Some(bases.text(r))),
        last_frozen_column: s.last_frozen_column.map(|c| Some(bases.text(c))),
        are_gridlines_hidden: s.are_gridlines_hidden.then_some(true),
        is_hidden: None,
        interactive: s.interactive.clone().map(Some),
    })
}

/// Whether one line's id follows another's: same base, the next number.
fn follows(line: LineId, before: LineId) -> bool {
    line.base == before.base && before.n.checked_add(1) == Some(line.n)
}

/// Lines (in order) as runs of ids.
fn runs_of<'a>(bases: &Bases, lines: impl Iterator<Item = &'a LineId>) -> Vec<IdRun> {
    let mut runs: Vec<(LineId, IdRun)> = Vec::new();
    for &line in lines {
        match runs.last_mut() {
            Some((last, run)) if follows(line, *last) => {
                run.count += 1;
                *last = line;
            }
            _ => runs.push((line, IdRun { base: bases.name(line.base).to_owned(), first: line.n, count: 1 })),
        }
    }
    runs.into_iter().map(|(_, run)| run).collect()
}

/// Every line of an axis, deleted ones too, as runs of ids in their order.
fn line_runs(bases: &Bases, axis: &Axis) -> Vec<IdRun> {
    runs_of(bases, axis.every_line().iter())
}

/// The deleted lines of an axis as runs of ids, in their order.
fn deleted_runs(bases: &Bases, axis: &Axis) -> Vec<IdRun> {
    runs_of(bases, axis.every_line().iter().filter(|l| axis.is_deleted(**l)))
}

/// Sizes of lines as runs: lines next to each other with following ids and one size make one.
fn sizes(bases: &Bases, axis: &Axis, sizes: &HashMap<LineId, u32>) -> Vec<(IdRun, u32)> {
    let mut out: Vec<(LineId, IdRun, u32)> = Vec::new();
    for &line in axis.every_line() {
        let Some(&size) = sizes.get(&line) else {
            out.push((line, IdRun { base: String::new(), first: 0, count: 0 }, 0));
            continue;
        };
        match out.last_mut() {
            Some((last, run, s)) if run.count > 0 && *s == size && follows(line, *last) => {
                run.count += 1;
                *last = line;
            }
            _ => out.push((line, IdRun { base: bases.name(line.base).to_owned(), first: line.n, count: 1 }, size)),
        }
    }
    out.into_iter().filter(|(_, run, _)| run.count > 0).map(|(_, run, size)| (run, size)).collect()
}
