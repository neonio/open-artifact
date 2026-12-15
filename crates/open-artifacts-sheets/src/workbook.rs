//! A workbook: its sheets, each with its rows and columns (by id) and its cells.
//!
//! Everything that changes a workbook is an operation (`workbook/load.rs`): the page loads a workbook as the list
//! of operations that made it, and every edit is more operations.

pub mod connected;
pub mod formats;
pub mod grid;
pub mod layout;
pub mod load;
pub mod named_ranges;
pub mod objects;
pub mod protections;
pub mod rebuild;
pub mod reorder;
pub mod rich;
pub(crate) mod snapshot;
pub mod version;

use std::collections::BTreeMap;
use hashbrown::HashMap;
use std::rc::Rc;

use serde::{Deserialize, Serialize};

use crate::calculate::{Outcome, SpillOutcome};
use crate::formula::{self, column_letters, sheet_name_text, Expr, ParseError, Reference, StoredFormula};
use crate::ids::{Axis, Bases, LineId};
use crate::value::{CellError, Value};

/// What a cell holds, as typed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Input {
    Number { value: f64 },
    Text { value: String },
    Boolean { value: bool },
    Formula { formula: StoredFormula },
    /// An option of a dropdown: the cell reads as the option's label now, or as this one when the option is gone.
    #[serde(rename_all = "camelCase")]
    DropdownOption { option_id: String, label: String },
    /// Several options of a dropdown that allows several (format 58): the cell reads as their labels now (as
    /// held, for one gone), in the order of the sheet's dropdowns, joined by `, `.
    DropdownOptions { options: Vec<objects::PickedOption> },
    /// A person (`workbook/rich.rs`): the cell reads as their label.
    #[serde(rename_all = "camelCase")]
    User { user_id: String, label: String },
    /// Several people: the cell reads as their labels, joined by `, `.
    Users { users: Vec<rich::Person> },
    /// Text with looks: the cell reads as its text.
    RichText { paragraphs: Vec<rich::Paragraph> },
}

impl Input {
    /// The text a person, people or text with looks read as (`None` for the other inputs).
    pub fn reads_as_text(&self) -> Option<String> {
        match self {
            Input::User { label, .. } => Some(label.clone()),
            Input::Users { users } => Some(rich::labels(users)),
            Input::RichText { paragraphs } => Some(rich::plain_text(paragraphs)),
            _ => None,
        }
    }
}

/// A cell: its input, and its formula read once.
#[derive(Clone, Debug)]
pub struct Cell {
    pub input: Input,
    pub parsed: Option<Rc<Result<Expr, ParseError>>>,
}

impl Cell {
    /// A cell holding the input: a formula read once, and lines of lists at the levels a cell keeps them.
    pub fn new(mut input: Input) -> Cell {
        if let Input::RichText { paragraphs } = &mut input {
            rich::kept_levels(paragraphs);
        }
        let parsed = match &input {
            Input::Formula { formula } => Some(Rc::new(formula::parse(&formula.text_between_references))),
            _ => None,
        };
        Cell { input, parsed }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Sheet {
    pub id: String,
    pub name: String,
    pub rows: Axis,
    pub columns: Axis,
    pub cells: HashMap<(LineId, LineId), Cell>,
    pub formats: formats::CellFormats,
    pub merged_ranges: Vec<layout::RangeIds>,
    pub column_widths: HashMap<LineId, u32>,
    pub row_heights: HashMap<LineId, u32>,
    pub last_frozen_row: Option<LineId>,
    pub last_frozen_column: Option<LineId>,
    pub are_gridlines_hidden: bool,
    /// Whether the sheet is hidden (`isHidden`, format 50): its tab is not shown.
    pub is_hidden: bool,
    pub row_groups: BTreeMap<layout::IdKey, (String, layout::Group)>,
    pub column_groups: BTreeMap<layout::IdKey, (String, layout::Group)>,
    /// The sheet's dropdowns by id: the id as written, the options, and whether a cell may hold several of them.
    pub dropdowns: BTreeMap<layout::IdKey, (String, Vec<objects::DropdownOption>, bool)>,
    pub conditional_formats: BTreeMap<layout::IdKey, (String, objects::ConditionalFormat)>,
    pub cell_tables: BTreeMap<layout::IdKey, (String, objects::CellTable)>,
    pub named_views: BTreeMap<layout::IdKey, (String, objects::NamedView)>,
    pub placements: BTreeMap<layout::IdKey, (String, objects::Placement)>,
    pub interactive: Option<String>,
    /// The sheet's connected table (`connected.rs`): its call, its columns and its snapshot.
    pub connected: connected::OfSheet,
    /// What of the sheet is protected, and who may still edit it (`setProtections`, format 52).
    pub protections: BTreeMap<layout::IdKey, (String, protections::Protection)>,
}

impl Sheet {
    pub fn shown_views(&self) -> impl Iterator<Item = &str> {
        self.placements.values().map(|(_, p)| p.shows.view_id()).chain(self.interactive.as_deref())
    }
}

#[derive(Clone, Debug)]
pub struct Workbook {
    pub revision: u64,
    pub bases: Bases,
    /// The sheets not deleted, in order.
    pub sheets: Vec<Sheet>,
    /// The deleted sheets, kept whole so that undeleting one brings it back as it was.
    pub deleted_sheets: Vec<Sheet>,
    /// Every sheet's id, deleted or not, in order: a deleted sheet keeps its place.
    pub sheet_order: Vec<String>,
    /// What the last calculation worked out, by sheet id and cell.
    pub outcomes: HashMap<(String, LineId, LineId), Outcome>,
    /// Whether the outcomes are out of date.
    pub needs_calculation: bool,
    /// `NOW()` as the last calculation read it (none: no clock reading counted).
    pub calculated_at: Option<f64>,
    /// The workbook's time zone, when it has one, by the name it was given.
    pub time_zone: Option<String>,
    /// The workbook's locale.
    pub locale: String,
    /// What random numbers are drawn from.
    pub seed: u32,
    pub views: BTreeMap<layout::IdKey, (String, objects::View)>,
    /// The table files held for the snapshots of connected tables, by what holds them (`connected.rs`).
    pub table_files: HashMap<connected::FileKey, connected::Holding>,
    pub named_ranges: BTreeMap<layout::IdKey, (String, named_ranges::NamedRange)>,
}

impl Default for Workbook {
    fn default() -> Workbook {
        Workbook {
            revision: 0,
            bases: Bases::default(),
            sheets: Vec::new(),
            deleted_sheets: Vec::new(),
            sheet_order: Vec::new(),
            outcomes: HashMap::new(),
            needs_calculation: false,
            calculated_at: None,
            time_zone: None,
            locale: DEFAULT_LOCALE.to_owned(),
            seed: 0,
            views: BTreeMap::new(),
            table_files: HashMap::new(),
            named_ranges: BTreeMap::new(),
        }
    }
}

pub const DEFAULT_LOCALE: &str = "en-US";

/// The room a cell's shown General number takes, as `readWorkbook` tells it: 11 characters (`0.520833333`,
/// `1.23457E+11`), as a cell fits one (`lines/fit.rs`).
const ROOM_OF_A_SHOWN_NUMBER: crate::number_format::Room = crate::number_format::Room::InACell { most_characters: 11 };

/// What a locale changes in how numbers are read and written, as `readWorkbook` tells it: each of its signs, sizes of
/// groups and pattern of a time of day that is not en-US's (`None`: not a locale known).
pub fn locale_facts(tag: &str) -> Option<Vec<(&'static str, &'static str)>> {
    let locale = crate::locale::find(tag)?;
    let en_us = crate::locale::en_us();
    let mut facts = Vec::new();
    if locale.decimal_sign != en_us.decimal_sign {
        facts.push(("decimalSign", locale.decimal_sign.name()));
    }
    if locale.group_sign != en_us.group_sign {
        facts.push(("groupSign", locale.group_sign.name()));
    }
    if locale.sizes_of_groups != en_us.sizes_of_groups {
        facts.push(("sizesOfGroups", locale.sizes_of_groups.name()));
    }
    if locale.pattern_of_a_time_of_day != en_us.pattern_of_a_time_of_day {
        facts.push(("patternOfATimeOfDay", locale.pattern_of_a_time_of_day));
    }
    Some(facts)
}

/// A time zone's name as it is kept (another name of a zone is the zone's), when the zone is known.
pub fn time_zone_named(name: &str) -> Option<String> {
    crate::time_zone::named(name).map(str::to_owned)
}

/// A cell of a sheet, by the sheet's id, as `outcomes` is keyed but without a copy of the id: hashed as the key is.
#[derive(Hash)]
pub(crate) struct OutcomeAt<'a>(&'a str, LineId, LineId);

impl hashbrown::Equivalent<(String, LineId, LineId)> for OutcomeAt<'_> {
    fn equivalent(&self, (sheet_id, r, c): &(String, LineId, LineId)) -> bool {
        self.0 == sheet_id && self.1 == *r && self.2 == *c
    }
}

impl Workbook {
    /// What the last calculation worked out in a cell.
    pub fn outcome(&self, sheet_id: &str, r: LineId, c: LineId) -> Option<&Outcome> {
        self.outcomes.get(&OutcomeAt(sheet_id, r, c))
    }

    pub fn sheet_index(&self, sheet_id: &str) -> Option<usize> {
        self.sheets.iter().position(|s| s.id == sheet_id)
    }

    /// A view as it is read: of the cells an interactive saved, only those whose row and column are there, on its
    /// input's sheet (none when that sheet is not); deleted lines that come back bring theirs back.
    pub fn view_as_read(&self, view: &objects::View) -> objects::View {
        let mut view = view.clone();
        for element in &mut view.elements {
            let objects::ViewElement::Interactive { inputs, writes, .. } = element else { continue };
            for write in writes {
                let Some(input) = inputs.iter().find(|input| input.name == write.input) else { continue };
                let sheet = self.sheet_index(&input.range.sheet_id).map(|s| &self.sheets[s]);
                write.saved.retain(|cell| {
                    sheet.is_some_and(|sheet| {
                        let line = |id: &str| self.bases.parse(id);
                        line(&cell.r).is_some_and(|r| sheet.rows.contains(r)) && line(&cell.c).is_some_and(|c| sheet.columns.contains(c))
                    })
                });
            }
        }
        view
    }

    /// A formula's text as it reads now: its references written from where their rows and columns are, with the
    /// sheet's name when they are on another sheet.
    pub fn formula_text(&self, sheet: usize, formula: &StoredFormula) -> String {
        // A named range whose name a LET or a LAMBDA gives a value to there is written as its cells, every end fixed.
        let shadowed = crate::typing::formula::names::shadowed(self, formula, None);
        let mut out = String::new();
        for (i, piece) in formula.text_between_references.iter().enumerate() {
            out.push_str(piece);
            if let Some(reference) = formula.references.get(i) {
                let cells = match reference {
                    Reference::NamedRange { named_range_id } if shadowed.contains(&i) => {
                        self.named_range(named_range_id).map(|range| range.cells.as_fixed_reference())
                    }
                    _ => None,
                };
                out.push_str(&self.reference_text(sheet, cells.as_ref().unwrap_or(reference)));
            }
        }
        out
    }

    fn reference_text(&self, from_sheet: usize, reference: &Reference) -> String {
        self.reference_text_moved(from_sheet, reference, 0)
    }

    /// A reference's text as `reference_text` writes it, its rows not fixed moved `delta` rows (past the sheet's
    /// end, as they would be written).
    pub(crate) fn reference_text_moved(&self, from_sheet: usize, reference: &Reference, delta: i64) -> String {
        if let Some(text) = self.table_reference_text(reference) {
            return text;
        }
        // A named range is written by its name as it is now, its cells there or not; removed, `#REF!`.
        if let Reference::NamedRange { named_range_id } = reference {
            return match self.named_range(named_range_id) {
                Some(range) => range.name.clone(),
                None => CellError::Reference.text().to_owned(),
            };
        }
        let Some(at) = self.locate(reference) else {
            return CellError::Reference.text().to_owned();
        };
        let sheet = &self.sheets[at.sheet];
        let prefix = if at.sheet == from_sheet { String::new() } else { format!("{}!", sheet_name_text(&sheet.name)) };
        let row = |(p, absolute): End| {
            format!("{}{}", if absolute { "$" } else { "" }, p as i64 + 1 + if absolute { 0 } else { delta })
        };
        let column = |(p, absolute): End| format!("{}{}", if absolute { "$" } else { "" }, column_letters(p));
        let text = match reference {
            Reference::Cell { .. } => format!("{}{}", column(at.left), row(at.top)),
            Reference::Range { .. } => format!("{}{}:{}{}", column(at.left), row(at.top), column(at.right), row(at.bottom)),
            Reference::Columns { top, .. } => {
                let top = if top.is_some() { row(at.top) } else { String::new() };
                format!("{}{}:{}", column(at.left), top, column(at.right))
            }
            Reference::Rows { left, .. } => {
                let left = if left.is_some() { column(at.left) } else { String::new() };
                format!("{}{}:{}", left, row(at.top), row(at.bottom))
            }
            Reference::TableColumn { .. } | Reference::TablePart { .. } => unreachable!("written above"),
            Reference::NamedRange { .. } => unreachable!("written by name above"),
        };
        format!("{prefix}{text}")
    }

    /// A reference to a connected table as it is written (`Customers[Id]`, `Customers[[#All],[Id]:[Name]]`), its
    /// table's name and its columns' as they are now; `#REF!` when its sheet is no connected table now or a column
    /// of it is gone. `None` for a reference of another kind.
    fn table_reference_text(&self, reference: &Reference) -> Option<String> {
        use formula::TableRows;
        let (sheet_id, columns, rows) = match reference {
            Reference::TableColumn { sheet_id, c, has_its_heading } => {
                (sheet_id, Some((c, c)), has_its_heading.then_some(TableRows::HeadingAndRecords))
            }
            Reference::TablePart { sheet_id, columns, rows } => {
                (sheet_id, columns.as_ref().map(|c| (&c.left, &c.right)), (*rows != TableRows::Records).then_some(*rows))
            }
            _ => return None,
        };
        let gone = || Some(CellError::Reference.text().to_owned());
        let Some(sheet) = self.sheet_index(sheet_id).map(|s| &self.sheets[s]).filter(|s| s.connected.table.is_some()) else {
            return gone();
        };
        let name = |line: LineId| Some(connected::column_name_text(&sheet.connected.columns.get(&line)?.name));
        // A column named must be there; the ends of a part give way, each toward the other, like a range's.
        let ends = |left: &str, right: &str| -> Option<(LineId, LineId)> {
            let (l, r) = (self.bases.parse(left)?, self.bases.parse(right)?);
            if matches!(reference, Reference::TableColumn { .. }) {
                return sheet.columns.contains(l).then_some((l, l));
            }
            let axis = &sheet.columns;
            Some((axis.line(axis.snap_toward(l, r)?)?, axis.line(axis.snap_toward(r, l)?)?))
        };
        let rows = rows.map(|rows| match rows {
            TableRows::Heading => "#Headers",
            TableRows::Records => "#Data",
            TableRows::HeadingAndRecords => "#All",
        });
        let table = connected::table_name_text(&sheet.name);
        Some(match (columns, rows) {
            (None, None) => table,
            (None, Some(rows)) => format!("{table}[{rows}]"),
            (Some((left, right)), rows) => {
                let Some((left, right)) = ends(left, right) else { return gone() };
                let (Some(l), Some(r)) = (name(left), name(right)) else { return gone() };
                let columns = match left == right {
                    true if rows.is_none() => return Some(format!("{table}[{l}]")),
                    true => format!("[{l}]"),
                    false => format!("[{l}]:[{r}]"),
                };
                match rows {
                    None => format!("{table}[{columns}]"),
                    Some(rows) => format!("{table}[[{rows}],{columns}]"),
                }
            }
        })
    }

    /// Where a reference's cells are now. Its ends follow their rows and columns by id; an end whose row or column
    /// is deleted gives way to the nearest one left toward the other end (a cell has none to give way to), and the
    /// ends of each axis are put in order, each keeping its `$`. `None` when the reference has lost all its cells,
    /// or its sheet. A named range's cells are found so (none once it is removed).
    pub fn locate(&self, reference: &Reference) -> Option<Located> {
        if let Reference::NamedRange { named_range_id } = reference {
            return self.locate(&self.named_range(named_range_id)?.cells.as_reference());
        }
        let s = self.sheet_index(reference.sheet_id())?;
        let sheet = &self.sheets[s];
        let line = |id: &str| self.bases.parse(id);
        // Both ends on one axis, each snapped toward the other, in order.
        let ends = |axis: &Axis, a: (&str, bool), b: (&str, bool)| -> Option<(End, End)> {
            let (la, lb) = (line(a.0)?, line(b.0)?);
            let (pa, pb) = (axis.snap_toward(la, lb)?, axis.snap_toward(lb, la)?);
            Some(if pb < pa { ((pb, b.1), (pa, a.1)) } else { ((pa, a.1), (pb, b.1)) })
        };
        let whole = |axis: &Axis| -> Option<(End, End)> { Some(((0, false), (axis.len().checked_sub(1)?, false))) };
        let ((top, bottom), (left, right)) = match reference {
            Reference::Cell { cell, .. } => (
                ends(&sheet.rows, (&cell.r, cell.is_row_absolute), (&cell.r, cell.is_row_absolute))?,
                ends(&sheet.columns, (&cell.c, cell.is_column_absolute), (&cell.c, cell.is_column_absolute))?,
            ),
            Reference::Range { top_left: a, bottom_right: b, .. } => (
                ends(&sheet.rows, (&a.r, a.is_row_absolute), (&b.r, b.is_row_absolute))?,
                ends(&sheet.columns, (&a.c, a.is_column_absolute), (&b.c, b.is_column_absolute))?,
            ),
            Reference::Columns { left, right, top, .. } => {
                let rows = match top {
                    Some(t) => {
                        let p = sheet.rows.snap_forward(line(&t.r)?)?;
                        ((p, t.is_row_absolute), whole(&sheet.rows)?.1)
                    }
                    None => whole(&sheet.rows)?,
                };
                (rows, ends(&sheet.columns, (&left.c, left.is_column_absolute), (&right.c, right.is_column_absolute))?)
            }
            Reference::Rows { top, bottom, left, .. } => {
                let columns = match left {
                    Some(l) => {
                        let p = sheet.columns.snap_forward(line(&l.c)?)?;
                        ((p, l.is_column_absolute), whole(&sheet.columns)?.1)
                    }
                    None => whole(&sheet.columns)?,
                };
                (ends(&sheet.rows, (&top.r, top.is_row_absolute), (&bottom.r, bottom.is_row_absolute))?, columns)
            }
            // A connected table's rows are its sheet's: the heading first, then the records.
            Reference::TableColumn { .. } | Reference::TablePart { .. } => {
                sheet.connected.table.as_ref()?;
                let (columns, rows) = match reference {
                    Reference::TableColumn { c, has_its_heading, .. } => {
                        let rows = if *has_its_heading { formula::TableRows::HeadingAndRecords } else { formula::TableRows::Records };
                        (Some((c, c)), rows)
                    }
                    Reference::TablePart { columns, rows, .. } => (columns.as_ref().map(|c| (&c.left, &c.right)), *rows),
                    _ => unreachable!(),
                };
                let last = sheet.rows.len().checked_sub(1)?;
                let rows = match rows {
                    formula::TableRows::Heading => ((0, false), (0, false)),
                    formula::TableRows::Records if last == 0 => return None,
                    formula::TableRows::Records => ((1, false), (last, false)),
                    formula::TableRows::HeadingAndRecords => ((0, false), (last, false)),
                };
                // A column of it must be there; the ends of a part give way like a range's.
                let columns = match columns {
                    None => whole(&sheet.columns)?,
                    Some((c, _)) if matches!(reference, Reference::TableColumn { .. }) => {
                        let p = sheet.columns.position(line(c)?)?;
                        ((p, false), (p, false))
                    }
                    Some((left, right)) => ends(&sheet.columns, (left, false), (right, false))?,
                };
                (rows, columns)
            }
            Reference::NamedRange { .. } => unreachable!("found through its cells above"),
        };
        Some(Located { sheet: s, top, bottom, left, right })
    }

    /// Puts the sheets not deleted in the order of `sheet_order`.
    pub fn order_sheets(&mut self) {
        let index: HashMap<&str, usize> = self.sheet_order.iter().enumerate().map(|(i, id)| (id.as_str(), i)).collect();
        let mut sheets = std::mem::take(&mut self.sheets);
        sheets.sort_by_key(|s| index.get(s.id.as_str()).copied().unwrap_or(usize::MAX));
        self.sheets = sheets;
    }

    /// The workbook as `readWorkbook` answers it.
    pub fn contents(&self) -> serde_json::Value {
        serde_json::to_value(self.contents_written()).expect("contents serialize")
    }

    /// The workbook as `readWorkbook` answers it, to be written out: its cells are written as they are, not made into
    /// JSON first.
    pub fn contents_written(&self) -> Contents {
        self.contents_for_transport(false)
    }

    pub(crate) fn contents_for_transport(&self, packed: bool) -> Contents {
        use serde_json::{json, Map, Value};
        let bases = &self.bases;
        let locale = crate::locale::find(&self.locale).unwrap_or_else(crate::locale::en_us);
        let mut sheets = Vec::with_capacity(self.sheets.len());
        for (index, sheet) in self.sheets.iter().enumerate() {
            let (cells, spilled) = self.cells_for_transport(index, locale, |_, _| true, packed);
            let mut out = Map::new();
            let mut put = |key: &str, v: Value| {
                out.insert(key.to_owned(), v);
            };
            put("sheetId", json!(sheet.id));
            put("name", json!(sheet.name));
            put("rows", json!(sheet.rows.runs(bases)));
            put("columns", json!(sheet.columns.runs(bases)));
            if let Some(view) = &sheet.interactive {
                put("interactive", json!(view));
            }
            let mut list = |key: &str, items: Vec<Value>| {
                if !items.is_empty() {
                    put(key, Value::Array(items));
                }
            };
            list("mergedRanges", layout::merged_contents(bases, sheet));
            list("columnWidths", layout::sizes_contents(bases, &sheet.columns, &sheet.column_widths, "columns", "widthInPixels"));
            list("rowHeights", layout::sizes_contents(bases, &sheet.rows, &sheet.row_heights, "rows", "heightInPixels"));
            let live = sheet.formats.iter().filter(|(_, (r, c), _)| sheet.rows.contains(*r) && sheet.columns.contains(*c));
            let formats = formats::blocks(bases, live)
                .into_iter()
                .map(|(rows, columns, format)| json!({"rows": rows, "columns": columns, "format": format}))
                .collect();
            list("cellFormats", formats);
            list("dropdowns", objects::dropdowns_contents(sheet));
            drop(list);
            if let Some(row) = sheet.last_frozen_row.filter(|r| sheet.rows.contains(*r)) {
                put("lastFrozenRow", json!(bases.text(row)));
            }
            if let Some(column) = sheet.last_frozen_column.filter(|c| sheet.columns.contains(*c)) {
                put("lastFrozenColumn", json!(bases.text(column)));
            }
            if sheet.are_gridlines_hidden {
                put("areGridlinesHidden", json!(true));
            }
            if sheet.is_hidden {
                put("isHidden", json!(true));
            }
            let mut list = |key: &str, items: Vec<Value>| {
                if !items.is_empty() {
                    put(key, Value::Array(items));
                }
            };
            list("rowGroups", layout::groups_contents(bases, &sheet.rows, &sheet.row_groups));
            list("columnGroups", layout::groups_contents(bases, &sheet.columns, &sheet.column_groups));
            list("conditionalFormats", objects::conditional_formats_contents(bases, sheet));
            list("placements", objects::placements_contents(bases, sheet));
            list("cellTables", objects::cell_tables_contents(bases, sheet));
            list("namedViews", sheet.named_views_contents(bases));
            list("protections", protections::contents(bases, sheet));
            drop(list);
            // A connected table comes after everything else the sheet has.
            if let Some(table) = self.connected_table_contents(sheet) {
                put("connectedTable", table);
            }
            let head = std::mem::take(&mut out);
            if !spilled.is_empty() {
                out.insert("spilledCells".into(), Value::Array(spilled));
            }
            sheets.push(SheetContents { head, cells, tail: out });
        }
        let mut head = Map::new();
        head.insert("kind".into(), json!("workbookContents"));
        head.insert("revision".into(), json!(self.revision));
        let mut out = Map::new();
        if let Some(tz) = &self.time_zone {
            out.insert("timeZone".into(), json!(time_zone_named(tz).unwrap_or_else(|| tz.clone())));
        }
        if self.locale != DEFAULT_LOCALE {
            out.insert("locale".into(), json!(self.locale));
            for (key, value) in locale_facts(&self.locale).unwrap_or_default() {
                out.insert(key.into(), json!(value));
            }
        }
        // A view placed only on deleted sheets goes with them (it is still there to set, and comes back with them);
        // one placed nowhere stays.
        fn placed(sheets: &[Sheet]) -> hashbrown::HashSet<&str> {
            sheets.iter().flat_map(Sheet::shown_views).collect()
        }
        let (live, deleted) = (placed(&self.sheets), placed(&self.deleted_sheets));
        let views: Vec<Value> = self
            .views
            .values()
            .filter(|(id, _)| live.contains(id.as_str()) || !deleted.contains(id.as_str()))
            .map(|(id, view)| json!({"viewId": id, "view": self.view_as_read(view)}))
            .collect();
        if !views.is_empty() {
            out.insert("views".into(), Value::Array(views));
        }
        if !self.named_ranges.is_empty() {
            out.insert("namedRanges".into(), Value::Array(self.named_ranges_written()));
        }
        Contents { head, sheets, tail: out }
    }

    /// A cell's contents as `readWorkbook` and `readCells` tell them (`index` is the sheet's). Without what its formula
    /// came to (`outcome` false), it is an input the cell held, as a cell's history tells it.
    pub fn cell_contents(
        &self,
        index: usize,
        (r, c): (LineId, LineId),
        cell: &Cell,
        locale: &crate::locale::Locale,
        outcome: bool,
    ) -> CellContents {
        let sheet = &self.sheets[index];
        let mut contents = CellContents::new(self.bases.text(r), self.bases.text(c), cell.input.clone());
        let outcome = self.outcome(&sheet.id, r, c).filter(|_| outcome);
        match &cell.input {
            Input::Formula { formula } => {
                contents.formula_text = Some(match sheet.connected.columns.get(&c).and_then(connected::Column::formula)
                    .filter(|_| sheet.connected.table.is_some() && sheet.rows.line(1) == Some(r)) {
                    Some(source) => connected::formulas::text(self, index, source),
                    None => {
                        let text = self.formula_text(index, formula);
                        match crate::locale::find(&self.locale) {
                            Some(locale) => crate::formula_text::in_locale(&text, locale),
                            None => text,
                        }
                    }
                });
                if let Some(outcome) = outcome {
                    contents.value = Some(ValueContents::of(&outcome.value));
                    contents.links_to = outcome.links_to.as_deref().map(str::to_owned);
                    contents.spill = outcome.spill.as_ref().map(|s| self.spill_contents(sheet, s));
                }
                let expr = cell.parsed.as_deref().and_then(|p| p.as_ref().ok());
                contents.draws_random_numbers = expr.is_some_and(|e| {
                    crate::calculate::calls(e, "RAND") || crate::calculate::calls(e, "RANDBETWEEN")
                });
            }
            Input::Number { value } => {
                let pattern = sheet.formats.value(formats::Leaf::NumberFormat, (r, c));
                let pattern = pattern["pattern"].as_str().unwrap_or("General");
                contents.number_is_edited_as = crate::edited::number_is_edited_as(*value, pattern, locale);
            }
            Input::Text { value } => {
                contents.text_is_edited_after_the_mark = crate::edited::text_is_edited_after_the_mark(value, locale);
            }
            Input::DropdownOption { option_id, label } => {
                let option = sheet.dropdown_option(option_id);
                let label = option.map_or(label, |o| &o.label);
                // Out of a dropdown, an option is edited as its label's text is.
                contents.text_is_edited_after_the_mark = !crate::edited::has_a_dropdown(sheet, (r, c))
                    && crate::edited::text_is_edited_after_the_mark(label, locale);
                contents.value = Some(ValueContents::Text(label.clone()));
                contents.dropdown_option = option.cloned();
            }
            // Several options read as their labels joined, and are told in the dropdown's order.
            Input::DropdownOptions { options } => {
                let picked = sheet.picked_in_order(options);
                let text = sheet.picked_text(options);
                contents.text_is_edited_after_the_mark = !crate::edited::has_a_dropdown(sheet, (r, c))
                    && crate::edited::text_is_edited_after_the_mark(&text, locale);
                contents.value = Some(ValueContents::Text(text));
                contents.dropdown_options = Some(picked.iter().filter_map(|p| p.option.cloned()).collect());
            }
            // People and text with looks are edited as their text is, after a `'` when it would read otherwise.
            Input::User { .. } | Input::Users { .. } | Input::RichText { .. } => {
                let text = cell.input.reads_as_text();
                contents.text_is_edited_after_the_mark =
                    text.as_deref().is_some_and(|t| crate::edited::text_is_edited_after_the_mark(t, locale));
                contents.value = text.map(ValueContents::Text);
                if let Input::RichText { paragraphs } = &cell.input {
                    contents.numbers_of_list_lines = rich::numbers_of_lines(paragraphs);
                }
            }
            Input::Boolean { .. } => {}
        }
        // A formula's input held once is shown as nothing it came to.
        if outcome.is_some() || !matches!(cell.input, Input::Formula { .. }) {
            contents.shown = self.shown_in(sheet, (r, c), cell, locale);
        }
        // A formula's number without a number format of its own shows as what it reads brings.
        let own = sheet.formats.get(formats::Leaf::NumberFormat, (r, c)).is_some();
        if let (Some(outcome), false) = (outcome, own) {
            if let (Some(brought), Value::Number(_)) = (&outcome.brought, &outcome.value) {
                let room = crate::number_format::Room::AsText;
                contents.shown = crate::shown::shown(&outcome.value, Some(&brought.pattern), room, locale).ok();
                let pattern = brought.pattern.to_string();
                contents.number_format_brought = Some(BroughtContents { kind: brought.kind.name(), pattern });
            }
        }
        contents
    }

    /// How a cell with a number format shows its number or text (worked out, for a formula); `None` without one.
    pub fn shown_in(&self, sheet: &Sheet, at: (LineId, LineId), cell: &Cell, locale: &crate::locale::Locale) -> Option<crate::shown::ShownValue> {
        let pattern = sheet.formats.get(formats::Leaf::NumberFormat, at)?.get("pattern")?.as_str()?;
        let value = match &cell.input {
            Input::Number { value } => Value::Number(*value),
            Input::Text { value } => Value::Text(value.as_str().into()),
            Input::Formula { .. } => self.outcome(&sheet.id, at.0, at.1)?.value.clone(),
            // An option shows its label, as a text.
            Input::DropdownOption { option_id, label } => {
                Value::Text(sheet.dropdown_option(option_id).map_or(label, |o| &o.label).as_str().into())
            }
            Input::DropdownOptions { options } => Value::Text(sheet.picked_text(options).as_str().into()),
            // People and text with looks show their text.
            input => Value::Text(input.reads_as_text()?.as_str().into()),
        };
        if !matches!(value, Value::Number(_) | Value::Text(_)) {
            return None;
        }
        // A text is told as shown only through a section for texts (`@`, `0;0;0;"x"`): else it shows as it is.
        let reads = crate::number_format::NumberFormat::parse(pattern);
        if matches!(value, Value::Text(_)) && !reads.is_ok_and(|format| format.shows_texts()) {
            return None;
        }
        crate::shown::shown(&value, Some(pattern), ROOM_OF_A_SHOWN_NUMBER, locale).ok()
    }

    /// Connected records are ordinary cell values in packed reads. Other spills retain their origin in the JSON.
    pub(crate) fn cells_for_transport(
        &self, index: usize, locale: &crate::locale::Locale, selected: impl Fn(usize, usize) -> bool, packed: bool,
    ) -> (Vec<CellContents>, Vec<serde_json::Value>) {
        let sheet = &self.sheets[index];
        let mut cells: Vec<_> = sheet.cells.iter().filter_map(|(&at, cell)| {
            let position = (sheet.rows.position(at.0)?, sheet.columns.position(at.1)?);
            selected(position.0, position.1).then(|| (position, self.cell_contents(index, at, cell, locale, true)))
        }).collect();
        let mut spilled = Vec::new();
        for (position, record) in self.spilled_values(index, locale, selected) {
            if packed && sheet.connected.table.is_some() {
                cells.push((position, record.into_record_cell()));
            } else {
                spilled.push(serde_json::json!(record));
            }
        }
        cells.sort_unstable_by_key(|(at, _)| *at);
        let placed = |((_, c), mut cell): ((usize, usize), CellContents)| {
            cell.column_position = c;
            cell
        };
        (cells.into_iter().map(placed).collect(), spilled)
    }

    /// The empty cells the arrays of a sheet fill, by their places (row, column) in order: the formula each comes
    /// from and what it comes to, shown in the cell's own number format, else in the one its number brings.
    pub fn spilled_cells(&self, index: usize, locale: &crate::locale::Locale) -> Vec<((usize, usize), serde_json::Value)> {
        self.spilled_cells_where(index, locale, |_, _| true)
    }

    pub(crate) fn spilled_cells_where(
        &self,
        index: usize,
        locale: &crate::locale::Locale,
        selected: impl Fn(usize, usize) -> bool,
    ) -> Vec<((usize, usize), serde_json::Value)> {
        self.spilled_values(index, locale, selected).into_iter().map(|(at, cell)| (at, serde_json::json!(cell))).collect()
    }

    fn spilled_values(
        &self, index: usize, locale: &crate::locale::Locale, selected: impl Fn(usize, usize) -> bool,
    ) -> Vec<((usize, usize), SpilledCell)> {
        let sheet = &self.sheets[index];
        let mut out = Vec::new();
        for ((id, r, c), outcome) in &self.outcomes {
            let Some(SpillOutcome::Fills { array, formats, .. }) = (*id == sheet.id).then_some(outcome.spill.as_ref()).flatten()
            else {
                continue;
            };
            let (Some(top), Some(left)) = (sheet.rows.position(*r), sheet.columns.position(*c)) else { continue };
            let from = PlaceContents { r: self.bases.text(*r), c: self.bases.text(*c) };
            for ((i, j), value) in array.entries().filter(|(position, _)| *position != (0, 0)) {
                let (row, column) = (top + i, left + j);
                if !selected(row, column) {
                    continue;
                }
                let (Some(rl), Some(cl)) = (sheet.rows.line(row), sheet.columns.line(column)) else { continue };
                if sheet.cells.contains_key(&(rl, cl)) {
                    continue;
                }
                let mut cell = SpilledCell {
                    r: self.bases.text(rl), c: self.bases.text(cl), from: from.clone(), value: ValueContents::of(value),
                    shown: None, number_format_brought: None,
                };
                let room = crate::number_format::Room::AsText;
                let own = sheet.formats.get(formats::Leaf::NumberFormat, (rl, cl));
                if let Some(pattern) = own.and_then(|f| f.get("pattern")?.as_str()) {
                    // A text is shown in a number format only through a section for texts.
                    let reads = crate::number_format::NumberFormat::parse(pattern);
                    let shows = match value {
                        Value::Number(_) => true,
                        Value::Text(_) => reads.is_ok_and(|format| format.shows_texts()),
                        _ => false,
                    };
                    if let Some(shown) = shows.then(|| crate::shown::shown(value, Some(pattern), room, locale).ok()).flatten() {
                        cell.shown = Some(shown);
                    }
                } else if let (Value::Number(_), Some(brought)) =
                    (value, formats.as_ref().and_then(|f| f.get(array.columns(), (i, j))))
                {
                    if let Ok(shown) = crate::shown::shown(value, Some(&brought.pattern), room, locale) {
                        cell.shown = Some(shown);
                    }
                    let brought = BroughtContents { kind: brought.kind.name(), pattern: brought.pattern.to_string() };
                    cell.number_format_brought = Some(brought);
                }
                out.push(((row, column), cell));
            }
        }
        out.sort_by_key(|(at, _)| *at);
        out
    }

    pub(crate) fn spill_contents(&self, sheet: &Sheet, spill: &SpillOutcome) -> SpillContents {
        let cell = |(r, c): (usize, usize)| PlaceContents {
            r: sheet.rows.line(r).map(|l| self.bases.text(l)).unwrap_or_default(),
            c: sheet.columns.line(c).map(|l| self.bases.text(l)).unwrap_or_default(),
        };
        match spill {
            SpillOutcome::Fills { to, .. } => SpillContents::Fills { to: cell(*to) },
            SpillOutcome::Blocked { by, would_fill_to } => SpillContents::Blocked {
                by: match by {
                    crate::calculate::BlockedBy::FilledCell(p) => BlockedContents::FilledCell { cell: cell(*p) },
                    crate::calculate::BlockedBy::EarlierFormula(p) => BlockedContents::EarlierFormula { cell: cell(*p) },
                    crate::calculate::BlockedBy::EndOfSheet(_) => BlockedContents::EndOfSheet,
                },
                would_fill_to: cell(*would_fill_to),
            },
        }
    }
}

/// A position on an axis, and whether the reference fixes it (`$`).
pub type End = (usize, bool);

/// Where a reference's cells are now (`Workbook::locate`).
#[derive(Clone, Copy, Debug)]
pub struct Located {
    pub sheet: usize,
    pub top: End,
    pub bottom: End,
    pub left: End,
    pub right: End,
}

/// The workbook as `readWorkbook` answers it: what comes before its sheets, the sheets, and what comes after.
pub struct Contents {
    head: serde_json::Map<String, serde_json::Value>,
    pub sheets: Vec<SheetContents>,
    tail: serde_json::Map<String, serde_json::Value>,
}

/// A sheet as `readWorkbook` answers it: what comes before its cells, the cells, and what comes after.
pub struct SheetContents {
    pub head: serde_json::Map<String, serde_json::Value>,
    pub cells: Vec<CellContents>,
    pub tail: serde_json::Map<String, serde_json::Value>,
}

impl Contents {
    pub(crate) fn pack(self, mut blocks_for: impl FnMut(Vec<CellContents>) -> Vec<usize>) -> serde_json::Value {
        use serde_json::{json, Value};
        let Contents { mut head, sheets, mut tail } = self;
        head.insert("kind".into(), json!("workbookContentsWithCellsPacked"));
        let sheets = sheets.into_iter().map(|sheet| {
            let SheetContents { mut head, cells, mut tail } = sheet;
            head.insert("cells".into(), json!(blocks_for(cells)));
            head.append(&mut tail);
            Value::Object(head)
        }).collect();
        head.insert("sheets".into(), Value::Array(sheets));
        head.append(&mut tail);
        Value::Object(head)
    }
}

/// An object written as `head`, then one more key, then `tail`.
fn serialize_around<S: serde::Serializer, T: Serialize>(
    serializer: S,
    head: &serde_json::Map<String, serde_json::Value>,
    (key, value): (&str, &T),
    tail: &serde_json::Map<String, serde_json::Value>,
) -> Result<S::Ok, S::Error> {
    use serde::ser::SerializeMap;
    let mut map = serializer.serialize_map(Some(head.len() + 1 + tail.len()))?;
    for (k, v) in head {
        map.serialize_entry(k, v)?;
    }
    map.serialize_entry(key, value)?;
    for (k, v) in tail {
        map.serialize_entry(k, v)?;
    }
    map.end()
}

impl Serialize for Contents {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serialize_around(serializer, &self.head, ("sheets", &self.sheets), &self.tail)
    }
}

impl Serialize for SheetContents {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serialize_around(serializer, &self.head, ("cells", &self.cells), &self.tail)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CellContents {
    pub r: String,
    pub c: String,
    pub input: Input,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula_text: Option<String>,
    /// How the page writes the number to be edited, where it needs telling (`edited.rs`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number_is_edited_as: Option<String>,
    /// The text is written after a `'` to be edited.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub text_is_edited_after_the_mark: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<ValueContents>,
    /// The number of each line of text with looks, when one of its lines is of a numbered list (none for the others).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub numbers_of_list_lines: Option<Vec<Option<u32>>>,
    /// The option a cell of a dropdown holds (told before how it shows).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dropdown_option: Option<objects::DropdownOption>,
    /// The options a cell holds when it holds several, in the dropdown's order.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dropdown_options: Option<Vec<objects::DropdownOption>>,
    /// How the cell shows its number or text, when it has a number format (or its formula brings one).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shown: Option<crate::shown::ShownValue>,
    /// The number format a formula's number brings from what it reads, when its cell has none of its own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number_format_brought: Option<BroughtContents>,
    /// The link a formula's value is (a HYPERLINK's).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub links_to: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spill: Option<SpillContents>,
    /// The formula calls RAND or RANDBETWEEN.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub draws_random_numbers: bool,
    /// The place of the cell's column in its sheet, as packed blocks number columns (not written).
    #[serde(skip)]
    pub column_position: usize,
}

impl CellContents {
    fn new(r: String, c: String, input: Input) -> Self {
        Self {
            r,
            c,
            input,
            formula_text: None,
            number_is_edited_as: None,
            text_is_edited_after_the_mark: false,
            value: None,
            numbers_of_list_lines: None,
            shown: None,
            number_format_brought: None,
            links_to: None,
            spill: None,
            draws_random_numbers: false,
            column_position: 0,
            dropdown_option: None,
            dropdown_options: None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SpilledCell {
    r: String,
    c: String,
    from: PlaceContents,
    value: ValueContents,
    #[serde(skip_serializing_if = "Option::is_none")]
    shown: Option<crate::shown::ShownValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    number_format_brought: Option<BroughtContents>,
}

impl SpilledCell {
    fn into_record_cell(self) -> CellContents {
        // Packed errors use a formula cell whose editable text is just an equals sign.
        let mut cell = match self.value {
            ValueContents::Number(value) => CellContents::new(self.r, self.c, Input::Number { value }),
            ValueContents::Text(value) => CellContents::new(self.r, self.c, Input::Text { value }),
            ValueContents::Boolean(value) => CellContents::new(self.r, self.c, Input::Boolean { value }),
            ValueContents::Error(error) => {
                let formula = StoredFormula { text_between_references: vec!["=".into()], references: Vec::new() };
                let mut cell = CellContents::new(self.r, self.c, Input::Formula { formula });
                cell.formula_text = Some("=".into());
                cell.value = Some(ValueContents::Error(error));
                cell
            }
        };
        cell.shown = self.shown;
        cell.number_format_brought = self.number_format_brought;
        cell
    }
}

/// A number format brought, as the page reads it.
#[derive(Serialize)]
pub struct BroughtContents {
    pub kind: &'static str,
    pub pattern: String,
}

/// A worked-out value as the page reads it.
#[derive(Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum ValueContents {
    Number(f64),
    Text(String),
    Boolean(bool),
    Error(CellError),
}

impl ValueContents {
    pub fn of(v: &Value) -> ValueContents {
        match v {
            Value::Blank => ValueContents::Number(0.0),
            Value::Number(n) => ValueContents::Number(*n),
            Value::Text(s) => ValueContents::Text(s.to_string()),
            Value::Boolean(b) => ValueContents::Boolean(*b),
            Value::Error(e) => ValueContents::Error(*e),
        }
    }
}

#[derive(Clone, Serialize)]
pub struct PlaceContents {
    pub r: String,
    pub c: String,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SpillContents {
    Fills {
        to: PlaceContents,
    },
    #[serde(rename_all = "camelCase")]
    Blocked {
        by: BlockedContents,
        would_fill_to: PlaceContents,
    },
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BlockedContents {
    FilledCell { cell: PlaceContents },
    EarlierFormula { cell: PlaceContents },
    EndOfSheet,
}
