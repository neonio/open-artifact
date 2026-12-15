//! The place an edit changed (`placeChanged`): a sheet, and the cells in it (`null`: the sheet as a whole), or none
//! (`null`: the workbook as a whole). The page shows another person's edit there, and goes to its own there.

use serde_json::{json, Value as Json};

use crate::ids::{IdRun, LineId};
use crate::workbook::load::Op;
use crate::workbook::layout::{live_ends, RangeIds};
use crate::workbook::{Sheet, Workbook};

/// A box of positions in a sheet: top, left, bottom, right.
type Box4 = (usize, usize, usize, usize);

#[derive(Clone, Debug, PartialEq)]
pub enum Place {
    Nowhere,
    /// A sheet gone after the edit (one it deleted, or an operation on it): nowhere to show, yet the first place, as a
    /// sheet named first is, ahead of the sheets named after it.
    Gone(String),
    /// A sheet, the cells in it, and the placement that is all the place is, when one is.
    Sheet { sheet_id: String, cells: Option<Box4>, placement: Option<String> },
}

/// A place as it was told when an edit of several was made (each told on the workbook that edit left): its sheet,
/// and the place by ids then. Told again (the step taken back or made again), it is none while its sheet is gone; a
/// sheet gone when told is the sheet, its cells none.
#[derive(Clone, Debug)]
pub struct Told {
    sheet_id: Option<String>,
    json: Json,
    /// The cells' corners by id, and whether they span every row and every column of the sheet then.
    ends: Option<Ends>,
}

/// The corners of a place's cells by id (top, left, bottom, right), and whether they spanned every row and every
/// column of the sheet when told.
#[derive(Clone, Debug)]
struct Ends {
    corners: (LineId, LineId, LineId, LineId),
    every_row: bool,
    every_column: bool,
}

impl Told {
    pub fn of(place: &Place, workbook: &Workbook) -> Told {
        match place {
            Place::Nowhere => Told { sheet_id: None, json: Json::Null, ends: None },
            Place::Gone(sheet_id) => {
                Told { sheet_id: Some(sheet_id.clone()), json: json!({"sheetId": sheet_id, "cells": null}), ends: None }
            }
            Place::Sheet { sheet_id, cells, .. } => {
                // The corners are those the page reads, a connected table's rows as they are shown.
                let shown = workbook.with_tables();
                let ends = cells.and_then(|(t, l, b, r)| {
                    let sheet = &shown.sheets[shown.sheet_index(sheet_id)?];
                    Some(Ends {
                        corners: (sheet.rows.line(t)?, sheet.columns.line(l)?, sheet.rows.line(b)?, sheet.columns.line(r)?),
                        every_row: t == 0 && b + 1 == sheet.rows.len(),
                        every_column: l == 0 && r + 1 == sheet.columns.len(),
                    })
                });
                Told { sheet_id: Some(sheet_id.clone()), json: place.to_json(workbook), ends }
            }
        }
    }

    pub fn nowhere() -> Told {
        Told { sheet_id: None, json: Json::Null, ends: None }
    }

    /// Whether the place's sheet is in the workbook (a place on no sheet is).
    pub fn is_there(&self, workbook: &Workbook) -> bool {
        self.sheet_id.as_ref().is_none_or(|id| workbook.sheet_index(id).is_some())
    }

    /// Whether the place is told among the places changed before: its sheet is there, and it is a place.
    pub fn is_shown(&self, workbook: &Workbook) -> bool {
        self.is_there(workbook) && !self.json.is_null()
    }

    pub fn to_json(&self, workbook: &Workbook) -> Json {
        let Some(sheet) = self.sheet_id.as_ref().and_then(|id| workbook.sheet_index(id)) else {
            return Json::Null;
        };
        let mut place = self.json.clone();
        if let Some(range) = place.get("cells").filter(|cells| !cells.is_null()) {
            let range: RangeIds = serde_json::from_value(range.clone()).expect("a range written by Place");
            let sheet = &workbook.sheets[sheet];
            let mut live = sheet.live_range(&workbook.bases, &range);
            let every = |of: fn(&Ends) -> bool| self.ends.as_ref().is_some_and(of);
            if let Some(range) = &mut live {
                if every(|ends| ends.every_row) {
                    range.top_left.r = workbook.bases.text(sheet.rows.line(0).unwrap());
                    range.bottom_right.r = workbook.bases.text(sheet.rows.line(sheet.rows.len() - 1).unwrap());
                }
                if every(|ends| ends.every_column) {
                    range.top_left.c = workbook.bases.text(sheet.columns.line(0).unwrap());
                    range.bottom_right.c = workbook.bases.text(sheet.columns.line(sheet.columns.len() - 1).unwrap());
                }
            }
            place["cells"] = json!(live);
        }
        place
    }

    /// The place told once all the edits of a request are made: cells that spanned every row (or
    /// every column) span every one there is by then, and others are the rows and columns between their corners
    /// still there, each corner gone snapped toward the other; none left, its cells are none. Rows are read as the page
    /// reads them, a connected table's rows as they are shown.
    pub fn at_the_end(&self, workbook: &Workbook) -> Json {
        let mut json = self.to_json(workbook);
        let (Some(sheet_id), Some(ends)) = (self.sheet_id.as_deref(), &self.ends) else { return json };
        if json.get("cells").is_none_or(Json::is_null) {
            return json;
        }
        let shown = workbook.with_tables();
        let workbook = &*shown;
        let Some(sheet) = workbook.sheet_index(sheet_id).map(|i| &workbook.sheets[i]) else { return json };
        let (top, left, bottom, right) = ends.corners;
        let span = |axis: &crate::ids::Axis, every: bool, a: LineId, b: LineId| match every {
            true => (!axis.is_empty()).then(|| (0, axis.len() - 1)),
            // Each corner is kept where it was (the first one is below the other in an order of the person's own).
            false => Some((axis.snap_toward(a, b)?, axis.snap_toward(b, a)?)),
        };
        let rows = span(&sheet.rows, ends.every_row, top, bottom);
        let columns = span(&sheet.columns, ends.every_column, left, right);
        json["cells"] = match (rows, columns) {
            (Some((t, b)), Some((l, r))) => {
                let id = |row: usize, column: usize| -> Option<Json> {
                    Some(json!({
                        "r": workbook.bases.text(sheet.rows.line(row)?),
                        "c": workbook.bases.text(sheet.columns.line(column)?),
                    }))
                };
                match (id(t, l), id(b, r)) {
                    (Some(top_left), Some(bottom_right)) => json!({"topLeft": top_left, "bottomRight": bottom_right}),
                    _ => Json::Null,
                }
            }
            _ => Json::Null,
        };
        json
    }
}

impl Place {
    pub fn cells(sheet_id: &str, top: usize, left: usize, bottom: usize, right: usize) -> Place {
        Place::Sheet { sheet_id: sheet_id.to_owned(), cells: Some((top, left, bottom, right)), placement: None }
    }

    pub fn sheet(sheet_id: &str) -> Place {
        Place::Sheet { sheet_id: sheet_id.to_owned(), cells: None, placement: None }
    }

    /// The box around these boxes of a sheet (top, bottom, left, right); the sheet when there are none.
    fn around(sheet_id: &str, boxes: impl Iterator<Item = (usize, usize, usize, usize)>) -> Place {
        boxes.map(|(t, b, l, r)| Place::cells(sheet_id, t, l, b, r)).fold(Place::Nowhere, Place::and).or_sheet(sheet_id)
    }

    fn or_sheet(self, sheet_id: &str) -> Place {
        match self {
            Place::Nowhere => Place::sheet(sheet_id),
            place => place,
        }
    }

    /// The place as the page reads it, its corners by id in the workbook as it is (a connected table's rows as they
    /// are shown).
    pub fn to_json(&self, workbook: &Workbook) -> Json {
        let shown = workbook.with_tables();
        let workbook = &*shown;
        match self {
            Place::Nowhere | Place::Gone(_) => Json::Null,
            Place::Sheet { sheet_id, cells, placement } => {
                let cells = cells.and_then(|(t, l, b, r)| {
                    let sheet = &workbook.sheets[workbook.sheet_index(sheet_id)?];
                    let id = |row: usize, column: usize| -> Option<Json> {
                        Some(json!({
                            "r": workbook.bases.text(sheet.rows.line(row)?),
                            "c": workbook.bases.text(sheet.columns.line(column)?),
                        }))
                    };
                    Some(json!({"topLeft": id(t, l)?, "bottomRight": id(b, r)?}))
                });
                let mut out = json!({"sheetId": sheet_id, "cells": cells});
                if let Some(placement) = placement {
                    out["placementId"] = json!(placement);
                }
                out
            }
        }
    }

    /// Both places as one: the box around both in one sheet (no longer one placement's); a sheet as a whole takes in
    /// its cells; of two sheets, the first.
    pub(crate) fn and(self, other: Place) -> Place {
        match (self, other) {
            (Place::Nowhere, p) | (p, Place::Nowhere) => p,
            (first, Place::Gone(_)) | (first @ Place::Gone(_), _) => first,
            (first @ Place::Sheet { .. }, Place::Sheet { sheet_id: b, cells: y, .. }) => {
                let Place::Sheet { sheet_id: a, cells: x, placement } = first else { unreachable!() };
                if a != b {
                    return Place::Sheet { sheet_id: a, cells: x, placement };
                }
                let cells = match (x, y) {
                    (Some(x), Some(y)) => Some((x.0.min(y.0), x.1.min(y.1), x.2.max(y.2), x.3.max(y.3))),
                    _ => None,
                };
                Place::Sheet { sheet_id: a, cells, placement: None }
            }
        }
    }
}

fn lines_of(workbook: &Workbook, runs: &[&IdRun]) -> Vec<LineId> {
    runs.iter()
        .flat_map(|r| (r.first..r.first.saturating_add(r.count)).map(move |n| (r.base.as_str(), n)))
        .filter_map(|(b, n)| Some(LineId { base: workbook.bases.find(b)?, n }))
        .collect()
}

/// The span of positions of these lines (the live ones) on an axis.
fn span(positions: impl Iterator<Item = Option<usize>>) -> Option<(usize, usize)> {
    positions.flatten().fold(None, |s, p| Some(s.map_or((p, p), |(a, b): (usize, usize)| (a.min(p), b.max(p)))))
}

/// Where deleted lines were, among the `left` lines left: each block of lines that were side by side takes as many
/// lines where it was, less the lines deleted before it (past the end, the last line).
fn deleted_span(positions: impl Iterator<Item = usize>, left: usize) -> Option<(usize, usize)> {
    let mut positions: Vec<usize> = positions.collect();
    positions.sort_unstable();
    positions.dedup();
    let last = left.checked_sub(1)?;
    let mut place: Option<(usize, usize)> = None;
    let mut i = 0;
    while i < positions.len() {
        let mut j = i;
        while j + 1 < positions.len() && positions[j + 1] == positions[j] + 1 {
            j += 1;
        }
        let top = positions[i] - i;
        let block = (top, top + (j - i));
        place = Some(place.map_or(block, |(a, b)| (a.min(block.0), b.max(block.1))));
        i = j + 1;
    }
    place.map(|(a, b)| (a.min(last), b.min(last)))
}

fn whole_rows(sheet: &Sheet, rows: (usize, usize), id: &str) -> Place {
    match sheet.columns.len() {
        0 => Place::sheet(id),
        n => Place::cells(id, rows.0, 0, rows.1, n - 1),
    }
}

fn whole_columns(sheet: &Sheet, columns: (usize, usize), id: &str) -> Place {
    match sheet.rows.len() {
        0 => Place::sheet(id),
        n => Place::cells(id, 0, columns.0, n - 1, columns.1),
    }
}

/// Where another person's operations changed the workbook, before and after them. Rows or columns moved are the
/// place, whatever else the operations did. Otherwise an operation on a sheet but none of its cells (its name,
/// settings, place among the sheets, dropdowns or groups) names its place only until another operation on that sheet
/// changes cells there (and so do lines undeleted that the page does not know); such places named one after another
/// are taken together. Conditional formats and groups are the place only when nothing else is: the first sheet they
/// name, the boxes they give there taken together (a sheet as a whole, as when groups have none open, gives none). A
/// sheet inserted or undeleted (one shown) makes the place the sheet first named, as a whole. A sheet gone
/// afterwards, named first, leaves no place.
pub fn of_ops(before: &Workbook, after: &Workbook, ops: &[Op]) -> Place {
    let (before, after) = (before.with_tables(), after.with_tables());
    combine_places(&after, ops, false, |op| of_op(&before, &after, op))
}

/// When a take-back must await the server, the workbook on screen is still the snapshot. A requested deletion
/// points to the gap only if those lines are already deleted there.
pub fn of_unapplied_ops(shown: &Workbook, ops: &[Op]) -> Place {
    let shown = shown.with_tables();
    combine_places(&shown, ops, true, |op| {
        let (id, runs, rows) = match op {
            Op::DeleteRows { sheet_id, rows } => (sheet_id, rows.as_slice(), true),
            Op::DeleteColumns { sheet_id, columns } => (sheet_id, columns.as_slice(), false),
            _ => return of_op(&shown, &shown, op),
        };
        let Some(sheet) = shown.sheet_index(id).map(|i| &shown.sheets[i]) else { return Place::Gone(id.clone()) };
        let axis = if rows { &sheet.rows } else { &sheet.columns };
        let Some(last) = axis.len().checked_sub(1) else { return Place::sheet(id) };
        let mut gaps = std::collections::BTreeMap::new();
        for line in axis.deleted() {
            if runs.iter().any(|r| r.base == shown.bases.name(line.base) && line.n >= r.first && line.n - r.first < r.count) {
                let position = axis.snap_forward(line).unwrap_or(last);
                *gaps.entry(position).or_insert(0usize) += 1;
            }
        }
        let Some((&first, _)) = gaps.first_key_value() else { return Place::sheet(id) };
        let end = gaps.iter().map(|(at, count)| (at + count - 1).min(last)).max().unwrap_or(first);
        if rows { whole_rows(sheet, (first, end), id) } else { whole_columns(sheet, (first, end), id) }
    })
}

fn combine_places(after: &Workbook, ops: &[Op], unapplied: bool, place_of: impl Fn(&Op) -> Place) -> Place {
    let names_only = |op: &Op| {
        matches!(
            op,
            Op::SetSheetNames { .. }
                | Op::SetSheetSettings { .. }
                | Op::MoveSheets { .. }
                | Op::SetDropdowns { .. }
        )
    };
    let weak = is_weak;
    // Where conditional formats, groups, the columns of a connected table and protections are: the place when nothing
    // else is.
    let mut weakly = Place::Nowhere;
    // Lines undeleted that the page does not know (a load forgot them) name their sheet only; lines inserted or
    // deleted there make it the place as a whole.
    let forgot = |op: &Op, here: &Place| {
        *here == Place::Nowhere && matches!(op, Op::UndeleteRows { .. } | Op::UndeleteColumns { .. })
    };
    let forgotten: Vec<&str> =
        ops.iter().filter(|op| !unapplied && forgot(op, &place_of(op))).filter_map(|op| lines_of_sheet(op)).collect();
    let mut place = Place::Nowhere;
    let mut moved = Place::Nowhere;
    let mut is_named_only = false;
    for op in ops {
        let mut here = place_of(op);
        if weak(op) {
            // Groups with none open: their sheet, as a whole.
            if let (Op::SetRowGroups { sheet_id, .. } | Op::SetColumnGroups { sheet_id, .. }, Place::Nowhere) = (op, &here) {
                if after.sheet_index(sheet_id).is_some() {
                    here = Place::sheet(sheet_id);
                }
            }
            weakly = match (weakly, here) {
                (Place::Sheet { sheet_id: a, cells: None, .. }, Place::Sheet { sheet_id: b, cells, .. }) if a == b => {
                    Place::Sheet { sheet_id: a, cells, placement: None }
                }
                (first @ Place::Sheet { .. }, Place::Sheet { sheet_id: b, cells: None, .. })
                    if matches!(&first, Place::Sheet { sheet_id: a, .. } if *a == b) =>
                {
                    first
                }
                (first, here) => first.and(here),
            };
            continue;
        }
        let named = names_only(op) || forgot(op, &here);
        if let Some(sheet_id) = lines_of_sheet(op).filter(|id| forgotten.contains(id) || (unapplied && forgot(op, &here))) {
            here = Place::sheet(sheet_id);
        }
        if matches!(op, Op::MoveRows { .. } | Op::ReorderRows { .. } | Op::MoveColumns { .. }) {
            moved = moved.and(here);
            continue;
        }
        match (&place, op) {
            (Place::Nowhere, _) => {
                is_named_only = named;
                place = here;
            }
            (Place::Sheet { sheet_id, .. }, Op::InsertSheet { sheet_id: new, .. })
            | (Place::Sheet { sheet_id, .. }, Op::UndeleteSheet { sheet_id: new }) => {
                if after.sheet_index(new).is_some() {
                    place = Place::sheet(&sheet_id.clone());
                    is_named_only = false;
                }
            }
            _ if named && is_named_only => place = place.and(here),
            _ if named => {}
            (Place::Sheet { sheet_id: a, .. }, _) if is_named_only => {
                if matches!(&here, Place::Sheet { sheet_id: b, .. } if a == b) {
                    place = here;
                    is_named_only = false;
                }
            }
            _ => place = place.and(here),
        }
    }
    match (moved, place) {
        (Place::Nowhere, Place::Nowhere) => weakly,
        (Place::Nowhere, place) => place,
        (moved, _) => moved,
    }
}

/// Whether an operation's place is the place only when nothing else is: conditional formats, groups, protections.
fn is_weak(op: &Op) -> bool {
    matches!(
        op,
        Op::SetConditionalFormats { .. }
            | Op::SetRowGroups { .. }
            | Op::SetColumnGroups { .. }
            | Op::SetColumnsOfConnectedTable { .. }
            | Op::SetProtections { .. }
    )
}

/// The place of several edits made one after another (each edit's place, and its operations), as the place of one
/// edit's operations is (`of_ops`), each edit taken as one operation: an edit only naming a sheet (its name,
/// settings, place among the sheets, dropdowns), only giving conditional formats, groups, the columns of a connected table or protections, only
/// moving rows or columns, or inserting or undeleting a sheet shown, counts as such an operation does.
pub fn of_edits(after: &Workbook, edits: &[(&Place, &[Op])]) -> Place {
    let names_only = |op: &Op| {
        matches!(op, Op::SetSheetNames { .. } | Op::SetSheetSettings { .. } | Op::MoveSheets { .. } | Op::SetDropdowns { .. })
    };
    let moves = |op: &Op| matches!(op, Op::MoveRows { .. } | Op::ReorderRows { .. } | Op::MoveColumns { .. });
    let shows_sheet = |op: &Op| match op {
        Op::InsertSheet { sheet_id, .. } | Op::UndeleteSheet { sheet_id } => after.sheet_index(sheet_id).is_some(),
        _ => false,
    };
    let (mut place, mut moved, mut weakly, mut is_named_only) = (Place::Nowhere, Place::Nowhere, Place::Nowhere, false);
    for &(here, ops) in edits {
        let here = here.clone();
        if ops.iter().all(is_weak) {
            weakly = weakly.and(here);
            continue;
        }
        if ops.iter().all(moves) {
            moved = moved.and(here);
            continue;
        }
        let named = ops.iter().all(names_only);
        match &place {
            Place::Nowhere => {
                is_named_only = named;
                place = here;
            }
            Place::Sheet { sheet_id, .. } if ops.iter().any(shows_sheet) => {
                place = Place::sheet(&sheet_id.clone());
                is_named_only = false;
            }
            _ if named && is_named_only => place = place.and(here),
            _ if named => {}
            Place::Sheet { sheet_id: a, .. } if is_named_only => {
                if matches!(&here, Place::Sheet { sheet_id: b, .. } if a == b) {
                    place = here;
                    is_named_only = false;
                }
            }
            _ => place = place.and(here),
        }
    }
    match (moved, place) {
        (Place::Nowhere, Place::Nowhere) => weakly,
        (Place::Nowhere, place) => place,
        (moved, _) => moved,
    }
}

/// The sheet whose rows or columns an operation inserts, deletes or undeletes.
fn lines_of_sheet(op: &Op) -> Option<&str> {
    match op {
        Op::InsertRows { sheet_id, .. }
        | Op::InsertColumns { sheet_id, .. }
        | Op::DeleteRows { sheet_id, .. }
        | Op::DeleteColumns { sheet_id, .. }
        | Op::UndeleteRows { sheet_id, .. }
        | Op::UndeleteColumns { sheet_id, .. } => Some(sheet_id),
        _ => None,
    }
}

fn of_op(before: &Workbook, after: &Workbook, op: &Op) -> Place {
    let sheet_after = |id: &str| after.sheet_index(id).map(|i| &after.sheets[i]);
    let line = |id: &str| after.bases.parse(id);
    let sheet_or_gone =
        |id: &str| if after.sheet_index(id).is_some() { Place::sheet(id) } else { Place::Gone(id.to_owned()) };
    match op {
        // Cells, formats and sizes: of the lines left (none when a later operation deleted them all).
        Op::SetCells { sheet_id, cells, .. } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let rows = span(cells.iter().map(|c| line(&c.r).and_then(|l| sheet.rows.position(l))));
            let columns = span(cells.iter().map(|c| line(&c.c).and_then(|l| sheet.columns.position(l))));
            match (rows, columns) {
                (Some(r), Some(c)) => Place::cells(sheet_id, r.0, c.0, r.1, c.1),
                _ => Place::Nowhere,
            }
        }
        Op::SetCellFormats { sheet_id, formats } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let rows: Vec<&IdRun> = formats.iter().flat_map(|f| &f.rows).collect();
            let columns: Vec<&IdRun> = formats.iter().flat_map(|f| &f.columns).collect();
            let rows = span(lines_of(after, &rows).into_iter().map(|l| sheet.rows.position(l)));
            let columns = span(lines_of(after, &columns).into_iter().map(|l| sheet.columns.position(l)));
            match (rows, columns) {
                (Some(r), Some(c)) => Place::cells(sheet_id, r.0, c.0, r.1, c.1),
                _ => Place::Nowhere,
            }
        }
        // Ranges: the cells left of each (a deleted corner taken toward the other one).
        Op::MergeCells { sheet_id, ranges } | Op::UnmergeCells { sheet_id, ranges } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            Place::around(sheet_id, ranges.iter().filter_map(|r| sheet.live_box(&after.bases, r)))
        }
        Op::SetColumnWidths { sheet_id, widths } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let runs: Vec<&IdRun> = widths.iter().map(|w| &w.columns).collect();
            match span(lines_of(after, &runs).into_iter().map(|l| sheet.columns.position(l))) {
                Some(c) => whole_columns(sheet, c, sheet_id),
                None => Place::Nowhere,
            }
        }
        Op::SetRowHeights { sheet_id, heights } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let runs: Vec<&IdRun> = heights.iter().map(|h| &h.rows).collect();
            match span(lines_of(after, &runs).into_iter().map(|l| sheet.rows.position(l))) {
                Some(r) => whole_rows(sheet, r, sheet_id),
                None => Place::Nowhere,
            }
        }
        Op::InsertRows { sheet_id, rows, .. } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            match span(lines_of(after, &[rows]).into_iter().map(|l| sheet.rows.position(l))) {
                Some(r) => whole_rows(sheet, r, sheet_id),
                None => Place::sheet(sheet_id),
            }
        }
        Op::InsertColumns { sheet_id, columns, .. } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            match span(lines_of(after, &[columns]).into_iter().map(|l| sheet.columns.position(l))) {
                Some(c) => whole_columns(sheet, c, sheet_id),
                None => Place::sheet(sheet_id),
            }
        }
        // Lines undeleted that the page does not know (a load forgot them): nowhere of them.
        Op::UndeleteRows { sheet_id, rows } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let runs: Vec<&IdRun> = rows.iter().collect();
            match span(lines_of(after, &runs).into_iter().map(|l| sheet.rows.position(l))) {
                Some(r) => whole_rows(sheet, r, sheet_id),
                None => Place::Nowhere,
            }
        }
        Op::UndeleteColumns { sheet_id, columns } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let runs: Vec<&IdRun> = columns.iter().collect();
            match span(lines_of(after, &runs).into_iter().map(|l| sheet.columns.position(l))) {
                Some(c) => whole_columns(sheet, c, sheet_id),
                None => Place::Nowhere,
            }
        }
        Op::MoveRows { sheet_id, moves } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let runs: Vec<&IdRun> = moves.iter().flat_map(|m| &m.rows).collect();
            match span(lines_of(after, &runs).into_iter().map(|l| sheet.rows.position(l))) {
                Some(r) => whole_rows(sheet, r, sheet_id),
                None => Place::sheet(sheet_id),
            }
        }
        Op::ReorderRows { sheet_id, rows, .. } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let runs: Vec<IdRun> = rows
                .ids
                .iter()
                .flat_map(|b| b.runs.iter().map(|&(first, count)| IdRun { base: b.base.clone(), first, count }))
                .collect();
            match span(lines_of(after, &runs.iter().collect::<Vec<_>>()).into_iter().map(|l| sheet.rows.position(l))) {
                Some(r) => whole_rows(sheet, r, sheet_id),
                None => Place::sheet(sheet_id),
            }
        }
        Op::MoveColumns { sheet_id, moves } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let runs: Vec<&IdRun> = moves.iter().flat_map(|m| &m.columns).collect();
            match span(lines_of(after, &runs).into_iter().map(|l| sheet.columns.position(l))) {
                Some(c) => whole_columns(sheet, c, sheet_id),
                None => Place::sheet(sheet_id),
            }
        }
        // Deleted lines: where each was, among the lines left (past the last one, the last one).
        Op::DeleteRows { sheet_id, rows } => {
            let (Some(old), Some(sheet)) = (before.sheet_index(sheet_id).map(|i| &before.sheets[i]), sheet_after(sheet_id)) else {
                return Place::Gone(sheet_id.to_string());
            };
            let runs: Vec<&IdRun> = rows.iter().collect();
            match deleted_span(lines_of(before, &runs).into_iter().filter_map(|l| old.rows.position(l)), sheet.rows.len()) {
                Some(r) => whole_rows(sheet, r, sheet_id),
                None => Place::sheet(sheet_id),
            }
        }
        Op::DeleteColumns { sheet_id, columns } => {
            let (Some(old), Some(sheet)) = (before.sheet_index(sheet_id).map(|i| &before.sheets[i]), sheet_after(sheet_id)) else {
                return Place::Gone(sheet_id.to_string());
            };
            let runs: Vec<&IdRun> = columns.iter().collect();
            let positions = lines_of(before, &runs).into_iter().filter_map(|l| old.columns.position(l));
            match deleted_span(positions, sheet.columns.len()) {
                Some(c) => whole_columns(sheet, c, sheet_id),
                None => Place::sheet(sheet_id),
            }
        }
        Op::InsertSheet { sheet_id, .. } | Op::UndeleteSheet { sheet_id } => Place::sheet(sheet_id),
        Op::SetSheetNames { names } => names.first().map_or(Place::Nowhere, |n| Place::sheet(&n.sheet_id)),
        // A connected table's call, columns and snapshot: its whole sheet, gone when a later operation deleted it.
        Op::SetConnectedTables { tables } => tables.first().map_or(Place::Nowhere, |t| sheet_or_gone(&t.sheet_id)),
        Op::SetSnapshots { snapshots } => snapshots.first().map_or(Place::Nowhere, |s| sheet_or_gone(&s.sheet_id)),
        Op::SetColumnsOfConnectedTable { sheet_id, .. } => sheet_or_gone(sheet_id),
        // A sheet the op hides is no place; one gone after the edit (a later operation removed it) is gone.
        Op::SetSheetSettings { sheets } => sheets
            .first()
            .filter(|s| s.settings.is_hidden != Some(true))
            .map_or(Place::Nowhere, |s| sheet_or_gone(&s.sheet_id)),
        Op::MoveSheets { moves } => moves
            .first()
            .and_then(|m| m.sheet_ids.first())
            .map_or(Place::Nowhere, |id| Place::sheet(id)),
        // Objects, as they are after the edit (an edit may set only some of what they are): the cells of the ones
        // there, the sheet when there are none.
        Op::SetConditionalFormats { sheet_id, conditional_formats } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let set = conditional_formats.iter().filter_map(|f| sheet.conditional_formats.get(&f.conditional_format_id));
            Place::around(sheet_id, set.flat_map(|(_, f)| &f.ranges).filter_map(|r| sheet.live_box(&after.bases, r)))
        }
        // Groups: the whole rows (or columns) of the ones open; a collapsed group shows none of them (nowhere: see
        // `of_ops`).
        Op::SetRowGroups { sheet_id, groups } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let open = groups.iter().filter_map(|g| sheet.row_groups.get(&g.group_id)).filter(|(_, g)| !g.is_collapsed);
            let spans = open.filter_map(|(_, g)| live_ends(&sheet.rows, line(&g.ends.first)?, line(&g.ends.last)?));
            let columns = sheet.columns.len().checked_sub(1);
            let boxes = spans.filter_map(|(t, b)| Some((t, b, 0, columns?)));
            boxes.map(|(t, b, l, r)| Place::cells(sheet_id, t, l, b, r)).fold(Place::Nowhere, Place::and)
        }
        Op::SetColumnGroups { sheet_id, groups } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let open = groups.iter().filter_map(|g| sheet.column_groups.get(&g.group_id)).filter(|(_, g)| !g.is_collapsed);
            let spans = open.filter_map(|(_, g)| live_ends(&sheet.columns, line(&g.ends.first)?, line(&g.ends.last)?));
            let rows = sheet.rows.len().checked_sub(1);
            let boxes = spans.filter_map(|(l, r)| Some((0, rows?, l, r)));
            boxes.map(|(t, b, l, r)| Place::cells(sheet_id, t, l, b, r)).fold(Place::Nowhere, Place::and)
        }
        // Tables: from the header rows to the footer rows (or the header's last), across their columns; a table whose
        // footer does not start below its header has none.
        Op::SetCellTables { sheet_id, cell_tables } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let ends = |axis: &crate::ids::Axis, a: &str, b: &str| live_ends(axis, line(a)?, line(b)?);
            let boxes = cell_tables.iter().filter_map(|t| sheet.cell_tables.get(&t.cell_table_id)).filter_map(|(_, t)| {
                let header = ends(&sheet.rows, &t.header_rows.first_row, &t.header_rows.last_row)?;
                let columns = ends(&sheet.columns, &t.first_column, &t.last_column)?;
                let bottom = match t.footer_rows.as_ref().and_then(|f| ends(&sheet.rows, &f.first_row, &f.last_row)) {
                    Some(footer) if footer.0 <= header.1 => return None,
                    Some(footer) => footer.1,
                    None => header.1,
                };
                Some((header.0, bottom, columns.0, columns.1))
            });
            Place::around(sheet_id, boxes)
        }
        // Placements: the cell at the corner of each (a deleted line taken as the next one, or the last); one
        // placement alone is named.
        Op::SetPlacements { sheet_id, placements } => {
            let Some(sheet) = sheet_after(sheet_id) else { return Place::Gone(sheet_id.to_string()) };
            let at = |axis: &crate::ids::Axis, id: &str| {
                let line = line(id)?;
                axis.snap_forward(line).or_else(|| axis.knows(line).then(|| axis.len().checked_sub(1)).flatten())
            };
            placements
                .iter()
                .filter_map(|p| Some((&p.placement_id, &sheet.placements.get(&p.placement_id)?.1)))
                .filter_map(|(id, p)| {
                    let (row, column) = (at(&sheet.rows, &p.top_left.r)?, at(&sheet.columns, &p.top_left.c)?);
                    let cells = Some((row, column, row, column));
                    Some(Place::Sheet { sheet_id: sheet_id.clone(), cells, placement: Some(id.clone()) })
                })
                .fold(Place::Nowhere, Place::and)
                .or_sheet(sheet_id)
        }
        Op::SetDropdowns { sheet_id, .. } | Op::SetNamedViews { sheet_id, .. } => Place::sheet(sheet_id),
        Op::SetProtections { sheet_id, .. } => Place::sheet(sheet_id),
        Op::DeleteSheet { sheet_id, .. } if after.sheet_index(sheet_id).is_none() => Place::Gone(sheet_id.clone()),
        Op::DeleteSheet { .. }
        | Op::SetViews { .. }
        | Op::Reseed { .. }
        | Op::SetTimeZone { .. }
        | Op::AdoptTimeZone { .. }
        | Op::SetLocale { .. } => Place::Nowhere,
        Op::SetNamedRanges { .. } => Place::Nowhere,
    }
}
