use serde::{Deserialize, Deserializer, Serialize};

/// Attendance mode from `community.lexicon.calendar.event`. Stored lowercase
/// in redis by the TS app, so serde names must match exactly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EventMode {
    Inperson,
    Virtual,
    Hybrid,
}

impl EventMode {
    pub const ALL: [EventMode; 3] = [EventMode::Inperson, EventMode::Virtual, EventMode::Hybrid];

    pub fn as_str(&self) -> &'static str {
        match self {
            EventMode::Inperson => "inperson",
            EventMode::Virtual => "virtual",
            EventMode::Hybrid => "hybrid",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            EventMode::Inperson => "In-person",
            EventMode::Virtual => "Virtual",
            EventMode::Hybrid => "Hybrid",
        }
    }

    pub fn parse(value: &str) -> Option<EventMode> {
        match value {
            "inperson" => Some(EventMode::Inperson),
            "virtual" => Some(EventMode::Virtual),
            "hybrid" => Some(EventMode::Hybrid),
            _ => None,
        }
    }

    /// The one parser for mode values wherever they appear: a bare token or a
    /// full lexicon ref ("community.lexicon.calendar.event#hybrid"). Ingest
    /// and store-read must agree or the same raw value renders differently
    /// depending on which path saw it.
    pub fn parse_lexicon(value: &str) -> Option<EventMode> {
        EventMode::parse(value.rsplit('#').next().unwrap_or(value))
    }
}

/// Tolerant mode field: an unknown string in stored JSON reads as `None`
/// instead of failing the whole event, mirroring how the TS reader behaves.
fn lenient_mode<'de, D>(deserializer: D) -> Result<Option<EventMode>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = Option::<String>::deserialize(deserializer)?;
    Ok(raw.as_deref().and_then(EventMode::parse_lexicon))
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventLocation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latitude: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub longitude: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub altitude: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub street: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locality: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub postal_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uri: Option<String>,
    // Aliased because this struct reads both sides: a stored payload spells it
    // camelCase, the lexicon record it came from spells it `fsq_place_id`.
    #[serde(
        default,
        alias = "fsq_place_id",
        skip_serializing_if = "Option::is_none"
    )]
    pub fsq_place_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h3: Option<String>,
}

impl EventLocation {
    /// Primary display name of a location (venue name, else city) — shared by
    /// the event card subtitle and the location facet so they always agree.
    pub fn display_name(&self) -> Option<&str> {
        self.name.as_deref().or(self.locality.as_deref())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventUri {
    pub uri: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

/// Artist from the `com.venuecms.event.extras` sidecar record.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventArtist {
    pub name: String,
    pub order: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uri: Option<String>,
}

/// Cover image: a blob CID on the publisher's PDS.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventImage {
    pub cid: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EventSource {
    Atproto,
    Local,
}

/// One event, exactly as the TS app stores it in redis
/// (`venue:v1:event:<at-uri>` as JSON), so both apps read the same store.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VenueEvent {
    pub uri: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cid: Option<String>,
    pub did: String,
    pub rkey: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starts_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ends_at: Option<String>,
    #[serde(default, deserialize_with = "lenient_mode", skip_serializing_if = "Option::is_none")]
    pub mode: Option<EventMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default)]
    pub locations: Vec<EventLocation>,
    #[serde(default)]
    pub uris: Vec<EventUri>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<EventImage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artists: Option<Vec<EventArtist>>,
    pub source: EventSource,
}

/// User-facing filter params, mirrored from the URL query string.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct EventFilters {
    pub q: Option<String>,
    pub location: Option<String>,
    pub mode: Option<String>,
    pub tag: Option<String>,
    pub artist: Option<String>,
    pub lat: Option<String>,
    pub lng: Option<String>,
    pub radius: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deserializes_ts_store_json_shape() {
        let raw = r#"{
            "uri": "at://did:plc:x/community.lexicon.calendar.event/abc",
            "did": "did:plc:x",
            "rkey": "abc",
            "name": "Noise Night",
            "createdAt": "2026-08-01T00:00:00.000Z",
            "startsAt": "2026-09-01T20:00:00.000Z",
            "mode": "inperson",
            "locations": [{"name": "Berghain", "locality": "Berlin", "postalCode": "10243"}],
            "uris": [{"uri": "https://example.com", "name": "Tickets"}],
            "tags": ["drone"],
            "source": "atproto"
        }"#;
        let e: VenueEvent = serde_json::from_str(raw).expect("parses");
        assert_eq!(e.mode, Some(EventMode::Inperson));
        assert_eq!(e.locations[0].postal_code.as_deref(), Some("10243"));
        assert_eq!(e.source, EventSource::Atproto);
    }

    #[test]
    fn reads_a_foursquare_place_id_from_either_spelling() {
        let record: EventLocation =
            serde_json::from_str(r#"{"fsq_place_id": "4b05", "name": "Berghain"}"#)
                .expect("parses");
        let stored: EventLocation =
            serde_json::from_str(r#"{"fsqPlaceId": "4b05", "name": "Berghain"}"#)
                .expect("parses");
        assert_eq!(record.fsq_place_id.as_deref(), Some("4b05"));
        assert_eq!(record, stored);
        assert_eq!(
            serde_json::to_string(&record).expect("serializes"),
            r#"{"name":"Berghain","fsqPlaceId":"4b05"}"#
        );
    }

    #[test]
    fn unknown_mode_reads_as_none_not_an_error() {
        let raw = r#"{
            "uri": "at://did:plc:x/community.lexicon.calendar.event/abc",
            "did": "did:plc:x",
            "rkey": "abc",
            "name": "Event",
            "createdAt": "2026-08-01T00:00:00.000Z",
            "mode": "community.lexicon.calendar.event#weird",
            "locations": [],
            "uris": [],
            "tags": [],
            "source": "local"
        }"#;
        let e: VenueEvent = serde_json::from_str(raw).expect("parses");
        assert_eq!(e.mode, None);
        assert_eq!(e.source, EventSource::Local);
    }

    #[test]
    fn stored_lexicon_ref_mode_reads_like_ingest() {
        // Another writer may store the full lexicon ref; store-read and
        // ingest must parse it identically.
        let raw = r#"{
            "uri": "at://did:plc:x/community.lexicon.calendar.event/abc",
            "did": "did:plc:x",
            "rkey": "abc",
            "name": "Event",
            "createdAt": "2026-08-01T00:00:00.000Z",
            "mode": "community.lexicon.calendar.event#hybrid",
            "locations": [],
            "uris": [],
            "tags": [],
            "source": "atproto"
        }"#;
        let e: VenueEvent = serde_json::from_str(raw).expect("parses");
        assert_eq!(e.mode, Some(EventMode::Hybrid));
    }

    #[test]
    fn serializes_camel_case_for_ts_compatibility() {
        let e = VenueEvent {
            uri: "at://local/x".into(),
            cid: None,
            did: "local".into(),
            rkey: "x".into(),
            name: "E".into(),
            description: None,
            created_at: "2026-08-01T00:00:00.000Z".into(),
            starts_at: Some("2026-09-01T20:00:00.000Z".into()),
            ends_at: None,
            mode: Some(EventMode::Hybrid),
            status: None,
            locations: vec![],
            uris: vec![],
            tags: vec![],
            image: None,
            artists: None,
            source: EventSource::Local,
        };
        let json = serde_json::to_value(&e).expect("serializes");
        assert_eq!(json["createdAt"], "2026-08-01T00:00:00.000Z");
        assert_eq!(json["startsAt"], "2026-09-01T20:00:00.000Z");
        assert_eq!(json["mode"], "hybrid");
        assert_eq!(json["source"], "local");
    }
}
