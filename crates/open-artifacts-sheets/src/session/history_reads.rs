//! The server's reads of a workbook's history, on a direct session at the newest revision (the server's history
//! session: every edit kept applied with `apply`, in order).
//!
//! - `editsThatRestore {revision, edits}` takes back every edit since a revision (restoring it), `editsThatUndo
//!   {revisions, edits}` the edits of the revisions picked (in revision order, whatever order they are given in).
//!   The edits are the whole log, as recorded (`{v, base, ops}`, one for each revision from 1):
//!   the engine applies them in order on a workbook of its own and keeps the reverse of each. An edit not readable as
//!   recorded refuses as `replay` does (`unreadableEdit`, `formatVersionNoLongerTaken`, `unknownFormatVersion`,
//!   `formatVersionDoesNotFitOperations`), one that does not apply with its refusal; a revision not in the log, 0 or
//!   picked twice: `unknownRevision`. Restoring the revision now, or undoing no revision, is no edits.
//!   - All since: an edit and the next that takes it back exactly (its operations the other's reverse) cancel out, an
//!     undo and its redo nested inside another pair too; what is left is taken back as it is, whatever changed since
//!     (a reverse that does not apply, or leaves groups that do not nest: `reverseNotAccepted`).
//!   - Undo: each edit is taken back as `undo {ops, reverse}` would, last first: what its operations did must still
//!     be so (`changedSince`, looked at for the whole edit as the page's undo does), and its reverse one
//!     (`notAReverse`).
//!   - The answer is not the reverses but the operations that take the workbook now to the one they
//!     leave, found by comparing the two (`history_reads/diff.rs`), as the edits the page then queues
//!     (`queueEditsThatTakeBack`), built on the revision now, cut into edits of at most 64 operations and 120 KiB.
//!     One that names an id not well formed, does not apply, or leaves a workbook without a sheet, a sheet without a
//!     row or a column (unless it had none before, or was not there), or two sheets of one name:
//!     `reverseNotAccepted`. Over 512 edits to queue: `tooMuchToTakeBack`.
//! - `historyOfACell {sheetId, cell, edits}` and `historyOfARow {sheetId, r, edits}`: the edits (all of them, as
//!   recorded) that changed what a cell holds, or a cell of the row (in a column not deleted), newest first, with what
//!   it held after (nothing when emptied), at most 50 (`areEarlierLeftOut` when there are more). The edits are read
//!   from the newest back, only as far as the 51st change: what an edit set is set by its operations alone (the
//!   reverses are not read). They must be one an edit for each revision, readable as recorded, and the newest that
//!   sets a cell must set what it holds now (and a cell no edit sets must hold nothing): `historyDoesNotMatch`
//!   otherwise.

pub(super) mod diff;

use std::collections::BTreeMap;
use hashbrown::HashMap;

use serde::Deserialize;
use serde_json::{json, Value as Json};

use super::history::{self, NotTaken};
use crate::ids::LineId;
use crate::workbook::layout::CellIds;
use crate::workbook::load::Op;
use crate::workbook::{version, Cell, Input, Sheet, Workbook};

/// The most operations an edit to queue holds.
const OPS_IN_AN_EDIT: usize = 64;
/// The most bytes of operations an edit to queue holds.
const BYTES_IN_AN_EDIT: usize = 120 * 1024;
/// The most edits a take-back queues.
const EDITS_TO_QUEUE: usize = 512;
/// The most changes a history tells.
const CHANGES_TOLD: usize = 50;

/// An edit of the log: its operations, and the reverse applying them answered.
#[derive(Clone, Debug)]
pub struct Kept {
    pub ops: Vec<Op>,
    pub reverse: Vec<Op>,
}

/// Which edits a take-back takes back.
pub enum Taking {
    /// Every edit since a revision: the workbook as it was then.
    AllSince,
    /// The edits picked.
    Undo,
}

fn refused(refusal: &str) -> String {
    json!({"kind": "refused", "refusal": refusal}).to_string()
}

fn size(ops: &[Op]) -> usize {
    serde_json::to_string(ops).map_or(usize::MAX, |s| s.len())
}

/// Whether a workbook is one the edits taken back (from `before`) may leave: a sheet at least, each with a row and a
/// column (unless it had none before, or was not there), and no two sheets of one name, whatever its case.
fn is_whole(before: &Workbook, workbook: &Workbook) -> bool {
    let mut names = hashbrown::HashSet::new();
    let has_lines = |s: &Sheet| s.rows.len() > 0 && s.columns.len() > 0;
    let had_lines = |s: &Sheet| before.sheet_index(&s.id).is_some_and(|i| has_lines(&before.sheets[i]));
    !workbook.sheets.is_empty()
        && workbook.sheets.iter().all(|s| (has_lines(s) || !had_lines(s)) && names.insert(s.name.to_lowercase()))
}

/// What a take-back of the log takes back: every edit since a revision, or the edits of some revisions.
pub enum Asked {
    Restore(u64),
    Undo(Vec<u64>),
}

/// `editsThatRestore` and `editsThatUndo`: the log applied in order on a workbook of its own, each edit kept with its
/// reverse, then the edits asked for taken back.
pub fn edits_that_take_back_of_log(log: &[Json], asked: Asked) -> String {
    let mut recorded = Vec::with_capacity(log.len());
    for edit in log {
        match history::replayed(edit) {
            Ok(ops) => recorded.push(ops),
            Err(refusal) => return refused(refusal),
        }
    }
    let n = recorded.len() as u64;
    let picked: Vec<usize> = match &asked {
        Asked::Restore(revision) if *revision == 0 || *revision > n => return refused("unknownRevision"),
        Asked::Restore(revision) => (*revision as usize..recorded.len()).collect(),
        Asked::Undo(revisions) => {
            let mut sorted = revisions.clone();
            sorted.sort_unstable();
            sorted.dedup();
            if sorted.len() != revisions.len() || sorted.iter().any(|&r| r == 0 || r > n) {
                return refused("unknownRevision");
            }
            sorted.into_iter().map(|r| r as usize - 1).collect()
        }
    };
    let mut workbook = Workbook::default();
    let mut kept = Vec::with_capacity(recorded.len());
    // A restore takes the workbook to the one the log leaves at the revision.
    let mut at_revision = None;
    for ops in recorded {
        match workbook.apply(&ops) {
            Ok(reverse) => kept.push(Kept { ops, reverse }),
            Err(refusal) => return json!({"kind": "refused", "refusal": refusal}).to_string(),
        }
        if matches!(asked, Asked::Restore(revision) if revision == kept.len() as u64) {
            at_revision = Some(workbook.clone());
        }
    }
    workbook.revision = n;
    if picked.is_empty() {
        return json!({"kind": "editsThatTakeBack", "edits": []}).to_string();
    }
    let edits: Vec<Kept> = picked.into_iter().map(|k| kept[k].clone()).collect();
    let taking = match asked {
        Asked::Restore(_) => Taking::AllSince,
        Asked::Undo(_) => Taking::Undo,
    };
    let target = at_revision.map(|mut target| {
        // The ids of its lines read as they do now: what was interned since is only added.
        target.bases = workbook.bases.clone();
        target
    });
    edits_that_take_back(&workbook, &edits, taking, target)
}

/// The edits that take back `edits` (`editsThatRestore`, `editsThatUndo`), as answered.
pub fn edits_that_take_back(workbook: &Workbook, edits: &[Kept], taking: Taking, target: Option<Workbook>) -> String {
    let mut after = workbook.clone();
    match taking {
        Taking::AllSince if target.is_some() => after = target.unwrap_or_default(),
        Taking::AllSince => {
            let mut left: Vec<&Kept> = Vec::new();
            for edit in edits {
                // The edits it takes back exactly: its operations the reverses of the last ones left, last first.
                let mut reverses: Vec<Op> = Vec::new();
                let mut cancelled = 0;
                for (k, before) in left.iter().rev().enumerate() {
                    reverses.extend(before.reverse.iter().cloned());
                    if reverses.len() > edit.ops.len() {
                        break;
                    }
                    if reverses.len() == edit.ops.len() && super::same_ops(&edit.ops, &reverses) {
                        cancelled = k + 1;
                        break;
                    }
                }
                if cancelled > 0 {
                    left.truncate(left.len() - cancelled);
                } else {
                    left.push(edit);
                }
            }
            for edit in left.iter().rev() {
                if edit.ops.is_empty() || edit.reverse.is_empty() {
                    continue;
                }
                let sets_groups = |op: &Op| matches!(op, Op::SetRowGroups { .. } | Op::SetColumnGroups { .. });
                let before = edit.reverse.iter().any(sets_groups).then(|| after.clone());
                if after.apply(&edit.reverse).is_err() {
                    return refused("reverseNotAccepted");
                }
                let nest = before.is_none_or(|before| history::groups_still_nest(&before, &after, &edit.reverse));
                if !nest {
                    return refused("reverseNotAccepted");
                }
            }
        }
        Taking::Undo => {
            // What was done changed since, or a reverse is none, before an edit that cannot be queued.
            for edit in edits.iter().rev() {
                // What the edit did, all of it looked at before any is taken back.
                if !history::edit_holds(&after, &edit.ops) {
                    return refused("changedSince");
                }
                // The browser's zone adopted stays: the reverse paired with adopting it is left out. (A sheet removed
                // is put back by every operation that makes it again: no reverse is paired then.)
                let paired = edit.ops.len() == edit.reverse.len();
                let reverses = edit.reverse.iter().enumerate().filter(|(k, _)| {
                    !paired || !matches!(edit.ops[edit.ops.len() - 1 - k], Op::AdoptTimeZone { .. })
                });
                for (_, reverse) in reverses {
                    match history::put_back(&mut after, std::slice::from_ref(reverse)) {
                        Ok(_) => {}
                        Err(NotTaken::NotAReverse) => return refused("notAReverse"),
                        Err(_) => return refused("changedSince"),
                    }
                }
            }
        }
    }
    // What takes the workbook to the one the edits taken back leave, found by comparing the two.
    let taken_ops: Vec<&[Op]> = edits.iter().map(|e| e.ops.as_slice()).collect();
    if let Some(diffed) = diff::take_back(workbook, &after, &taken_ops) {
        if !diffed.iter().all(|ops| super::new_ids::are_well_formed(ops)) {
            return refused("reverseNotAccepted");
        }
        // Each edit must leave the workbook whole once the ones before it are applied, its groups nesting as they did.
        let mut state = workbook.clone();
        for ops in &diffed {
            let before = state.clone();
            if state.apply_in_place(ops).is_err()
                || !is_whole(workbook, &state)
                || !history::all_groups_still_nest(&before, &state)
            {
                return refused("reverseNotAccepted");
            }
        }
        let mut queued: Vec<Vec<Op>> = Vec::new();
        for ops in diffed {
            let mut part: Vec<Op> = Vec::new();
            let mut bytes = 0;
            for op in ops {
                let b = size(std::slice::from_ref(&op));
                if !part.is_empty() && (part.len() + 1 > OPS_IN_AN_EDIT || bytes + b > BYTES_IN_AN_EDIT) {
                    queued.push(std::mem::take(&mut part));
                    bytes = 0;
                }
                bytes += b;
                part.push(op);
            }
            if !part.is_empty() {
                queued.push(part);
            }
        }
        if queued.len() > EDITS_TO_QUEUE {
            return refused("tooMuchToTakeBack");
        }
        let edits: Vec<Json> = (workbook.revision..)
            .zip(queued)
            .map(|(base, ops)| json!({"v": version::of_ops(&ops), "base": base, "ops": ops}))
            .collect();
        return json!({"kind": "editsThatTakeBack", "edits": edits}).to_string();
    }
    // What cannot be taken there is not taken back.
    refused("reverseNotAccepted")
}

/// What a history is of: a cell, or a row.
pub enum Of {
    Cell(CellIds),
    Row(String),
}

/// The operations of an edit as recorded, when readable: its version one the session reads and the one they are
/// written in. Other fields than the version, the revision built on and the operations are not looked at.
fn recorded_ops(edit: &Json) -> Option<Vec<Op>> {
    #[derive(Deserialize)]
    struct Recorded {
        v: u32,
        #[allow(dead_code)]
        base: u64,
        ops: Vec<Op>,
    }
    let Recorded { v, ops, .. } = Recorded::deserialize(edit).ok()?;
    let readable =
        v >= version::OLDEST && version::is_known(v) && !ops.is_empty() && ops.iter().all(Op::is_well_formed);
    (readable && version::of_ops(&ops) == v).then_some(ops)
}

/// A cell watched: what it holds now, and the oldest edit read that sets it, with what it set (the cell after it),
/// whose change is not known until an older one is read, or the start.
struct Watched {
    column: LineId,
    now: Option<Input>,
    later: Option<(usize, Option<Input>)>,
}

/// The history of a cell or a row (`historyOfACell`, `historyOfARow`), as answered.
pub fn history_of(workbook: &Workbook, sheet_id: &str, of: Of, edits: &[Json]) -> String {
    let Some(s) = workbook.sheet_index(sheet_id) else { return refused("unknownSheet") };
    let (sheet, bases) = (&workbook.sheets[s], &workbook.bases);
    let r = match &of {
        Of::Cell(cell) => &cell.r,
        Of::Row(r) => r,
    };
    let Some(row) = bases.parse(r).filter(|&l| sheet.rows.position(l).is_some()) else { return refused("unknownRow") };
    let columns: Vec<LineId> = match &of {
        Of::Cell(cell) => match bases.parse(&cell.c).filter(|&l| sheet.columns.position(l).is_some()) {
            Some(column) => vec![column],
            None => return refused("unknownColumn"),
        },
        Of::Row(_) => (0..sheet.columns.len()).filter_map(|p| sheet.columns.line(p)).collect(),
    };
    if edits.len() as u64 != workbook.revision {
        return refused("historyDoesNotMatch");
    }
    let held = |column: LineId| sheet.cells.get(&(row, column)).map(|cell| cell.input.clone());
    let mut watched: Vec<Watched> =
        columns.iter().map(|&column| Watched { column, now: held(column), later: None }).collect();
    let at: HashMap<LineId, usize> = columns.iter().enumerate().map(|(i, &c)| (c, i)).collect();
    // Edits read whose change is not known yet (by how many cells), and the changes known, by edit.
    let mut unknown: BTreeMap<usize, usize> = BTreeMap::new();
    let mut changes: BTreeMap<usize, Vec<(usize, Option<Input>)>> = BTreeMap::new();
    let mut is_cut = false;
    for k in (0..edits.len()).rev() {
        let Some(ops) = recorded_ops(&edits[k]) else { return refused("historyDoesNotMatch") };
        // What the edit leaves in the cells watched: the last it sets them to.
        let mut set: BTreeMap<usize, Option<Input>> = BTreeMap::new();
        for op in &ops {
            let Op::SetCells { sheet_id: id, cells, .. } = op else { continue };
            if id != sheet_id {
                continue;
            }
            for cell in cells {
                if bases.parse(&cell.r) != Some(row) {
                    continue;
                }
                if let Some(&i) = bases.parse(&cell.c).and_then(|c| at.get(&c)) {
                    set.insert(i, cell.input.clone());
                }
            }
        }
        for (i, value) in set {
            let cell = &mut watched[i];
            match cell.later.take() {
                // The newest edit that sets the cell sets what it holds now.
                None if value != cell.now => return refused("historyDoesNotMatch"),
                None => {}
                Some((j, after)) => {
                    if after != value {
                        changes.entry(j).or_default().push((i, after));
                    }
                    if let Some(n) = unknown.get_mut(&j) {
                        *n -= 1;
                        if *n == 0 {
                            unknown.remove(&j);
                        }
                    }
                }
            }
            cell.later = Some((k, value));
            *unknown.entry(k).or_default() += 1;
        }
        // The newest changes are known once every edit after the oldest of them is.
        let known = match unknown.keys().next_back() {
            Some(&newest) => changes.range(newest + 1..).count(),
            None => changes.len(),
        };
        if known > CHANGES_TOLD {
            is_cut = true;
            break;
        }
    }
    if !is_cut {
        for (i, cell) in watched.iter().enumerate() {
            match &cell.later {
                Some((j, after)) if after.is_some() => changes.entry(*j).or_default().push((i, after.clone())),
                Some(_) => {}
                None if cell.now.is_some() => return refused("historyDoesNotMatch"),
                None => {}
            }
        }
    }
    let locale = crate::locale::find(&workbook.locale).unwrap_or_else(crate::locale::en_us);
    let content = |column: LineId, input: &Option<Input>| -> Option<Json> {
        let cell = Cell::new(input.clone()?);
        serde_json::to_value(workbook.cell_contents(s, (row, column), &cell, locale, false)).ok()
    };
    let are_earlier_left_out = is_cut || changes.len() > CHANGES_TOLD;
    let changes: Vec<Json> = changes
        .into_iter()
        .rev()
        .take(CHANGES_TOLD)
        .map(|(j, mut cells)| {
            cells.sort_by_key(|(i, _)| *i);
            let revision = j as u64 + 1;
            match &of {
                Of::Cell(_) => {
                    let (i, input) = &cells[0];
                    match content(watched[*i].column, input) {
                        Some(content) => json!({"revision": revision, "content": content}),
                        None => json!({"revision": revision}),
                    }
                }
                Of::Row(_) => {
                    let cells: Vec<Json> = cells
                        .iter()
                        .map(|(i, input)| {
                            let column = watched[*i].column;
                            match content(column, input) {
                                Some(content) => json!({"c": bases.text(column), "content": content}),
                                None => json!({"c": bases.text(column)}),
                            }
                        })
                        .collect();
                    json!({"revision": revision, "cells": cells})
                }
            }
        })
        .collect();
    let kind = match of {
        Of::Cell(_) => "historyOfACell",
        Of::Row(_) => "historyOfARow",
    };
    json!({"kind": kind, "changes": changes, "areEarlierLeftOut": are_earlier_left_out}).to_string()
}
