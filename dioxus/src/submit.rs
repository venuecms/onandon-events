//! Local event submission: validation and construction, ported from the TS
//! app's `submit/actions.ts`. Pure so it can be unit-tested; the server fn in
//! `api.rs` is a thin wrapper.

use crate::types::{EventLocation, EventMode, EventSource, EventUri, VenueEvent};
use chrono::{DateTime, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SubmitInput {
    pub name: String,
    pub description: String,
    pub starts_at: String,
    pub mode: String,
    pub location_name: String,
    pub url: String,
    pub tags: String,
}

fn required(v: &str) -> Option<&str> {
    let t = v.trim();
    (!t.is_empty()).then_some(t)
}

/// `datetime-local` values ("2026-10-29T19:00") are taken as UTC; full ISO
/// timestamps keep their offset.
fn parse_starts_at(raw: &str) -> Option<DateTime<Utc>> {
    if let Ok(d) = DateTime::parse_from_rfc3339(raw) {
        return Some(d.with_timezone(&Utc));
    }
    for fmt in ["%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(raw, fmt) {
            return Some(naive.and_utc());
        }
    }
    None
}

fn iso(d: DateTime<Utc>) -> String {
    d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn parse_tags(raw: &str) -> Vec<String> {
    let stripped: Vec<String> = raw
        .split(',')
        .map(|t| t.trim().trim_start_matches('#').to_owned())
        .collect();
    crate::text::normalize_tags(&stripped)
}

const BASE36: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";

pub fn base36(mut n: u128) -> String {
    if n == 0 {
        return "0".to_owned();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(BASE36[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_else(|_| "0".to_owned())
}

/// Validate a submission and build the local `VenueEvent`, or return the
/// user-facing error message.
pub fn build_local_event(
    input: &SubmitInput,
    now: DateTime<Utc>,
    rkey: String,
) -> Result<VenueEvent, String> {
    let Some(name) = required(&input.name) else {
        return Err("Event name is required.".to_owned());
    };
    let starts_at = match required(&input.starts_at) {
        Some(raw) => match parse_starts_at(raw) {
            Some(d) => Some(iso(d)),
            None => return Err("Invalid start time.".to_owned()),
        },
        None => None,
    };
    let mode = required(&input.mode).and_then(EventMode::parse);
    let location_name = required(&input.location_name);
    let url = required(&input.url);
    let tags = parse_tags(&input.tags);

    Ok(VenueEvent {
        uri: format!("at://local/{rkey}"),
        cid: None,
        did: "local".to_owned(),
        rkey,
        name: name.to_owned(),
        description: required(&input.description).map(str::to_owned),
        created_at: iso(now),
        starts_at,
        ends_at: None,
        mode,
        status: None,
        locations: location_name
            .map(|n| {
                vec![EventLocation {
                    name: Some(n.to_owned()),
                    ..Default::default()
                }]
            })
            .unwrap_or_default(),
        uris: url
            .map(|u| {
                vec![EventUri {
                    uri: u.to_owned(),
                    name: None,
                }]
            })
            .unwrap_or_default(),
        tags,
        image: None,
        artists: None,
        source: EventSource::Local,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> SubmitInput {
        SubmitInput {
            name: "Basement Show".into(),
            description: "  ".into(),
            starts_at: "2026-11-01T19:30".into(),
            mode: "inperson".into(),
            location_name: " The Cellar ".into(),
            url: "https://example.com".into(),
            tags: "#music, indie , music,, ".into(),
        }
    }

    fn now() -> DateTime<Utc> {
        DateTime::parse_from_rfc3339("2026-10-29T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc)
    }

    #[test]
    fn builds_a_local_event() {
        let e = build_local_event(&input(), now(), "local-abc".into()).expect("ok");
        assert_eq!(e.uri, "at://local/local-abc");
        assert_eq!(e.name, "Basement Show");
        assert_eq!(e.description, None);
        assert_eq!(e.starts_at.as_deref(), Some("2026-11-01T19:30:00.000Z"));
        assert_eq!(e.mode, Some(EventMode::Inperson));
        assert_eq!(e.locations[0].name.as_deref(), Some("The Cellar"));
        assert_eq!(e.uris[0].uri, "https://example.com");
        assert_eq!(e.tags, vec!["music", "indie"]);
        assert_eq!(e.source, EventSource::Local);
        assert_eq!(e.created_at, "2026-10-29T12:00:00.000Z");
    }

    #[test]
    fn name_is_required() {
        let mut i = input();
        i.name = "   ".into();
        assert_eq!(
            build_local_event(&i, now(), "rk".into()),
            Err("Event name is required.".to_owned())
        );
    }

    #[test]
    fn invalid_start_time_is_rejected_but_empty_is_fine() {
        let mut i = input();
        i.starts_at = "soonish".into();
        assert_eq!(
            build_local_event(&i, now(), "rk".into()),
            Err("Invalid start time.".to_owned())
        );
        i.starts_at = "".into();
        let e = build_local_event(&i, now(), "rk".into()).expect("ok");
        assert_eq!(e.starts_at, None);
    }

    #[test]
    fn unknown_mode_is_dropped() {
        let mut i = input();
        i.mode = "astral".into();
        let e = build_local_event(&i, now(), "rk".into()).expect("ok");
        assert_eq!(e.mode, None);
    }

    #[test]
    fn base36_matches_js_to_string_36() {
        // (1730000000000).toString(36) === "m2r1bz7k" in JS.
        assert_eq!(base36(1_730_000_000_000), "m2r1bz7k");
        assert_eq!(base36(0), "0");
    }
}
