//! A sheet's conditional formats as the file's (`<conditionalFormatting>`, after the merged cells), each its own,
//! the first to apply first (smallest priority, then id) and numbered from 1 on each sheet. What a rule gives is one
//! of the file's differential formats (`<dxf>` in `styles.xml`), each listed once over all the sheets, in the order
//! rules first give it.
//!
//! A rule's cells are its ranges where they are now, top to bottom, then left to right (then by their bottom row and
//! right column); a range with no cell left is dropped. Its formulas name the cells relative to the top left of the
//! first range: the cell tested as itself (`B2`), a column of the same row fixed (`$D2`).
//!
//! A format with one test of the cell itself is written as Excel's own rule when there is one: blanks
//! (`LEN(TRIM(B2))=0`), errors, duplicates, the largest and smallest (`top10`), the four kinds of text test, a text
//! equal or not to another (`cellIs`), a number equal to one that is not 0 or to a day from today, and a number
//! between two numbers whose range leaves out 0 or between two days from today. Excel counts a blank cell as 0, so the
//! others are expressions that hold the cells to numbers. Every other format is an expression: its tests joined by
//! `AND`.
//!
//! Left out of the file, and told (`conditionalFormats`): a format whose formulas name cells and whose first range
//! does not start at the left of them all, a test of duplicates or of the largest or smallest that is not the
//! format's one test of the cell itself, and a format with a color of none. Left out untold: a format whose ranges
//! have no cell left, or that names a deleted column.
//!
//! A color scale is written with its stops (`min`, `max`, a number or a percentile) and their colors; a color of
//! none is white.

use std::fmt::Write;

use super::styles::{rgb, StandardColors, Styles};
use super::worksheet::address;
use super::xml::{number, text};
use crate::formula::column_letters;
use crate::ids::Bases;
use crate::workbook::objects::{
    CellCondition, Color, Comparison, Effect, FormatOfACondition, HighestAnchor, LowestAnchor, MiddleAnchor,
    NumberOperand, TestedCell, Underline,
};
use crate::workbook::Sheet;

/// The sheet's conditional formats as the file writes them; and whether some were left out, told.
pub fn part(bases: &Bases, sheet: &Sheet, colors: &StandardColors, styles: &mut Styles) -> (String, bool) {
    let mut all: Vec<_> = sheet.conditional_formats.iter().collect();
    all.sort_by(|a, b| (a.1 .1.priority, a.0).cmp(&(b.1 .1.priority, b.0)));
    let mut out = String::new();
    let mut left_out = false;
    let mut priority = 0;
    for (_, (_, cf)) in all {
        let mut boxes: Vec<(usize, usize, usize, usize)> =
            cf.ranges.iter().filter_map(|r| sheet.live_box(bases, r)).map(|(t, b, l, r)| (t, l, b, r)).collect();
        if boxes.is_empty() {
            continue;
        }
        boxes.sort_unstable();
        let mut columns = Vec::new();
        for c in cf.effect.columns() {
            match bases.parse(c).and_then(|c| sheet.columns.position(c)) {
                Some(p) => columns.push((c, p)),
                None => break,
            }
        }
        if columns.len() != cf.effect.columns().len() {
            continue;
        }
        let at = Place { row: boxes[0].0, column: boxes[0].1, columns };
        let is_at_the_left = boxes.iter().all(|b| b.1 >= at.column);
        let Some(rule) = rule(&cf.effect, &at, colors) else {
            left_out = true;
            continue;
        };
        if rule.names_cells && !is_at_the_left {
            left_out = true;
            continue;
        }
        priority += 1;
        let sqref: Vec<String> = boxes
            .iter()
            .map(|&(t, l, b, r)| match (t, l) == (b, r) {
                true => address(t, l),
                false => format!("{}:{}", address(t, l), address(b, r)),
            })
            .collect();
        let _ = write!(out, "<conditionalFormatting sqref=\"{}\"><cfRule {}", sqref.join(" "), rule.head);
        if let Some(dxf) = &rule.dxf {
            let _ = write!(out, " dxfId=\"{}\"", styles.dxf(dxf));
        }
        let _ = write!(out, " priority=\"{priority}\">{}</cfRule></conditionalFormatting>", rule.body);
    }
    (out, left_out)
}

/// Where a format's formulas are written from: the top left of its first range, and the columns it names (by
/// their ids) with their places.
struct Place<'a> {
    row: usize,
    column: usize,
    columns: Vec<(&'a str, usize)>,
}

impl Place<'_> {
    /// The cell a test reads, as a formula names it.
    fn tested(&self, tested: &TestedCell) -> String {
        match tested {
            TestedCell::TheCellItself {} => address(self.row, self.column),
            TestedCell::SameRowInColumn { c } => self.column_of(c),
        }
    }

    /// A column of the same row, fixed: `$D2`.
    fn column_of(&self, c: &str) -> String {
        let p = self.columns.iter().find(|(id, _)| *id == c).map_or(0, |(_, p)| *p);
        format!("${}{}", column_letters(p), self.row + 1)
    }

    fn operand(&self, operand: &NumberOperand) -> String {
        match operand {
            NumberOperand::Number { number } => written(*number),
            NumberOperand::DaysFromToday { days: 0 } => "TODAY()".to_owned(),
            NumberOperand::DaysFromToday { days } => format!("TODAY(){days:+}"),
            NumberOperand::SameRowInColumn { c } => self.column_of(c),
        }
    }
}

/// A number in a formula or a stop: as a value holds it, 0 for either zero.
fn written(n: f64) -> String {
    if n == 0.0 { "0".to_owned() } else { number(n) }
}

/// A text as a formula quotes it.
fn quoted(t: &str) -> String {
    format!("\"{}\"", t.replace('"', "\"\""))
}

/// A rule as written: its type and what goes with it, its differential format, what it holds, and whether its
/// formulas name cells.
struct Rule {
    head: String,
    dxf: Option<String>,
    body: String,
    names_cells: bool,
}

fn formula(f: &str) -> String {
    format!("<formula>{}</formula>", text(f))
}

/// A format's rule; `None` when the file cannot have it.
fn rule(effect: &Effect, at: &Place, colors: &StandardColors) -> Option<Rule> {
    match effect {
        Effect::ColorScale { lowest, middle, highest } => {
            let color = |c: &Color| rgb(&c.0, colors).unwrap_or_else(|| "FFFFFFFF".to_owned());
            let mut stops = vec![(lowest_stop(&lowest.anchor), color(&lowest.color))];
            if let Some(m) = middle {
                stops.push((middle_stop(&m.anchor), color(&m.color)));
            }
            stops.push((highest_stop(&highest.anchor), color(&highest.color)));
            let mut body = String::from("<colorScale>");
            for (cfvo, _) in &stops {
                body.push_str(cfvo);
            }
            for (_, c) in &stops {
                let _ = write!(body, "<color rgb=\"{c}\"/>");
            }
            body.push_str("</colorScale>");
            Some(Rule { head: "type=\"colorScale\"".to_owned(), dxf: None, body, names_cells: false })
        }
        Effect::FormatWhere { all_of, format } => {
            let dxf = Some(dxf(format, colors)?);
            if let [test] = all_of.as_slice() {
                if let TestedCell::TheCellItself {} = test.tested {
                    if let Some((head, body, names_cells)) = excels_own(&test.condition, at) {
                        return Some(Rule { head, dxf, body, names_cells });
                    }
                }
            }
            let mut parts = Vec::new();
            for test in all_of {
                parts.extend(expression(&test.condition, &at.tested(&test.tested), at)?);
            }
            let f = if parts.len() == 1 { parts.remove(0) } else { format!("AND({})", parts.join(",")) };
            Some(Rule { head: "type=\"expression\"".to_owned(), dxf, body: formula(&f), names_cells: true })
        }
    }
}

fn lowest_stop(a: &LowestAnchor) -> String {
    match a {
        LowestAnchor::SmallestNumber {} => "<cfvo type=\"min\"/>".to_owned(),
        LowestAnchor::Number { number } => format!("<cfvo type=\"num\" val=\"{}\"/>", written(*number)),
        LowestAnchor::Percentile { percentile } => format!("<cfvo type=\"percentile\" val=\"{}\"/>", written(*percentile)),
    }
}

fn middle_stop(a: &MiddleAnchor) -> String {
    match a {
        MiddleAnchor::Number { number } => format!("<cfvo type=\"num\" val=\"{}\"/>", written(*number)),
        MiddleAnchor::Percentile { percentile } => format!("<cfvo type=\"percentile\" val=\"{}\"/>", written(*percentile)),
    }
}

fn highest_stop(a: &HighestAnchor) -> String {
    match a {
        HighestAnchor::LargestNumber {} => "<cfvo type=\"max\"/>".to_owned(),
        HighestAnchor::Number { number } => format!("<cfvo type=\"num\" val=\"{}\"/>", written(*number)),
        HighestAnchor::Percentile { percentile } => format!("<cfvo type=\"percentile\" val=\"{}\"/>", written(*percentile)),
    }
}

/// What a format gives, as a differential format: its font (bold, italic, struck through, underlined, colored; each
/// as given, off too) and its fill. `None` when a color is none.
fn dxf(format: &FormatOfACondition, colors: &StandardColors) -> Option<String> {
    let color = |c: &Color| rgb(&c.0, colors);
    let mut out = String::from("<dxf>");
    if let Some(font) = &format.font {
        out.push_str("<font>");
        let flag = |out: &mut String, name: &str, on: Option<bool>| match on {
            Some(true) => {
                let _ = write!(out, "<{name}/>");
            }
            Some(false) => {
                let _ = write!(out, "<{name} val=\"0\"/>");
            }
            None => {}
        };
        flag(&mut out, "b", font.bold);
        flag(&mut out, "i", font.italic);
        flag(&mut out, "strike", font.strikethrough);
        match font.underline {
            Some(Underline::Single) => out.push_str("<u/>"),
            Some(Underline::Double) => out.push_str("<u val=\"double\"/>"),
            Some(Underline::None) => out.push_str("<u val=\"none\"/>"),
            None => {}
        }
        if let Some(c) = &font.color {
            let _ = write!(out, "<color rgb=\"{}\"/>", color(c)?);
        }
        out.push_str("</font>");
    }
    if let Some(c) = &format.fill_color {
        let c = color(c)?;
        let _ = write!(out, "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"{c}\"/><bgColor rgb=\"{c}\"/></patternFill></fill>");
    }
    out.push_str("</dxf>");
    Some(out)
}

/// The two ends of a range of numbers when both are numbers or both days from today, smaller first.
fn ends_alike<'a>(one: &'a NumberOperand, other: &'a NumberOperand) -> Option<(&'a NumberOperand, &'a NumberOperand)> {
    let in_order = match (one, other) {
        (NumberOperand::Number { number: a }, NumberOperand::Number { number: b }) => a <= b,
        (NumberOperand::DaysFromToday { days: a }, NumberOperand::DaysFromToday { days: b }) => a <= b,
        _ => return None,
    };
    Some(if in_order { (one, other) } else { (other, one) })
}

/// Excel's own rule for a format's one test of the cell itself: its type and what goes with it, what it holds, and
/// whether its formula names cells; `None` when it is written as an expression.
fn excels_own(condition: &CellCondition, at: &Place) -> Option<(String, String, bool)> {
    let x = address(at.row, at.column);
    let cell_is = |operator: &str, values: &[String]| {
        let body: String = values.iter().map(|v| formula(v)).collect();
        (format!("type=\"cellIs\" operator=\"{operator}\""), body, false)
    };
    let with_text = |kind: &str, operator: &str, t: &str, f: String| {
        (format!("type=\"{kind}\" operator=\"{operator}\" text=\"{}\"", text(t)), formula(&f), true)
    };
    Some(match condition {
        CellCondition::IsBlank {} => ("type=\"containsBlanks\"".to_owned(), formula(&format!("LEN(TRIM({x}))=0")), true),
        CellCondition::IsNotBlank {} => ("type=\"notContainsBlanks\"".to_owned(), formula(&format!("LEN(TRIM({x}))>0")), true),
        CellCondition::IsAnError {} => ("type=\"containsErrors\"".to_owned(), formula(&format!("ISERROR({x})")), true),
        CellCondition::AppearsMoreThanOnce {} => ("type=\"duplicateValues\"".to_owned(), String::new(), false),
        CellCondition::IsAmongTheLargest { count } => (format!("type=\"top10\" rank=\"{count}\""), String::new(), false),
        CellCondition::IsAmongTheSmallest { count } => {
            (format!("type=\"top10\" bottom=\"1\" rank=\"{count}\""), String::new(), false)
        }
        CellCondition::NumberIs { comparison: Comparison::EqualTo, operand } => match operand {
            NumberOperand::Number { number } if *number != 0.0 => cell_is("equal", &[at.operand(operand)]),
            NumberOperand::DaysFromToday { .. } => cell_is("equal", &[at.operand(operand)]),
            _ => return None,
        },
        CellCondition::NumberIsBetween { one_end, other_end } => {
            let (lo, hi) = ends_alike(one_end, other_end)?;
            if let (NumberOperand::Number { number: lo }, NumberOperand::Number { number: hi }) = (lo, hi) {
                if *lo <= 0.0 && *hi >= 0.0 {
                    return None;
                }
            }
            cell_is("between", &[at.operand(lo), at.operand(hi)])
        }
        CellCondition::TextIs { text } => cell_is("equal", &[quoted(text)]),
        CellCondition::TextIsNot { text } => cell_is("notEqual", &[quoted(text)]),
        CellCondition::TextContains { text } => {
            with_text("containsText", "containsText", text, format!("NOT(ISERROR(SEARCH({},{x})))", quoted(text)))
        }
        CellCondition::TextDoesNotContain { text } => {
            with_text("notContainsText", "notContains", text, format!("ISERROR(SEARCH({},{x}))", quoted(text)))
        }
        CellCondition::TextStartsWith { text } => {
            with_text("beginsWith", "beginsWith", text, format!("LEFT({x},LEN({0}))={0}", quoted(text)))
        }
        CellCondition::TextEndsWith { text } => {
            with_text("endsWith", "endsWith", text, format!("RIGHT({x},LEN({0}))={0}", quoted(text)))
        }
        _ => return None,
    })
}

/// A test as the parts of an expression, the cell it reads named `x`; `None` for a test an expression cannot make
/// (duplicates, the largest or smallest).
fn expression(condition: &CellCondition, x: &str, at: &Place) -> Option<Vec<String>> {
    let is_number = |o: &NumberOperand| match o {
        NumberOperand::SameRowInColumn { c } => Some(format!("ISNUMBER({})", at.column_of(c))),
        _ => None,
    };
    Some(match condition {
        CellCondition::IsBlank {} => vec![format!("{x}=\"\"")],
        CellCondition::IsNotBlank {} => vec![format!("{x}<>\"\"")],
        CellCondition::IsAnError {} => vec![format!("ISERROR({x})")],
        CellCondition::AppearsMoreThanOnce {} | CellCondition::IsAmongTheLargest { .. } | CellCondition::IsAmongTheSmallest { .. } => {
            return None;
        }
        CellCondition::NumberIs { comparison, operand } => {
            let op = match comparison {
                Comparison::EqualTo => "=",
                Comparison::NotEqualTo => "<>",
                Comparison::GreaterThan => ">",
                Comparison::GreaterThanOrEqualTo => ">=",
                Comparison::LessThan => "<",
                Comparison::LessThanOrEqualTo => "<=",
            };
            let mut parts = vec![format!("ISNUMBER({x})")];
            parts.extend(is_number(operand));
            parts.push(format!("{x}{op}{}", at.operand(operand)));
            parts
        }
        CellCondition::NumberIsBetween { one_end, other_end } | CellCondition::NumberIsNotBetween { one_end, other_end } => {
            let is_between = matches!(condition, CellCondition::NumberIsBetween { .. });
            let mut parts = vec![format!("ISNUMBER({x})")];
            parts.extend(is_number(one_end));
            parts.extend(is_number(other_end));
            let (lo, hi) = match ends_alike(one_end, other_end) {
                Some((lo, hi)) => (at.operand(lo), at.operand(hi)),
                None => {
                    let (a, b) = (at.operand(one_end), at.operand(other_end));
                    (format!("MIN({a},{b})"), format!("MAX({a},{b})"))
                }
            };
            if is_between {
                parts.push(format!("{x}>={lo}"));
                parts.push(format!("{x}<={hi}"));
            } else {
                parts.push(format!("OR({x}<{lo},{x}>{hi})"));
            }
            parts
        }
        CellCondition::TextIs { text } => vec![format!("{x}={}", quoted(text))],
        CellCondition::TextIsNot { text } => vec![format!("{x}<>{}", quoted(text))],
        CellCondition::TextContains { text } => vec![format!("ISNUMBER(SEARCH({},{x}))", quoted(text))],
        CellCondition::TextDoesNotContain { text } => vec![format!("ISERROR(SEARCH({},{x}))", quoted(text))],
        CellCondition::TextStartsWith { text } => vec![format!("LEFT({x},LEN({0}))={0}", quoted(text))],
        CellCondition::TextEndsWith { text } => vec![format!("RIGHT({x},LEN({0}))={0}", quoted(text))],
        CellCondition::BooleanIs { value: true } => vec![format!("{x}=TRUE")],
        CellCondition::BooleanIs { value: false } => vec![format!("ISLOGICAL({x})"), format!("{x}=FALSE")],
    })
}
