//! A take-back: not the reverses of the edits taken back, but the operations that
//! take the workbook now to the workbook they leave (the target), found by comparing the two, in this order:
//!
//! 1. Cells that hold something now and nothing in the target, emptied (in the order of the sheets now; not on sheets
//!    made anew when they take along those the edits taken back changed, nor on those made anew for an id not well
//!    formed or only for a dropdown's): an edit of their own when a sheet is then deleted, removed, brought back, made
//!    anew or renamed, else the first operations of the one edit.
//! 2. The sheets: those deleted and kept, in the order now; those undeleted (a deleted one made anew too), in the order
//!    of every sheet now (one that places views now is removed for good); those removed for good (`removedAs`: the
//!    target does not have them, or makes them anew), in
//!    the order of every sheet now; those made anew (without the lines the edits taken back made) (their sheet and its
//!    last runs of rows and columns, `workbook/rebuild.rs`, without dropdowns whose ids are not well formed, cell tables
//!    the target does not show, nor any merged range when the lines' moves have turned the corners of one about), in
//!    the target's order; the names; the order of all sheets, when it changed.
//! 3. The lines: the rest of those of the sheets made anew, with what they set up to the last of their lines deleted,
//!    in the target's order; then of each other sheet whose lines
//!    change, in the target's order: merged ranges unmerged (those the target does not have, and those whose lines
//!    differ there, in the order of every line, deleted ones too, among the lines both have had; not merged again;
//!    every one when lines move and one the target has differs so, the cell tables the target has then taken away
//!    too, and not taken back at all when the sheet has a group whose id is not well formed), groups and cell tables
//!    taken away (not those the lines take away), formats
//!    on lines the edits taken back made put back to none, frozen lines unfrozen; rows and columns undeleted,
//!    columns and rows moved (as few as can be: the longest run already in order stays, the earliest one among
//!    equals, lines that cannot move in it), rows and columns deleted.
//! 4. What the sheets hold: of each sheet whose lines do not change, what goes before the lines as above; of every
//!    sheet, the conditional formats taken away, the cell tables taken away (shown ones only: one that is not counts
//!    as none), the placements taken away; then, sheet by sheet in the target's order, dropdowns set, formats, row
//!    heights, column widths, cells, dropdowns taken away, then what the target has that differs now (groups,
//!    conditional formats, merged ranges (one overlapping a range merged already is left, and so is one the sheet had before), named views, cell tables,
//!    placements); or the rest of a sheet made anew.
//!    Before all that, the named ranges taken away, the time zone and the locale.
//! 5. The settings of every sheet, the named ranges set, then the views (a view a placement set shows, and the
//!    workbook does not have as the target does, is set just before the placement; one a sheet still shows, a deleted
//!    one too, is not taken away).
//!
//! Cells and merged ranges go in the order of the texts of their ids (row, then column). A sheet is made anew when
//! what differs on it cannot be set by operations: a group, a dropdown, a cell table or a named view whose id is not
//! well formed, or its protections or connected table. When one such sheet has had no line inserted, deleted,
//! undeleted or moved by the edits taken back, every sheet the edits changed is made anew, a deleted one too; when its
//! lines were changed but are now as the target has them, so are they, but for one there now that the edits only
//! deleted or brought back. When the operations found so would still name an object by an id that is not well formed
//! (a conditional format, a placement, …), every sheet they change is made anew instead, leaving out what is not well
//! formed; what still is then is refused by the caller.

use std::collections::BTreeMap;

use hashbrown::{HashMap, HashSet};

use crate::ids::{listed_runs::RowRuns, runs_of, Axis, Bases, IdRun, LineId};
use crate::workbook::formats::{self, Leaf};
use crate::workbook::grid::CellForm;
use crate::workbook::layout::{
    ColumnsToSize, EndsOfGroup, Group, GroupPatch, GroupToSet, IdKey, RowsToSize, SheetSettings, SheetToSet,
};
use crate::workbook::load::{CellToSet, CellsToFormat, ColumnMove, Op, RowMove, SheetMove, SheetName};
use crate::workbook::objects::{
    CellTableToSet, ConditionalFormatPatch, ConditionalFormatToSet, DropdownToSet, NamedViewToSet, PlacementToSet,
    ViewToSet,
};
use crate::workbook::named_ranges::NamedRangeToSet;
use crate::workbook::rebuild;
use crate::workbook::{Sheet, Workbook};

/// The operations that take `now` to `target`, as edits (before they are cut to size): `taken` are the operations
/// of the edits taken back.
pub fn take_back(now: &Workbook, target: &Workbook, taken: &[&[Op]]) -> Option<Vec<Vec<Op>>> {
    // Operations that name an object by an id the engine would not make: every sheet the operations change is made
    // anew instead (what is made anew is still looked at by the caller).
    let edits = take_back_with(now, target, taken, &HashSet::new())?;
    if edits.iter().all(|ops| crate::session::new_ids::are_well_formed(ops)) {
        return Some(edits);
    }
    let changed: HashSet<String> =
        edits.iter().flatten().filter_map(rebuild::sheet_of).filter(|id| live_in(target, id)).collect();
    take_back_with(now, target, taken, &changed)
}

/// A sheet's dropdowns without those whose ids the engine would not make (none left: no operation): a sheet made anew
/// is made without them. (Its other objects so are kept, and refused by the caller.)
fn only_well_formed(op: Op) -> Option<Op> {
    use crate::session::new_ids::are_well_formed;
    macro_rules! keep {
        ($variant:ident, $sheet_id:ident, $list:ident) => {{
            let $list: Vec<_> = $list
                .into_iter()
                .filter(|e| are_well_formed(&[Op::$variant { $sheet_id: $sheet_id.clone(), $list: vec![e.clone()] }]))
                .collect();
            (!$list.is_empty()).then_some(Op::$variant { $sheet_id, $list })
        }};
    }
    match op {
        Op::SetDropdowns { sheet_id, dropdowns } => keep!(SetDropdowns, sheet_id, dropdowns),
        op => Some(op),
    }
}

fn live_in(wb: &Workbook, id: &str) -> bool {
    wb.sheet_index(id).is_some()
}

fn take_back_with(now: &Workbook, target: &Workbook, taken: &[&[Op]], forced: &HashSet<String>) -> Option<Vec<Vec<Op>>> {
    let mut w = now.clone();
    fn live<'a>(wb: &'a Workbook, id: &str) -> Option<&'a Sheet> {
        wb.sheet_index(id).map(|i| &wb.sheets[i])
    }
    let deleted = |wb: &Workbook, id: &str| wb.deleted_sheets.iter().any(|s| s.id == id);
    let target_order: Vec<&str> = target.sheets.iter().map(|s| s.id.as_str()).collect();

    // Sheets made anew: their objects differ, or the target has them and now nothing does.
    let mut anew: HashSet<String> = HashSet::new();
    for t in &target.sheets {
        match live(now, &t.id) {
            Some(n) if cannot_be_set(now, target, n, t, true) => {
                anew.insert(t.id.clone());
            }
            None if !deleted(now, &t.id) => {
                anew.insert(t.id.clone());
            }
            _ => {}
        }
    }
    let differing: Vec<String> =
        anew.iter().filter(|id| live(now, id).is_some()).cloned().collect();
    // (Those made anew for an id the engine would not make, `forced`, do not take the others with them.)
    anew.extend(forced.iter().cloned());
    // One whose lines the edits taken back changed but left as the target has them takes along the sheets they
    // changed, but for one there now that they only deleted or brought back.
    let same_lines = |id: &str| match (live(now, id), live(target, id)) {
        (Some(n), Some(t)) => {
            let same = |a: &Axis, b: &Axis| a.all() == b.all() && a.all().iter().all(|&l| a.contains(l) == b.contains(l));
            same(&n.rows, &t.rows) && same(&n.columns, &t.columns)
        }
        _ => false,
    };
    let no_lines = differing.iter().any(|id| !taken.iter().any(|ops| ops.iter().any(|op| moves_lines_of(op, id))));
    let take_along = no_lines || differing.iter().any(|id| same_lines(id));
    if take_along {
        for ops in taken {
            for op in ops.iter() {
                let Some(id) = rebuild::sheet_of(op) else { continue };
                if !no_lines && matches!(op, Op::DeleteSheet { .. } | Op::UndeleteSheet { .. }) && live(now, &id).is_some() {
                    continue;
                }
                if live(target, &id).is_some() {
                    anew.insert(id);
                }
            }
        }
    }

    // 1. Cells emptied.
    let mut emptied = Vec::new();
    // (Not on those made anew when others go along, nor on those made anew for an id, or only for a dropdown's.)
    let for_dropdowns = |id: &String| {
        matches!((live(now, id), live(target, id)), (Some(n), Some(t)) if !cannot_be_set(now, target, n, t, false))
    };
    let left = |id: &String| anew.contains(id) && (take_along || forced.contains(id) || for_dropdowns(id));
    for s in now.sheets.iter().filter(|s| !left(&s.id)) {
        let Some(t) = live(target, &s.id) else { continue };
        let mut cells: Vec<(LineId, LineId)> = s
            .cells
            .keys()
            .filter(|&&(r, c)| s.rows.contains(r) && s.columns.contains(c) && !t.cells.contains_key(&(r, c)))
            .copied()
            .collect();
        if cells.is_empty() {
            continue;
        }
        sort_cells(&now.bases, &mut cells);
        let cells = cells
            .into_iter()
            .map(|(r, c)| CellToSet { r: now.bases.text(r), c: now.bases.text(c), input: None })
            .collect();
        emptied.push(Op::SetCells { sheet_id: s.id.clone(), cells, form: CellForm::List });
    }
    w.apply_in_place(&emptied).ok()?;

    // 2. The sheets.
    let mut sheets = Vec::new();
    let removed = |s: &Sheet| anew.contains(&s.id) || live(target, &s.id).is_none() && !deleted(target, &s.id);
    // A sheet the target has deleted that places views now is removed for good.
    for s in &now.sheets {
        if !removed(s) && deleted(target, &s.id) {
            let removed_as = (!s.placements.is_empty()).then(|| s.name.clone());
            sheets.push(Op::DeleteSheet { sheet_id: s.id.clone(), removed_as });
        }
    }
    // A deleted sheet made anew is brought back first, and removed with the others.
    for id in &now.sheet_order {
        if deleted(now, id) && live(target, id).is_some() {
            sheets.push(Op::UndeleteSheet { sheet_id: id.clone() });
        }
    }
    for id in &now.sheet_order {
        let s = match live(now, id) {
            Some(s) if removed(s) => s,
            None if anew.contains(id) && live(target, id).is_some() => {
                let Some(s) = now.deleted_sheets.iter().find(|s| &s.id == id) else { continue };
                s
            }
            _ => continue,
        };
        sheets.push(Op::DeleteSheet { sheet_id: s.id.clone(), removed_as: Some(s.name.clone()) });
    }
    let mut made: HashMap<String, (Vec<Op>, Vec<Op>)> = HashMap::new();
    for (index, t) in target.sheets.iter().enumerate() {
        if !anew.contains(&t.id) {
            continue;
        }
        // Made as the target has it, without the lines the edits taken back made.
        let mut stripped = target.clone();
        without_lines(&mut stripped.sheets[index], &made_lines(&target.bases, taken, &t.id));
        let ops: Vec<Op> = rebuild::rebuild(&stripped, index)
            .into_iter()
            // (Only once the operations have named an object by an id the engine would not make.)
            .filter_map(|op| if forced.is_empty() { Some(op) } else { only_well_formed(op) })
            .filter_map(|op| match op {
                // When the lines' moves have turned the corners of one range about, none is merged again.
                Op::MergeCells { sheet_id, ranges } => (!ranges
                    .iter()
                    .any(|r| turned_about(&target.bases, &stripped.sheets[index], r)))
                .then_some(Op::MergeCells { sheet_id, ranges }),
                // Cell tables the target does not show are not made.
                Op::SetCellTables { sheet_id, mut cell_tables } => {
                    let sheet = &stripped.sheets[index];
                    cell_tables.retain(|c| c.cell_table.as_ref().is_none_or(|table| shown(&target.bases, sheet, table)));
                    (!cell_tables.is_empty()).then_some(Op::SetCellTables { sheet_id, cell_tables })
                }
                op => Some(op),
            })
            .collect();
        let head = ops.iter().take_while(|op| matches!(op, Op::InsertSheet { .. } | Op::InsertRows { .. } | Op::InsertColumns { .. })).count();
        // The sheet and its last runs of rows and columns; the other runs and the deleted lines with the lines.
        let first = ops.iter().take(head).enumerate().filter(|(_, op)| !matches!(op, Op::InsertSheet { .. })).take(2).count() + 1;
        let first = first.min(head);
        sheets.extend(ops[..first].iter().cloned());
        // (Up to its lines deleted, what is set on them going first.)
        let deletes = |op: &Op| matches!(op, Op::DeleteRows { .. } | Op::DeleteColumns { .. });
        let end = ops.iter().rposition(deletes).map_or(head, |k| k + 1).max(first);
        let (lines, rest) = (ops[first..end].to_vec(), ops[end..].to_vec());
        made.insert(t.id.clone(), (lines, rest));
    }
    w.apply_in_place(&sheets).ok()?;
    let names: Vec<SheetName> = target
        .sheets
        .iter()
        .filter(|t| !anew.contains(&t.id))
        .filter_map(|t| {
            let s = live(&w, &t.id)?;
            (s.name != t.name).then(|| SheetName { sheet_id: t.id.clone(), name: t.name.clone() })
        })
        .collect();
    if !names.is_empty() {
        let op = Op::SetSheetNames { names };
        w.apply_in_place(std::slice::from_ref(&op)).ok()?;
        sheets.push(op);
    }
    let order: Vec<&str> = w.sheets.iter().map(|s| s.id.as_str()).collect();
    if order != target_order {
        let op = Op::MoveSheets {
            moves: vec![SheetMove { sheet_ids: target_order.iter().map(|id| id.to_string()).collect(), after: None }],
        };
        w.apply_in_place(std::slice::from_ref(&op)).ok()?;
        sheets.push(op);
    }

    // 3. The lines.
    let mut lines = Vec::new();
    for t in &target.sheets {
        if let Some((ops, _)) = made.get(&t.id) {
            w.apply_in_place(ops).ok()?;
            lines.extend(ops.iter().cloned());
        }
    }
    // What goes before a sheet's lines, when they change: else first among what it holds.
    let mut before_held: HashMap<String, Vec<Op>> = HashMap::new();
    for t in target.sheets.iter().filter(|t| !made.contains_key(&t.id)) {
        let (first, ops) = lines_of(&w, live(&w, &t.id)?, t, &made_lines(&w.bases, taken, &t.id))?;
        if ops.is_empty() {
            before_held.insert(t.id.clone(), first);
            continue;
        }
        // Groups and cell tables the lines take away themselves are not taken away before.
        let mut probe = w.clone();
        let first = match probe.apply_in_place(&ops) {
            Ok(_) => {
                let after = live(&probe, &t.id)?;
                first.into_iter().filter_map(|op| still_there(after, op)).collect()
            }
            Err(_) => first,
        };
        w.apply_in_place(&first).ok()?;
        w.apply_in_place(&ops).ok()?;
        lines.extend(first);
        lines.extend(ops);
    }

    // 4. What the sheets hold: first, of every sheet in turn, what goes before its lines when they do not change, the
    // conditional formats taken away, the cell tables taken away (when its lines do not change), the placements
    // taken away; then the rest, sheet by sheet.
    let mut held = Vec::new();
    // First of all, the named ranges taken away, the time zone and the locale.
    let named_ranges: Vec<NamedRangeToSet> = w
        .named_ranges
        .iter()
        .filter(|(k, _)| !target.named_ranges.contains_key(*k))
        .map(|(_, (named_range_id, _))| NamedRangeToSet { named_range_id: named_range_id.clone(), named_range: None })
        .collect();
    if !named_ranges.is_empty() {
        held.push(Op::SetNamedRanges { named_ranges });
    }
    if w.time_zone != target.time_zone {
        held.push(Op::SetTimeZone { time_zone: target.time_zone.clone() });
    }
    if w.locale != target.locale {
        held.push(Op::SetLocale { locale: target.locale.clone() });
    }
    w.apply_in_place(&held).ok()?;
    let others = || target.sheets.iter().filter(|t| !made.contains_key(&t.id));
    for t in others() {
        let Some(first) = before_held.get_mut(&t.id) else { continue };
        let first = std::mem::take(first);
        w.apply_in_place(&first).ok()?;
        held.extend(first);
    }
    for t in others() {
        let s = live(&w, &t.id)?;
        let gone: Vec<ConditionalFormatToSet> = changed_objects(&s.conditional_formats, &t.conditional_formats)
            .into_iter()
            .filter(|(_, x)| x.is_none())
            .map(|(conditional_format_id, _)| ConditionalFormatToSet { conditional_format_id, conditional_format: None })
            .collect();
        if !gone.is_empty() {
            let op = Op::SetConditionalFormats { sheet_id: t.id.clone(), conditional_formats: gone };
            w.apply_in_place(std::slice::from_ref(&op)).ok()?;
            held.push(op);
        }
    }
    // Cell tables shown now that the target does not have: those not shown before the lines are taken away here.
    for t in others() {
        let s = live(&w, &t.id)?;
        let gone: Vec<CellTableToSet> = s
            .cell_tables
            .iter()
            .filter(|(k, (_, table))| !t.cell_tables.contains_key(*k) && shown(&w.bases, s, table))
            .map(|(_, (cell_table_id, _))| CellTableToSet { cell_table_id: cell_table_id.clone(), cell_table: None })
            .collect();
        if !gone.is_empty() {
            let op = Op::SetCellTables { sheet_id: t.id.clone(), cell_tables: gone };
            w.apply_in_place(std::slice::from_ref(&op)).ok()?;
            held.push(op);
        }
    }
    for t in others() {
        let s = live(&w, &t.id)?;
        let gone: Vec<PlacementToSet> = changed_objects(&s.placements, &t.placements)
            .into_iter()
            .filter(|(_, x)| x.is_none())
            .map(|(placement_id, _)| PlacementToSet { placement_id, placement: None })
            .collect();
        if !gone.is_empty() {
            let op = Op::SetPlacements { sheet_id: t.id.clone(), placements: gone };
            w.apply_in_place(std::slice::from_ref(&op)).ok()?;
            held.push(op);
        }
    }
    for t in &target.sheets {
        if let Some((_, ops)) = made.get(&t.id) {
            let ops: Vec<Op> = ops.iter().filter(|op| !matches!(op, Op::SetSheetSettings { .. })).cloned().collect();
            let ops = with_views(&w, target, ops);
            w.apply_in_place(&ops).ok()?;
            held.extend(ops);
            continue;
        }
        let was = live(now, &t.id).or_else(|| now.deleted_sheets.iter().find(|s| s.id == t.id));
        let ops = with_views(&w, target, held_of(&w, live(&w, &t.id)?, t, was));
        w.apply_in_place(&ops).ok()?;
        held.extend(ops);
    }

    // 5. Settings and views.
    let mut last = Vec::new();
    let settings: Vec<SheetToSet> = target
        .sheets
        .iter()
        .filter_map(|t| {
            let s = live(&w, &t.id)?;
            let settings = settings_of(&target.bases, s, t)?;
            Some(SheetToSet { sheet_id: t.id.clone(), settings })
        })
        .collect();
    if !settings.is_empty() {
        last.push(Op::SetSheetSettings { sheets: settings });
    }
    let named_ranges: Vec<NamedRangeToSet> = target
        .named_ranges
        .iter()
        .filter(|(k, v)| format!("{:?}", w.named_ranges.get(*k)) != format!("{:?}", Some(*v)))
        .map(|(_, (named_range_id, range))| NamedRangeToSet {
            named_range_id: named_range_id.clone(),
            named_range: Some(range.clone()),
        })
        .collect();
    if !named_ranges.is_empty() {
        last.push(Op::SetNamedRanges { named_ranges });
    }
    let mut views = Vec::new();
    let keys: std::collections::BTreeSet<_> = w.views.keys().chain(target.views.keys()).cloned().collect();
    // A view a sheet still shows, a deleted one too, is not taken away.
    let shown: HashSet<&str> = w.sheets.iter().chain(&w.deleted_sheets).flat_map(Sheet::shown_views).collect();
    for key in keys {
        let (a, b) = (w.views.get(&key), target.views.get(&key));
        if format!("{:?}", a.map(|v| &v.1)) == format!("{:?}", b.map(|v| &v.1)) {
            continue;
        }
        if b.is_none() && a.is_some_and(|a| shown.contains(a.0.as_str())) {
            continue;
        }
        let view_id = b.or(a).map(|v| v.0.clone()).unwrap_or_default();
        views.push(ViewToSet { view_id, view: b.map(|v| v.1.clone()) });
    }
    if !views.is_empty() {
        last.push(Op::SetViews { views });
    }

    let rest: Vec<Op> = sheets.into_iter().chain(lines).chain(held).chain(last).collect();
    let alone = rest.iter().any(|op| {
        matches!(op, Op::DeleteSheet { .. } | Op::UndeleteSheet { .. } | Op::InsertSheet { .. } | Op::SetSheetNames { .. })
    });
    let mut edits = Vec::new();
    match (emptied.is_empty(), alone) {
        (true, _) => edits.push(rest),
        (false, true) => {
            edits.push(emptied);
            edits.push(rest);
        }
        (false, false) => edits.push(emptied.into_iter().chain(rest).collect()),
    }
    edits.retain(|ops| !ops.is_empty());
    Some(edits)
}

/// The operations, each placement of a view the workbook does not have as the target does after that view set.
fn with_views(w: &Workbook, target: &Workbook, ops: Vec<Op>) -> Vec<Op> {
    let has = |wb: &Workbook, id: &str| wb.views.values().find(|(v, _)| v == id).cloned();
    let mut set: HashSet<String> = HashSet::new();
    let mut out = Vec::with_capacity(ops.len());
    for op in ops {
        if let Op::SetPlacements { placements, .. } = &op {
            let views: Vec<ViewToSet> = placements
                .iter()
                .filter_map(|p| p.placement.as_ref().map(|p| p.shows.view_id().to_owned()))
                .filter_map(|id| {
                    let then = has(target, &id)?;
                    let differs = format!("{:?}", has(w, &id).map(|v| v.1)) != format!("{:?}", Some(&then.1));
                    (differs && set.insert(id)).then(|| ViewToSet { view_id: then.0, view: Some(then.1) })
                })
                .collect();
            if !views.is_empty() {
                out.push(Op::SetViews { views });
            }
        }
        out.push(op);
    }
    out
}

/// Whether what differs on the sheet cannot be set by operations: a group, a dropdown, a cell table or a named view
/// whose id (or an option's) is not well formed, or its protections or connected table. (A cell table that differs
/// counts only when one of the two shows it.)
fn cannot_be_set(wa: &Workbook, wb: &Workbook, a: &Sheet, b: &Sheet, dropdowns: bool) -> bool {
    let is_id = crate::session::new_ids::is_id;
    let same = |x: &dyn std::fmt::Debug, y: &dyn std::fmt::Debug| format!("{x:?}") == format!("{y:?}");
    let dropdown_ill = |(id, d): &(String, Option<&(String, Vec<crate::workbook::objects::DropdownOption>, bool)>)| {
        !is_id(id, "ddn") || d.is_some_and(|d| d.1.iter().any(|o| !is_id(&o.option_id, "opt")))
    };
    changed_objects(&a.row_groups, &b.row_groups).iter().any(|(id, _)| !is_id(id, "rgr"))
        || changed_objects(&a.column_groups, &b.column_groups).iter().any(|(id, _)| !is_id(id, "cgr"))
        || dropdowns && changed_entries(&a.dropdowns, &b.dropdowns).iter().any(dropdown_ill)
        || {
            let seen = |w: &Workbook, s: &Sheet, k: &IdKey| s.cell_tables.get(k).is_some_and(|(_, t)| shown(&w.bases, s, t));
            let keys: std::collections::BTreeSet<&IdKey> = a.cell_tables.keys().chain(b.cell_tables.keys()).collect();
            keys.into_iter().any(|k| {
                let (x, y) = (a.cell_tables.get(k), b.cell_tables.get(k));
                format!("{:?}", x.map(|x| &x.1)) != format!("{:?}", y.map(|y| &y.1))
                    && (seen(wa, a, k) || seen(wb, b, k))
                    && !is_id(&x.or(y).map(|x| x.0.clone()).unwrap_or_default(), "ctb")
            })
        }
        || changed_objects(&a.named_views, &b.named_views).iter().any(|(id, _)| !is_id(id, "nvw"))
        || !same(&a.protections, &b.protections)
        || !same(&a.connected, &b.connected)
}

/// Dropdowns that differ, by id order, with the target's entry (none: taken away).
fn changed_entries<'a>(
    now: &'a BTreeMap<crate::workbook::layout::IdKey, (String, Vec<crate::workbook::objects::DropdownOption>, bool)>,
    then: &'a BTreeMap<crate::workbook::layout::IdKey, (String, Vec<crate::workbook::objects::DropdownOption>, bool)>,
) -> Vec<(String, Option<&'a (String, Vec<crate::workbook::objects::DropdownOption>, bool)>)> {
    let keys: std::collections::BTreeSet<_> = now.keys().chain(then.keys()).collect();
    keys.into_iter()
        .filter_map(|key| {
            let (a, b) = (now.get(key), then.get(key));
            if format!("{a:?}") == format!("{b:?}") {
                return None;
            }
            Some((b.or(a).map(|x| x.0.clone()).unwrap_or_default(), b))
        })
        .collect()
}

/// The sheet without the lines (and what is on them).
fn without_lines(sheet: &mut Sheet, lines: &HashSet<LineId>) {
    if lines.is_empty() {
        return;
    }
    let strip = |axis: &Axis| {
        let all: Vec<LineId> = axis.all().iter().copied().filter(|l| !lines.contains(l)).collect();
        let deleted = all.iter().copied().filter(|&l| axis.is_deleted(l)).collect();
        Axis::from_snapshot(all, deleted).unwrap_or_else(|| axis.clone())
    };
    sheet.rows = strip(&sheet.rows);
    sheet.columns = strip(&sheet.columns);
    sheet.cells.retain(|(r, c), _| !lines.contains(r) && !lines.contains(c));
    let on: Vec<(Leaf, (LineId, LineId))> = sheet
        .formats
        .iter()
        .filter(|(_, (r, c), _)| lines.contains(r) || lines.contains(c))
        .map(|(leaf, cell, _)| (leaf, cell))
        .collect();
    for (leaf, cell) in on {
        sheet.formats.set(leaf, cell, leaf.default_value());
    }
    sheet.row_heights.retain(|l, _| !lines.contains(l));
    sheet.column_widths.retain(|l, _| !lines.contains(l));
}

/// The lines of a sheet the edits taken back inserted.
fn made_lines(bases: &Bases, taken: &[&[Op]], id: &str) -> HashSet<LineId> {
    let mut made = HashSet::new();
    // (Not those of an edit that makes the sheet itself again: it makes the lines it had.)
    let remade = |ops: &[Op]| ops.iter().any(|op| matches!(op, Op::InsertSheet { sheet_id, .. } if sheet_id == id));
    for op in taken.iter().filter(|ops| !remade(ops)).flat_map(|ops| ops.iter()) {
        let run = match op {
            Op::InsertRows { sheet_id, rows, .. } if sheet_id == id => rows,
            Op::InsertColumns { sheet_id, columns, .. } if sheet_id == id => columns,
            _ => continue,
        };
        let Some(base) = bases.find(&run.base) else { continue };
        made.extend((0..run.count).map(|k| LineId { base, n: run.first + k }));
    }
    made
}

/// Whether the operation inserts, deletes, undeletes or moves lines of the sheet.
fn moves_lines_of(op: &Op, id: &str) -> bool {
    match op {
        Op::InsertRows { sheet_id, .. }
        | Op::InsertColumns { sheet_id, .. }
        | Op::DeleteRows { sheet_id, .. }
        | Op::DeleteColumns { sheet_id, .. }
        | Op::UndeleteRows { sheet_id, .. }
        | Op::UndeleteColumns { sheet_id, .. }
        | Op::MoveRows { sheet_id, .. }
        | Op::MoveColumns { sheet_id, .. }
        | Op::ReorderRows { sheet_id, .. } => sheet_id == id,
        _ => false,
    }
}

/// Cells in the order of their ids' text, by row then column (`row_x.10` before `row_x.8`).
fn sort_cells(bases: &Bases, cells: &mut [(LineId, LineId)]) {
    cells.sort_by_cached_key(|&(r, c)| (bases.text(r), bases.text(c)));
}

/// Lines of an axis that are live in one and the other's state, in the order of `all`.
fn live_lines(axis: &Axis, keep: impl Fn(LineId) -> bool) -> Vec<LineId> {
    axis.all().iter().copied().filter(|&l| keep(l)).collect()
}

/// A range's place in the order of the texts of its ids.
fn range_key(r: &crate::workbook::layout::RangeIds) -> (String, String, String, String) {
    (r.top_left.r.clone(), r.top_left.c.clone(), r.bottom_right.r.clone(), r.bottom_right.c.clone())
}

/// The rows and columns a range covers on the sheet, from one end to the other in the order of every line the sheet
/// has had, deleted ones too (none when an end is unknown): a line deleted or brought back does not change it, a line
/// moved does.
/// Whether a range's last row or column now comes before its first.
fn turned_about(bases: &Bases, sheet: &Sheet, range: &crate::workbook::layout::RangeIds) -> bool {
    let before = |axis: &Axis, a: &str, b: &str| {
        let all = axis.all();
        let at = |id: &str| bases.parse(id).and_then(|l| all.iter().position(|&x| x == l));
        matches!((at(a), at(b)), (Some(a), Some(b)) if b < a)
    };
    before(&sheet.rows, &range.top_left.r, &range.bottom_right.r)
        || before(&sheet.columns, &range.top_left.c, &range.bottom_right.c)
}

fn covered(bases: &Bases, sheet: &Sheet, range: &crate::workbook::layout::RangeIds) -> Option<(Vec<LineId>, Vec<LineId>)> {
    let lines = |axis: &Axis, a: &str, b: &str| -> Option<Vec<LineId>> {
        let all = axis.all();
        let (a, b) = (bases.parse(a)?, bases.parse(b)?);
        let (a, b) = (all.iter().position(|&l| l == a)?, all.iter().position(|&l| l == b)?);
        Some(all[a.min(b)..=a.max(b)].to_vec())
    };
    Some((
        lines(&sheet.rows, &range.top_left.r, &range.bottom_right.r)?,
        lines(&sheet.columns, &range.top_left.c, &range.bottom_right.c)?,
    ))
}

/// Whether a cell table is shown on the sheet: one that is not counts as none.
fn shown(bases: &Bases, sheet: &Sheet, table: &crate::workbook::objects::CellTable) -> bool {
    crate::workbook::objects::shown_cell_table(bases, sheet, table).is_some()
}

/// The groups or cell tables an operation takes away that the sheet still has (none: not an operation then).
fn still_there(sheet: &Sheet, op: Op) -> Option<Op> {
    let has = |map: &BTreeMap<IdKey, (String, Group)>, id: &str| map.values().any(|(g, _)| g == id);
    match op {
        Op::SetRowGroups { sheet_id, mut groups } => {
            groups.retain(|g| has(&sheet.row_groups, &g.group_id));
            (!groups.is_empty()).then_some(Op::SetRowGroups { sheet_id, groups })
        }
        Op::SetColumnGroups { sheet_id, mut groups } => {
            groups.retain(|g| has(&sheet.column_groups, &g.group_id));
            (!groups.is_empty()).then_some(Op::SetColumnGroups { sheet_id, groups })
        }
        Op::SetCellTables { sheet_id, mut cell_tables } => {
            cell_tables.retain(|c| sheet.cell_tables.values().any(|(id, _)| *id == c.cell_table_id));
            (!cell_tables.is_empty()).then_some(Op::SetCellTables { sheet_id, cell_tables })
        }
        op => Some(op),
    }
}

/// What goes first (frozen lines unfrozen, merged ranges unmerged, groups and cell tables taken away), and the lines
/// undeleted, moved and deleted, as the target has them (none: not taken back).
fn lines_of(w: &Workbook, s: &Sheet, t: &Sheet, made: &HashSet<LineId>) -> Option<(Vec<Op>, Vec<Op>)> {
    let bases = &w.bases;
    let id = || s.id.clone();
    let mut first = Vec::new();
    // Merged ranges the target does not have, and those whose cells differ in the target (not merged again).
    // Lines one of the two has not had (made after the target) are left out.
    let both = |c: Option<(Vec<LineId>, Vec<LineId>)>| {
        c.map(|(rows, columns)| {
            let keep = |lines: Vec<LineId>, a: &Axis, b: &Axis| {
                lines.into_iter().filter(|&l| a.knows(l) && b.knows(l)).collect::<Vec<_>>()
            };
            (keep(rows, &s.rows, &t.rows), keep(columns, &s.columns, &t.columns))
        })
    };
    let cells_differ = |r: &&crate::workbook::layout::RangeIds| {
        t.merged_ranges.contains(r) && both(covered(bases, s, r)) != both(covered(bases, t, r))
    };
    let differing = s.merged_ranges.iter().any(|r| cells_differ(&r));
    let mut unmerged: Vec<_> =
        s.merged_ranges.iter().filter(|r| !t.merged_ranges.contains(r) || cells_differ(r)).cloned().collect();
    let gone = |now: &BTreeMap<IdKey, (String, Group)>, then: &BTreeMap<IdKey, (String, Group)>| -> Vec<GroupToSet> {
        now.iter().filter(|(k, _)| !then.contains_key(*k)).map(|(_, (group_id, _))| GroupToSet { group_id: group_id.clone(), group: None }).collect()
    };
    let groups = gone(&s.row_groups, &t.row_groups);
    if !groups.is_empty() {
        first.push(Op::SetRowGroups { sheet_id: id(), groups });
    }
    let groups = gone(&s.column_groups, &t.column_groups);
    if !groups.is_empty() {
        first.push(Op::SetColumnGroups { sheet_id: id(), groups });
    }
    let mut tables: Vec<CellTableToSet> = s
        .cell_tables
        .iter()
        .filter(|(k, (_, table))| !t.cell_tables.contains_key(*k) && shown(bases, s, table))
        .map(|(_, (cell_table_id, _))| CellTableToSet { cell_table_id: cell_table_id.clone(), cell_table: None })
        .collect();
    let mut ops = Vec::new();
    let undeleted = |now: &Axis, then: &Axis| live_lines(now, |l| now.is_deleted(l) && then.contains(l));
    let rows = undeleted(&s.rows, &t.rows);
    if !rows.is_empty() {
        ops.push(Op::UndeleteRows { sheet_id: id(), rows: RowRuns::written(runs_of(&rows, bases)) });
    }
    let columns = undeleted(&s.columns, &t.columns);
    if !columns.is_empty() {
        ops.push(Op::UndeleteColumns { sheet_id: id(), columns: runs_of(&columns, bases) });
    }
    let column_moves = moves(&s.columns, &t.columns, &columns, made);
    let row_moves = moves(&s.rows, &t.rows, &rows, made);
    // Groups whose ids are not well formed (they cannot be set again).
    let ill = |id: &str| !(crate::session::new_ids::is_id(id, "rgr") || crate::session::new_ids::is_id(id, "cgr"));
    let ill_grouped = s.row_groups.values().chain(s.column_groups.values()).any(|(id, _)| ill(id));
    // When lines move and the cells of a merged range the target has differ there, every merged range is unmerged,
    // and the cell tables the target has are taken away too (and set again with the others).
    if differing && !(column_moves.is_empty() && row_moves.is_empty()) {
        // Not on a sheet with a group whose id is not well formed: that is not taken back.
        if ill_grouped {
            return None;
        }
        unmerged = s.merged_ranges.clone();
        for (k, (cell_table_id, table)) in &s.cell_tables {
            if t.cell_tables.contains_key(k) && shown(bases, s, table) {
                tables.push(CellTableToSet { cell_table_id: cell_table_id.clone(), cell_table: None });
            }
        }
    } else {
        // An end of a group moved, or the last frozen line moved (frozen there still) on a sheet with a group or
        // that keeps a cell table it shows, of an id not well formed: not taken back.
        let moved = |moves: &[(Vec<LineId>, Option<LineId>)], line: LineId| moves.iter().any(|(lines, _)| lines.contains(&line));
        // (An end moved without the whole group.)
        let ends_moved = |moves: &[(Vec<LineId>, Option<LineId>)], axis: &Axis, groups: &BTreeMap<IdKey, (String, Group)>| {
            groups.values().filter(|(id, _)| ill(id)).any(|(_, g)| {
                let at = |end: &str| bases.parse(end).and_then(|l| axis.position(l));
                let (Some(a), Some(b)) = (at(&g.ends.first), at(&g.ends.last)) else { return false };
                let lines: Vec<LineId> = (a.min(b)..=a.max(b)).filter_map(|p| axis.line(p)).collect();
                moves.iter().any(|(moving, _)| {
                    [lines[0], lines[lines.len() - 1]].iter().any(|end| moving.contains(end))
                        && !lines.iter().all(|l| moving.contains(l))
                })
            })
        };
        let frozen_moved = |moves: &[(Vec<LineId>, Option<LineId>)], now: Option<LineId>, then: Option<LineId>| {
            now == then && now.is_some_and(|f| moved(moves, f))
        };
        let kept_table = s.cell_tables.iter().any(|(k, (id, table))| {
            t.cell_tables.contains_key(k) && shown(bases, s, table) && !crate::session::new_ids::is_id(id, "ctb")
        });
        if ends_moved(&column_moves, &s.columns, &s.column_groups)
            || ends_moved(&row_moves, &s.rows, &s.row_groups)
            || (kept_table || ill_grouped)
                && (frozen_moved(&column_moves, s.last_frozen_column, t.last_frozen_column)
                    || frozen_moved(&row_moves, s.last_frozen_row, t.last_frozen_row))
        {
            return None;
        }
    }
    // By the texts of their ids, as cells are.
    unmerged.sort_by_cached_key(range_key);
    if !unmerged.is_empty() {
        first.insert(0, Op::UnmergeCells { sheet_id: id(), ranges: unmerged });
    }
    if !column_moves.is_empty() {
        let moves = column_moves
            .into_iter()
            .map(|(lines, after)| ColumnMove { columns: runs_of(&lines, bases), after: after.map(|l| bases.text(l)) })
            .collect();
        ops.push(Op::MoveColumns { sheet_id: id(), moves });
    }
    if !row_moves.is_empty() {
        let moves = row_moves
            .into_iter()
            .map(|(lines, after)| RowMove { rows: runs_of(&lines, bases), after: after.map(|l| bases.text(l)) })
            .collect();
        ops.push(Op::MoveRows { sheet_id: id(), moves });
    }
    let gone = |now: &Axis, then: &Axis| live_lines(now, |l| now.contains(l) && !then.contains(l));
    let rows = gone(&s.rows, &t.rows);
    if !rows.is_empty() {
        ops.push(Op::DeleteRows { sheet_id: id(), rows: RowRuns::written(runs_of(&rows, bases)) });
    }
    let columns = gone(&s.columns, &t.columns);
    if !columns.is_empty() {
        ops.push(Op::DeleteColumns { sheet_id: id(), columns: runs_of(&columns, bases) });
    }
    // Cell tables taken away go with the lines; without them, after the conditional formats taken away. Frozen lines
    // are unfrozen after.
    if !ops.is_empty() && !tables.is_empty() {
        first.push(Op::SetCellTables { sheet_id: id(), cell_tables: tables });
    }
    // Formats on lines the target does not know (made by the edits taken back) are put back to none.
    let unknown: Vec<(Leaf, (LineId, LineId), serde_json::Value)> = s
        .formats
        .iter()
        .filter(|(_, (r, c), _)| s.rows.contains(*r) && s.columns.contains(*c))
        .filter(|(_, (r, c), _)| made.contains(r) || made.contains(c) || !(t.rows.knows(*r) && t.columns.knows(*c)))
        .map(|(leaf, cell, _)| (leaf, cell, leaf.default_value()))
        .collect();
    if !unknown.is_empty() {
        let formats = formats::blocks(bases, unknown.iter().map(|(l, c, v)| (*l, *c, v)))
            .into_iter()
            .map(|(rows, columns, format)| CellsToFormat { rows, columns, format })
            .collect();
        first.push(Op::SetCellFormats { sheet_id: id(), formats });
    }
    // Frozen lines the target does not freeze so (frozen again with the settings, when it freezes others), when the
    // lines change.
    let unfrozen = SheetSettings {
        last_frozen_row: (s.last_frozen_row.is_some() && s.last_frozen_row != t.last_frozen_row).then_some(None),
        last_frozen_column: (s.last_frozen_column.is_some() && s.last_frozen_column != t.last_frozen_column)
            .then_some(None),
        ..SheetSettings::default()
    };
    if !ops.is_empty() && (unfrozen.last_frozen_row.is_some() || unfrozen.last_frozen_column.is_some()) {
        first.push(Op::SetSheetSettings { sheets: vec![SheetToSet { sheet_id: id(), settings: unfrozen }] });
    }
    Some((first, ops))
}

/// The moves that put the lines in the target's order. Every line the sheet has had, deleted or not, is looked at
/// in the order of `all`, but those the edits taken back made (`made`): the longest run already in the target's order stays (the earliest line that ends a run so
/// long, each line before it the earliest that can be), lines that cannot move (deleted now and in the target) in it
/// whenever they can be, the others that are live now (or undeleted, `undeleted`)
/// go, each run of them after the line, deleted or not, that the target has before it.
fn moves(now: &Axis, then: &Axis, undeleted: &[LineId], made: &HashSet<LineId>) -> Vec<(Vec<LineId>, Option<LineId>)> {
    let undeleted: HashSet<LineId> = undeleted.iter().copied().collect();
    let movable = |l: LineId| now.contains(l) || undeleted.contains(&l);
    // Lines the edits taken back made are not the target's.
    let here = |l: LineId| now.knows(l) && then.knows(l) && !made.contains(&l);
    let order_now: Vec<LineId> = now.all().iter().copied().filter(|&l| here(l)).collect();
    let order_then: Vec<LineId> = then.all().iter().copied().filter(|&l| here(l)).collect();
    if order_now == order_then {
        return Vec::new();
    }
    let place: HashMap<LineId, usize> = order_then.iter().enumerate().map(|(i, &l)| (l, i)).collect();
    let seq: Vec<usize> = order_now.iter().map(|l| place[l]).collect();
    // The heaviest increasing run ending at each: a line that cannot move (deleted now and in the target) weighs more
    // than all the others, so that every one stays where it can; the others weigh one.
    let heavy = seq.len() + 1;
    let weight: Vec<usize> = order_now.iter().map(|&l| if movable(l) { 1 } else { heavy }).collect();
    let mut best_below = vec![0usize; seq.len() + 1];
    let mut score = vec![0usize; seq.len()];
    for (i, &v) in seq.iter().enumerate() {
        // The heaviest run ending on a line placed before `v` (a Fenwick tree of maxima over the target's places).
        let (mut k, mut below) = (v, 0);
        while k > 0 {
            below = below.max(best_below[k]);
            k &= k - 1;
        }
        score[i] = below + weight[i];
        let mut k = v + 1;
        while k <= seq.len() {
            best_below[k] = best_below[k].max(score[i]);
            k += k & k.wrapping_neg();
        }
    }
    let best = score.iter().copied().max().unwrap_or(0);
    let mut stays = vec![false; seq.len()];
    let mut at = (0..seq.len()).find(|&i| score[i] == best);
    while let Some(i) = at {
        stays[i] = true;
        at = (0..i).find(|&j| score[j] + weight[i] == score[i] && seq[j] < seq[i]);
    }
    let staying: HashSet<LineId> = order_now.iter().zip(&stays).filter(|(_, s)| **s).map(|(l, _)| *l).collect();
    let mut out: Vec<(Vec<LineId>, Option<LineId>)> = Vec::new();
    let mut previous: Option<LineId> = None;
    let mut previous_moved = false;
    for &l in &order_then {
        let moved = !staying.contains(&l) && movable(l);
        if moved {
            match out.last_mut() {
                Some((lines, _)) if previous_moved => lines.push(l),
                _ => out.push((vec![l], previous)),
            }
        }
        previous = Some(l);
        previous_moved = moved;
    }
    out
}

/// What a sheet holds, as the target has it (but conditional formats, cell tables and placements taken away): dropdowns
/// set; formats, row heights, column widths, cells; dropdowns taken away; then what the target
/// has that differs now, in the order a sheet made anew has it: groups, conditional formats, merged ranges, named
/// views, cell tables, placements.
fn held_of(w: &Workbook, s: &Sheet, t: &Sheet, was: Option<&Sheet>) -> Vec<Op> {
    let bases = &w.bases;
    let id = || s.id.clone();
    let mut ops = Vec::new();
    // (Conditional formats and placements taken away went before.)
    let set: Vec<_> = changed_objects(&s.conditional_formats, &t.conditional_formats).into_iter().filter(|(_, x)| x.is_some()).collect();
    let placements_set: Vec<_> = changed_objects(&s.placements, &t.placements).into_iter().filter(|(_, x)| x.is_some()).collect();
    let dropdowns = changed_entries(&s.dropdowns, &t.dropdowns);
    let (dropdowns_gone, dropdowns_set): (Vec<_>, Vec<_>) = dropdowns.into_iter().partition(|(_, x)| x.is_none());
    if !dropdowns_set.is_empty() {
        let dropdowns = dropdowns_set
            .into_iter()
            .filter_map(|(dropdown_id, d)| {
                let (_, options, allows_several) = d?;
                Some(DropdownToSet { dropdown_id, options: Some(options.clone()), allows_several: *allows_several })
            })
            .collect();
        ops.push(Op::SetDropdowns { sheet_id: id(), dropdowns });
    }
    // Formats of cells whose lines are live in the target.
    let live = |(r, c): (LineId, LineId)| t.rows.contains(r) && t.columns.contains(c);
    let mut cells: HashSet<(Leaf, (LineId, LineId))> = HashSet::new();
    for (leaf, cell, _) in s.formats.iter().chain(t.formats.iter()) {
        if live(cell) {
            cells.insert((leaf, cell));
        }
    }
    let changed: Vec<(Leaf, (LineId, LineId), serde_json::Value)> = cells
        .into_iter()
        .filter(|&(leaf, cell)| s.formats.value(leaf, cell) != t.formats.value(leaf, cell))
        .map(|(leaf, cell)| (leaf, cell, t.formats.value(leaf, cell)))
        .collect();
    if !changed.is_empty() {
        let formats = formats::blocks(bases, changed.iter().map(|(l, c, v)| (*l, *c, v)))
            .into_iter()
            .map(|(rows, columns, format)| CellsToFormat { rows, columns, format })
            .collect();
        ops.push(Op::SetCellFormats { sheet_id: id(), formats });
    }
    let heights = sizes(bases, &t.rows, &s.row_heights, &t.row_heights);
    if !heights.is_empty() {
        let heights = heights.into_iter().map(|(rows, h)| RowsToSize { rows, height_in_pixels: h }).collect();
        ops.push(Op::SetRowHeights { sheet_id: id(), heights });
    }
    let widths = sizes(bases, &t.columns, &s.column_widths, &t.column_widths);
    if !widths.is_empty() {
        let widths = widths.into_iter().map(|(columns, w)| ColumnsToSize { columns, width_in_pixels: w }).collect();
        ops.push(Op::SetColumnWidths { sheet_id: id(), widths });
    }
    let mut cells: Vec<(LineId, LineId)> = s
        .cells
        .keys()
        .chain(t.cells.keys())
        .copied()
        .filter(|&cell| live(cell) && s.rows.contains(cell.0) && s.columns.contains(cell.1))
        .filter(|cell| s.cells.get(cell).map(|c| &c.input) != t.cells.get(cell).map(|c| &c.input))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if !cells.is_empty() {
        sort_cells(bases, &mut cells);
        let cells = cells
            .into_iter()
            .map(|cell| CellToSet {
                r: bases.text(cell.0),
                c: bases.text(cell.1),
                input: t.cells.get(&cell).map(|c| c.input.clone()),
            })
            .collect();
        ops.push(Op::SetCells { sheet_id: id(), cells, form: CellForm::Auto });
    }
    if !dropdowns_gone.is_empty() {
        let dropdowns = dropdowns_gone
            .into_iter()
            .map(|(dropdown_id, _)| DropdownToSet { dropdown_id, options: None, allows_several: false })
            .collect();
        ops.push(Op::SetDropdowns { sheet_id: id(), dropdowns });
    }
    // What the target has that differs now.
    let group_set = |set: Vec<(String, Option<&Group>)>| -> Vec<GroupToSet> {
        set.into_iter()
            .filter_map(|(group_id, g)| {
                let g = g?;
                Some(GroupToSet {
                    group_id,
                    group: Some(GroupPatch {
                        ends: Some(EndsOfGroup { first: g.ends.first.clone(), last: g.ends.last.clone() }),
                        is_collapsed: Some(g.is_collapsed),
                    }),
                })
            })
            .collect()
    };
    let groups = group_set(changed_objects(&s.row_groups, &t.row_groups));
    if !groups.is_empty() {
        ops.push(Op::SetRowGroups { sheet_id: id(), groups });
    }
    let groups = group_set(changed_objects(&s.column_groups, &t.column_groups));
    if !groups.is_empty() {
        ops.push(Op::SetColumnGroups { sheet_id: id(), groups });
    }
    if !set.is_empty() {
        let conditional_formats = set
            .into_iter()
            .filter_map(|(conditional_format_id, cf)| {
                let cf = cf?;
                Some(ConditionalFormatToSet {
                    conditional_format_id,
                    conditional_format: Some(ConditionalFormatPatch {
                        ranges: Some(cf.ranges.clone()),
                        priority: Some(cf.priority),
                        effect: Some(cf.effect.clone()),
                    }),
                })
            })
            .collect();
        ops.push(Op::SetConditionalFormats { sheet_id: id(), conditional_formats });
    }
    // Merged by the texts of their ids; one that would overlap a range merged already is left, and so is one the sheet
    // had before the take-back began (unmerged first when its cells differ, it is not merged again).
    let had = |r: &crate::workbook::layout::RangeIds| was.is_some_and(|was| was.merged_ranges.contains(r));
    let mut merged: Vec<_> =
        t.merged_ranges.iter().filter(|r| !s.merged_ranges.contains(r) && !had(r)).cloned().collect();
    merged.sort_by_cached_key(range_key);
    let place = |r: &crate::workbook::layout::RangeIds| -> Option<((usize, usize), (usize, usize))> {
        let p = |axis: &Axis, a: &str, b: &str| -> Option<(usize, usize)> {
            let (a, b) = (axis.position(bases.parse(a)?)?, axis.position(bases.parse(b)?)?);
            Some((a.min(b), a.max(b)))
        };
        Some((p(&s.rows, &r.top_left.r, &r.bottom_right.r)?, p(&s.columns, &r.top_left.c, &r.bottom_right.c)?))
    };
    let meet = |a: ((usize, usize), (usize, usize)), b: ((usize, usize), (usize, usize))| {
        a.0 .0 <= b.0 .1 && b.0 .0 <= a.0 .1 && a.1 .0 <= b.1 .1 && b.1 .0 <= a.1 .1
    };
    let mut taken_up: Vec<_> = s.merged_ranges.iter().filter_map(|r| place(r)).collect();
    merged.retain(|r| match place(r) {
        Some(p) if taken_up.iter().any(|&q| meet(p, q)) => false,
        Some(p) => {
            taken_up.push(p);
            true
        }
        None => true,
    });
    if !merged.is_empty() {
        ops.push(Op::MergeCells { sheet_id: id(), ranges: merged });
    }
    let named_views: Vec<NamedViewToSet> = changed_objects(&s.named_views, &t.named_views)
        .into_iter()
        .map(|(named_view_id, v)| NamedViewToSet { named_view_id, named_view: v.cloned() })
        .collect();
    if !named_views.is_empty() {
        ops.push(Op::SetNamedViews { sheet_id: id(), named_views });
    }
    let cell_tables: Vec<CellTableToSet> = changed_objects(&s.cell_tables, &t.cell_tables)
        .into_iter()
        .filter(|(_, table)| table.is_some_and(|table| shown(bases, t, table)))
        .filter_map(|(cell_table_id, table)| Some(CellTableToSet { cell_table_id, cell_table: Some(table?.clone()) }))
        .collect();
    if !cell_tables.is_empty() {
        ops.push(Op::SetCellTables { sheet_id: id(), cell_tables });
    }
    if !placements_set.is_empty() {
        let placements = placements_set
            .into_iter()
            .map(|(placement_id, p)| PlacementToSet { placement_id, placement: p.cloned() })
            .collect();
        ops.push(Op::SetPlacements { sheet_id: id(), placements });
    }
    ops
}

/// Objects of a sheet that differ, by id order: the target's (none: taken away).
fn changed_objects<'a, T: std::fmt::Debug>(
    now: &'a BTreeMap<crate::workbook::layout::IdKey, (String, T)>,
    then: &'a BTreeMap<crate::workbook::layout::IdKey, (String, T)>,
) -> Vec<(String, Option<&'a T>)> {
    let keys: std::collections::BTreeSet<_> = now.keys().chain(then.keys()).collect();
    keys.into_iter()
        .filter_map(|key| {
            let (a, b) = (now.get(key), then.get(key));
            if format!("{:?}", a.map(|x| &x.1)) == format!("{:?}", b.map(|x| &x.1)) {
                return None;
            }
            Some((b.or(a).map(|x| x.0.clone()).unwrap_or_default(), b.map(|x| &x.1)))
        })
        .collect()
}

/// Sizes that differ, of lines live in the target, in its order: runs of ids of one size.
fn sizes(bases: &Bases, axis: &Axis, now: &HashMap<LineId, u32>, then: &HashMap<LineId, u32>) -> Vec<(IdRun, Option<u32>)> {
    let mut out: Vec<(IdRun, Option<u32>)> = Vec::new();
    let mut last: Option<LineId> = None;
    for &l in axis.lines() {
        let (a, b) = (now.get(&l), then.get(&l));
        if a == b {
            last = None;
            continue;
        }
        let size = b.copied();
        match (out.last_mut(), last) {
            (Some((run, s)), Some(prev)) if *s == size && prev.base == l.base && prev.n.checked_add(1) == Some(l.n) => {
                run.count += 1;
            }
            _ => out.push((IdRun { base: bases.name(l.base).to_owned(), first: l.n, count: 1 }, size)),
        }
        last = Some(l);
    }
    out
}

/// The settings of a sheet that differ, as the target has them.
fn settings_of(bases: &Bases, s: &Sheet, t: &Sheet) -> Option<SheetSettings> {
    let mut settings = SheetSettings::default();
    // (Frozen lines unfrozen went before the lines.)
    if s.last_frozen_row != t.last_frozen_row {
        settings.last_frozen_row = Some(t.last_frozen_row.map(|r| bases.text(r)));
    }
    if s.last_frozen_column != t.last_frozen_column {
        settings.last_frozen_column = Some(t.last_frozen_column.map(|c| bases.text(c)));
    }
    if s.are_gridlines_hidden != t.are_gridlines_hidden {
        settings.are_gridlines_hidden = Some(t.are_gridlines_hidden);
    }
    if s.is_hidden != t.is_hidden {
        settings.is_hidden = Some(t.is_hidden);
    }
    if s.interactive != t.interactive {
        settings.interactive = Some(t.interactive.clone());
    }
    let any = settings.last_frozen_row.is_some()
        || settings.last_frozen_column.is_some()
        || settings.are_gridlines_hidden.is_some()
        || settings.is_hidden.is_some()
        || settings.interactive.is_some();
    any.then_some(settings)
}
