//! The order of texts: in lower case (as Unicode lowers each character,
//! whatever the locale: `I` is `i` in tr-TR too), as people of the workbook's locale order them, by ICU4X's collator
//! for that locale at the second strength (letters before their accented forms, `ä` before `z`, `ß` as `ss`, `ı`
//! before `i` in tr-TR, controls and soft hyphens left out; widths aside), punctuation never left out (as th-TH
//! would). Texts it finds the same are ordered character by character, so that only texts the same
//! in any case are equal.
//!
//! Comparisons do not carry the locale: the one texts are ordered in is the workbook's, set as a calculation starts
//! and as a session answers (`order_in`).

use std::cell::{Cell, RefCell};
use std::cmp::Ordering;

use hashbrown::HashMap;
use icu_collator::options::{AlternateHandling, CollatorOptions, Strength};
use icu_collator::{Collator, CollatorBorrowed};

thread_local! {
    static LOCALE: Cell<&'static str> = const { Cell::new("en-US") };
    static COLLATORS: RefCell<HashMap<&'static str, Option<CollatorBorrowed<'static>>>> = RefCell::new(HashMap::new());
}

/// Texts from now on ordered as people of a locale order them (its tag, `de-DE`).
pub fn order_in(tag: &'static str) {
    LOCALE.set(tag);
}

/// The locale texts are ordered in.
pub fn locale() -> &'static str {
    LOCALE.get()
}

fn collator(tag: &'static str) -> Option<CollatorBorrowed<'static>> {
    let locale: icu_locale_core::Locale = tag.parse().ok()?;
    let mut options = CollatorOptions::default();
    options.strength = Some(Strength::Secondary);
    options.alternate_handling = Some(AlternateHandling::NonIgnorable);
    Collator::try_new((&locale).into(), options).ok()
}

/// How two texts compare: in lower case, as the locale orders them, then character by character.
pub fn compare(a: &str, b: &str) -> Ordering {
    let (a, b) = (lower(a), lower(b));
    let tag = LOCALE.get();
    let ordered = COLLATORS.with_borrow_mut(|collators| {
        collators.entry(tag).or_insert_with(|| collator(tag)).as_ref().map(|c| c.compare(&a, &b))
    });
    ordered.unwrap_or(Ordering::Equal).then_with(|| a.cmp(&b))
}

/// A text in lower case, character by character.
fn lower(text: &str) -> String {
    text.chars().flat_map(char::to_lowercase).collect()
}
