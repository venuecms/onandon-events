//! Event filtering, ported from the TS app's `lib/events/filter.ts`.

use crate::text::{location_text, matches_tokens, query_tokens};
use crate::types::{EventFilters, EventLocation, VenueEvent};
use std::collections::BTreeMap;

pub const DEFAULT_RADIUS_KM: f64 = 50.0;
const EARTH_RADIUS_KM: f64 = 6371.0;

/// Shared normalization for user-supplied filter params. Trims, drops
/// empties, and treats the UI's "all" sentinel as unset.
pub fn clean_param(value: &str) -> Option<String> {
    let v = value.trim();
    if v.is_empty() || v == "all" {
        None
    } else {
        Some(v.to_owned())
    }
}

fn haversine_km(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    let d_lat = (lat2 - lat1).to_radians();
    let d_lng = (lng2 - lng1).to_radians();
    let a = (d_lat / 2.0).sin().powi(2)
        + lat1.to_radians().cos() * lat2.to_radians().cos() * (d_lng / 2.0).sin().powi(2);
    2.0 * EARTH_RADIUS_KM * a.sqrt().asin()
}

fn coords_of(l: &EventLocation) -> Option<(f64, f64)> {
    let lat = finite(l.latitude.as_deref())?;
    let lng = finite(l.longitude.as_deref())?;
    Some((lat, lng))
}

fn finite(raw: Option<&str>) -> Option<f64> {
    let n: f64 = raw?.parse().ok()?;
    n.is_finite().then_some(n)
}

/// An active filter value: `clean_param` normalization, lowercased for the
/// case-insensitive comparisons below.
fn active(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .and_then(clean_param)
        .map(|v| v.to_lowercase())
}

pub fn filter_events(events: &[VenueEvent], f: &EventFilters) -> Vec<VenueEvent> {
    let q_tokens = f
        .q
        .as_deref()
        .and_then(clean_param)
        .map(|q| query_tokens(&q))
        .unwrap_or_default();
    let location = active(&f.location);
    let mode = active(&f.mode);
    let tag = active(&f.tag);
    let artist = active(&f.artist);

    let near = match (finite(f.lat.as_deref()), finite(f.lng.as_deref())) {
        (Some(lat), Some(lng)) => Some((lat, lng)),
        _ => None,
    };
    let radius_km = finite(f.radius.as_deref())
        .filter(|r| *r > 0.0)
        .unwrap_or(DEFAULT_RADIUS_KM);

    events
        .iter()
        .filter(|e| {
            if let Some(mode) = &mode {
                let e_mode = e.mode.map(|m| m.as_str()).unwrap_or("");
                if e_mode != mode {
                    return false;
                }
            }
            if let Some(tag) = &tag
                && !e.tags.iter().any(|t| t.to_lowercase() == *tag) {
                    return false;
                }
            if let Some(artist) = &artist {
                let hit = e
                    .artists
                    .as_deref()
                    .unwrap_or_default()
                    .iter()
                    .any(|a| a.name.to_lowercase() == *artist);
                if !hit {
                    return false;
                }
            }
            if let Some(location) = &location {
                let hit = e.locations.iter().any(|l| {
                    location_text(l)
                        .iter()
                        .any(|v| v.to_lowercase().contains(location.as_str()))
                });
                if !hit {
                    return false;
                }
            }
            if let Some((lat, lng)) = near {
                let within = e.locations.iter().any(|l| {
                    coords_of(l)
                        .map(|(elat, elng)| haversine_km(lat, lng, elat, elng) <= radius_km)
                        .unwrap_or(false)
                });
                if !within {
                    return false;
                }
            }
            if !matches_tokens(e, &q_tokens) {
                return false;
            }
            true
        })
        .cloned()
        .collect()
}

/// Distinct facet values for the filter pickers, each sorted.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Facets {
    pub locations: Vec<String>,
    pub modes: Vec<String>,
    pub tags: Vec<String>,
}

/// Distinct locations (every field the location filter matches against, via
/// location_text — the picker must offer exactly what the filter matches),
/// modes, and tags across the event set, deduped case-insensitively with the
/// first spelling seen winning.
pub fn collect_facets(events: &[VenueEvent]) -> Facets {
    let mut locations: BTreeMap<String, String> = BTreeMap::new();
    let mut modes: BTreeMap<String, String> = BTreeMap::new();
    let mut tags: BTreeMap<String, String> = BTreeMap::new();
    for e in events {
        for l in &e.locations {
            for name in location_text(l) {
                locations
                    .entry(name.to_lowercase())
                    .or_insert_with(|| name.to_owned());
            }
        }
        if let Some(m) = e.mode {
            modes
                .entry(m.as_str().to_owned())
                .or_insert_with(|| m.as_str().to_owned());
        }
        for t in &e.tags {
            tags.entry(t.to_lowercase()).or_insert_with(|| t.clone());
        }
    }
    Facets {
        locations: locations.into_values().collect(),
        modes: modes.into_values().collect(),
        tags: tags.into_values().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{EventArtist, EventMode, EventSource};

    fn make_event(rkey: &str, name: &str) -> VenueEvent {
        VenueEvent {
            uri: format!("at://did:plc:test/community.lexicon.calendar.event/{rkey}"),
            cid: None,
            did: "did:plc:test".into(),
            rkey: rkey.into(),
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

    fn artist(name: &str, order: i64) -> EventArtist {
        EventArtist {
            name: name.into(),
            order,
            url: None,
            image: None,
            uri: None,
        }
    }

    fn berlin() -> VenueEvent {
        let mut e = make_event("berlin", "Berlin Noise Night");
        e.locations = vec![
            EventLocation {
                locality: Some("Berlin".into()),
                country: Some("DE".into()),
                name: Some("Berghain".into()),
                ..Default::default()
            },
            EventLocation {
                latitude: Some("52.52".into()),
                longitude: Some("13.405".into()),
                ..Default::default()
            },
        ];
        e.artists = Some(vec![artist("Kali Malone", 0), artist("Ellen Arkbro", 1)]);
        e.tags = vec!["drone".into()];
        e
    }

    fn stockholm() -> VenueEvent {
        let mut e = make_event("sthlm", "Stockholm Show");
        e.locations = vec![EventLocation {
            locality: Some("Stockholm".into()),
            country: Some("SE".into()),
            latitude: Some("59.315".into()),
            longitude: Some("18.032".into()),
            ..Default::default()
        }];
        e.artists = Some(vec![artist("Kali Malone", 0)]);
        e
    }

    fn virtual_event() -> VenueEvent {
        let mut e = make_event("virt", "Online Stream");
        e.mode = Some(EventMode::Virtual);
        e
    }

    fn all() -> Vec<VenueEvent> {
        vec![berlin(), stockholm(), virtual_event()]
    }

    fn filters() -> EventFilters {
        EventFilters::default()
    }

    fn names(events: &[VenueEvent]) -> Vec<&str> {
        events.iter().map(|e| e.name.as_str()).collect()
    }

    #[test]
    fn filters_by_artist_name_case_insensitively() {
        let f = EventFilters {
            artist: Some("kali malone".into()),
            ..filters()
        };
        assert_eq!(
            names(&filter_events(&all(), &f)),
            vec!["Berlin Noise Night", "Stockholm Show"]
        );
        let f = EventFilters {
            artist: Some("Ellen Arkbro".into()),
            ..filters()
        };
        assert_eq!(names(&filter_events(&all(), &f)), vec!["Berlin Noise Night"]);
    }

    #[test]
    fn location_filter_matches_locality_and_country() {
        let f = EventFilters {
            location: Some("berlin".into()),
            ..filters()
        };
        assert_eq!(names(&filter_events(&all(), &f)), vec!["Berlin Noise Night"]);
        let f = EventFilters {
            location: Some("SE".into()),
            ..filters()
        };
        assert_eq!(names(&filter_events(&all(), &f)), vec!["Stockholm Show"]);
    }

    #[test]
    fn filters_by_proximity_to_a_point() {
        // ~5km from Berlin center: only the Berlin event is within 50km.
        let f = EventFilters {
            lat: Some("52.5".into()),
            lng: Some("13.45".into()),
            ..filters()
        };
        assert_eq!(names(&filter_events(&all(), &f)), vec!["Berlin Noise Night"]);
        // Huge radius covers both geo-tagged events.
        let f = EventFilters {
            lat: Some("52.5".into()),
            lng: Some("13.45".into()),
            radius: Some("2000".into()),
            ..filters()
        };
        assert_eq!(
            names(&filter_events(&all(), &f)),
            vec!["Berlin Noise Night", "Stockholm Show"]
        );
    }

    #[test]
    fn ignores_invalid_geo_params() {
        let f = EventFilters {
            lat: Some("abc".into()),
            lng: Some("13.45".into()),
            ..filters()
        };
        assert_eq!(filter_events(&all(), &f).len(), 3);
    }

    #[test]
    fn free_text_search_matches_artists_locality_and_prefixes() {
        let f = EventFilters {
            q: Some("arkbro".into()),
            ..filters()
        };
        assert_eq!(names(&filter_events(&all(), &f)), vec!["Berlin Noise Night"]);
        let f = EventFilters {
            q: Some("stockh".into()),
            ..filters()
        };
        assert_eq!(names(&filter_events(&all(), &f)), vec!["Stockholm Show"]);
        let f = EventFilters {
            q: Some("kali malo".into()),
            ..filters()
        };
        assert_eq!(
            names(&filter_events(&all(), &f)),
            vec!["Berlin Noise Night", "Stockholm Show"]
        );
    }

    #[test]
    fn mode_and_all_sentinel() {
        let f = EventFilters {
            mode: Some("virtual".into()),
            ..filters()
        };
        assert_eq!(names(&filter_events(&all(), &f)), vec!["Online Stream"]);
        let f = EventFilters {
            mode: Some("all".into()),
            tag: Some("all".into()),
            ..filters()
        };
        assert_eq!(filter_events(&all(), &f).len(), 3);
    }

    #[test]
    fn collect_facets_offers_every_field_the_filter_matches() {
        let facets = collect_facets(&all());
        assert_eq!(
            facets.locations,
            vec!["Berghain", "Berlin", "DE", "SE", "Stockholm"]
        );
        assert_eq!(facets.modes, vec!["virtual"]);
        assert_eq!(facets.tags, vec!["drone"]);
    }

    #[test]
    fn clean_param_drops_empty_and_all() {
        assert_eq!(clean_param("  "), None);
        assert_eq!(clean_param("all"), None);
        assert_eq!(clean_param(" Berlin "), Some("Berlin".into()));
    }
}
