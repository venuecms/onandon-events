//! Presentation helpers for event cards.

use chrono::DateTime;

/// "Sat, Sep 12, 8:00 PM" from an ISO timestamp, or "TBA". Rendered in the
/// event's own UTC offset as published (no viewer-timezone conversion yet).
pub fn format_event_date(iso: Option<&str>) -> String {
    let Some(raw) = iso else {
        return "TBA".to_owned();
    };
    match DateTime::parse_from_rfc3339(raw) {
        Ok(d) => d.format("%a, %b %-d, %-I:%M %p").to_string(),
        Err(_) => "TBA".to_owned(),
    }
}

/// Record-supplied links are untrusted firehose input: only http/https pass,
/// everything else (javascript:, data:, …) renders as no link at all. Same
/// allowlist as the TS app's safeHref.
pub fn safe_href(uri: &str) -> Option<&str> {
    let lower = uri.trim_start().to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://")).then_some(uri)
}

/// Viewer-facing status note: everything except scheduled/unset is
/// information the viewer needs ("Cancelled", "Postponed", …). Accepts bare
/// tokens or full lexicon refs.
pub fn status_note(status: Option<&str>) -> Option<String> {
    let tail = status?.rsplit('#').next()?.trim();
    if tail.is_empty() || tail.eq_ignore_ascii_case("scheduled") {
        return None;
    }
    let mut chars = tail.chars();
    let first = chars.next()?;
    Some(first.to_uppercase().collect::<String>() + chars.as_str())
}

/// Collapse whitespace and cap at `max` chars with an ellipsis.
pub fn truncate(text: &str, max: usize) -> String {
    let stripped = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = stripped.chars().collect();
    if chars.len() > max {
        let mut out: String = chars[..max.saturating_sub(1)].iter().collect();
        out.push('…');
        out
    } else {
        stripped
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_iso_start_times() {
        assert_eq!(
            format_event_date(Some("2026-09-12T20:00:00.000Z")),
            "Sat, Sep 12, 8:00 PM"
        );
    }

    #[test]
    fn missing_or_invalid_dates_are_tba() {
        assert_eq!(format_event_date(None), "TBA");
        assert_eq!(format_event_date(Some("not-a-date")), "TBA");
    }

    #[test]
    fn safe_href_allows_only_http_schemes() {
        assert_eq!(safe_href("https://x.test/a"), Some("https://x.test/a"));
        assert_eq!(safe_href("http://x.test"), Some("http://x.test"));
        assert_eq!(safe_href("javascript:alert(1)"), None);
        assert_eq!(safe_href("data:text/html,x"), None);
        assert_eq!(safe_href("  JAVASCRIPT:alert(1)"), None);
        assert_eq!(safe_href("//x.test"), None);
    }

    #[test]
    fn status_note_surfaces_non_scheduled_states() {
        assert_eq!(
            status_note(Some("community.lexicon.calendar.event#cancelled")),
            Some("Cancelled".to_owned())
        );
        assert_eq!(status_note(Some("postponed")), Some("Postponed".to_owned()));
        assert_eq!(status_note(Some("scheduled")), None);
        assert_eq!(
            status_note(Some("community.lexicon.calendar.event#scheduled")),
            None
        );
        assert_eq!(status_note(None), None);
    }

    #[test]
    fn truncate_collapses_whitespace_and_caps_length() {
        assert_eq!(truncate("a  b\n\nc", 240), "a b c");
        let long = "x".repeat(300);
        let out = truncate(&long, 240);
        assert_eq!(out.chars().count(), 240);
        assert!(out.ends_with('…'));
    }
}
