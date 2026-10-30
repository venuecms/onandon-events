//! As-you-type text matching, ported from the TS app's `lib/events/text.ts`
//! so both implementations agree on what a query matches.

use crate::types::{EventLocation, VenueEvent};
use std::collections::BTreeSet;
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

/// Trim, drop empties, dedupe first-seen — the one tag normalization shared
/// by jetstream ingest, local submit, and the store.
pub fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for t in tags {
        let v = t.trim();
        if !v.is_empty() && seen.insert(v.to_owned()) {
            out.push(v.to_owned());
        }
    }
    out
}

/// The location fields that both the location filter and free-text search
/// match against.
pub fn location_text(l: &EventLocation) -> Vec<&str> {
    [&l.name, &l.locality, &l.region, &l.country]
        .into_iter()
        .filter_map(|v| v.as_deref())
        .collect()
}

/// Fold case and diacritics ("Malmö" → "malmo") and split on anything that is
/// not an ASCII letter or digit, so queries typed without accents still match.
pub fn tokenize(text: &str) -> Vec<String> {
    let folded: String = text
        .nfkd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase();
    folded
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Every searchable token of an event: name, description, location fields,
/// link names, tags, and artist names.
pub fn event_tokens(e: &VenueEvent) -> BTreeSet<String> {
    let mut parts: Vec<&str> = vec![&e.name];
    if let Some(d) = &e.description {
        parts.push(d);
    }
    for l in &e.locations {
        parts.extend(location_text(l));
    }
    for u in &e.uris {
        parts.push(u.name.as_deref().unwrap_or(&u.uri));
    }
    for t in &e.tags {
        parts.push(t);
    }
    for a in e.artists.as_deref().unwrap_or_default() {
        parts.push(&a.name);
    }
    let mut out = BTreeSet::new();
    for part in parts {
        out.extend(tokenize(part));
    }
    out
}

pub fn query_tokens(q: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    tokenize(q)
        .into_iter()
        .filter(|t| seen.insert(t.clone()))
        .collect()
}

/// The single as-you-type predicate: every query token must be a prefix of
/// some haystack token.
pub fn tokens_match_prefixes<'a, I>(hay: I, q_tokens: &[String]) -> bool
where
    I: IntoIterator<Item = &'a String> + Copy,
{
    q_tokens
        .iter()
        .all(|qt| hay.into_iter().any(|ht| ht.starts_with(qt.as_str())))
}

/// `matches_query` with the query already tokenized, so a filter pass over
/// many events tokenizes the query once.
pub fn matches_tokens(e: &VenueEvent, q_tokens: &[String]) -> bool {
    if q_tokens.is_empty() {
        return true;
    }
    tokens_match_prefixes(&event_tokens(e), q_tokens)
}

/// "berl" matches Berlin; "rlin" does not.
pub fn matches_query(e: &VenueEvent, q: &str) -> bool {
    matches_tokens(e, &query_tokens(q))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{EventSource, VenueEvent};

    fn event(name: &str) -> VenueEvent {
        VenueEvent {
            uri: "at://did:plc:test/community.lexicon.calendar.event/rk".into(),
            cid: None,
            did: "did:plc:test".into(),
            rkey: "rk".into(),
            name: name.into(),
            description: None,
            created_at: "2026-08-01T00:00:00.000Z".into(),
            starts_at: None,
            ends_at: None,
            mode: None,
            status: None,
            locations: vec![],
            uris: vec![],
            tags: vec![],
            image: None,
            artists: None,
            source: EventSource::Atproto,
        }
    }

    #[test]
    fn tokenize_folds_case_and_diacritics() {
        assert_eq!(tokenize("Malmö Festival"), vec!["malmo", "festival"]);
        assert_eq!(tokenize("drone/noise—set"), vec!["drone", "noise", "set"]);
    }

    #[test]
    fn matches_prefixes_as_you_type() {
        let e = event("Stockholm Show");
        assert!(matches_query(&e, "stockh"));
        assert!(matches_query(&e, "stockholm sh"));
        assert!(!matches_query(&e, "rlin"));
    }

    #[test]
    fn empty_query_matches_everything() {
        let e = event("Anything");
        assert!(matches_query(&e, ""));
        assert!(matches_query(&e, "   "));
    }

    #[test]
    fn query_without_accents_matches_accented_event() {
        let mut e = event("Malmö Noise");
        e.tags = vec!["drönare".into()];
        assert!(matches_query(&e, "malmo"));
        assert!(matches_query(&e, "dronare"));
    }
}
