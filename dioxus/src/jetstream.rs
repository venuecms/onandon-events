//! Jetstream ingestion: replays calendar-event and extras-sidecar commits
//! from the ATProto jetstream into the store, then runs relay discovery and
//! the listRecords backfill (see discovery.rs / backfill.rs) — the same
//! replay + discovery + backfill pipeline as the TS app's
//! `lib/events/jetstream.ts` and contrail/atmo-events. The replay cursor
//! lives in this app's own keyspace (see store.rs) — the TS app replays more
//! collections (venue profiles, RSVPs) off its cursor, so the two must not
//! share one until this port ingests the same set (cutover issue).

use crate::atproto::Atproto;
use crate::backfill::EXTRAS_COLLECTION;
use crate::backfill::{SweepStats, backfill_due_repos, extras_target, to_artists};
use crate::discovery::discover_repos_if_due;
use crate::store::{
    DAY_MS, add_known_repos, delete_event, delete_extras, env_u64, event_time_ms, get_meta,
    ingest_cutoff_ms, load_all_events, load_events_by_tag, normalize_tags, set_meta, trim_store,
    upsert_event, upsert_extras,
};
use crate::types::{EventImage, EventLocation, EventMode, EventSource, EventUri, VenueEvent};
use anyhow::Result;
use chrono::Utc;
use futures_util::StreamExt;
use serde_json::Value;
use std::collections::BTreeSet;
use tokio::sync::Mutex;
use tokio::time::{Duration, Instant};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

pub const COLLECTION: &str = "community.lexicon.calendar.event";
pub const SMOKESIGNAL_COLLECTION: &str = "events.smokesignal.calendar.event";

/// The lexicon collections that count as calendar events, like the TS
/// eventCollections(): JETSTREAM_COLLECTIONS (comma-separated) or the
/// default pair.
pub(crate) fn event_collections() -> Vec<String> {
    let parsed: Vec<String> = std::env::var("JETSTREAM_COLLECTIONS")
        .ok()
        .map(|raw| {
            let mut seen = std::collections::BTreeSet::new();
            raw.split(',')
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .filter(|v| seen.insert((*v).to_owned()))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    if parsed.is_empty() {
        vec![COLLECTION.to_owned(), SMOKESIGNAL_COLLECTION.to_owned()]
    } else {
        parsed
    }
}

fn jetstream_host() -> String {
    std::env::var("JETSTREAM_HOST").unwrap_or_else(|_| "jetstream2.us-east.bsky.network".into())
}

fn history_days() -> u64 {
    env_u64("JETSTREAM_HISTORY_DAYS", 30)
}

/// Oldest cursor the replay will honor: jetstream throttles historical
/// backfill, so an ancient cursor (long outage, corrupt meta) would make
/// every run crawl old traffic while new events starve. Mirrors the TS
/// computeReplayCursorMs clamp.
fn max_lookback_days() -> u64 {
    env_u64("JETSTREAM_MAX_LOOKBACK_DAYS", 30)
}

fn replay_ms() -> u64 {
    env_u64("JETSTREAM_REPLAY_MS", 55_000)
}

fn idle_ms() -> u64 {
    env_u64("JETSTREAM_IDLE_MS", 20_000)
}

fn refresh_ms() -> u64 {
    env_u64("JETSTREAM_REFRESH_MS", 60_000)
}

/// How long a cold request waits for the first replay before serving what's
/// there; the replay keeps running in the background either way.
fn cold_wait_ms() -> u64 {
    env_u64("JETSTREAM_COLD_WAIT_MS", 8_000)
}

// ---------------------------------------------------------------------------
// Record → VenueEvent coercion
// ---------------------------------------------------------------------------

fn opt_str(v: &Value, field: &str) -> Option<String> {
    v.get(field)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// `locations[]` is a union, read by field name rather than by `$type`: the tag
/// is routinely absent, and every key below belongs to exactly one variant —
/// except `value`, which names nothing on its own and so takes the tag.
///
/// Field by field rather than through the serde derive, as parse.ts does: a
/// record is not the stored shape, and one numeric `altitude` made the derive
/// reject the whole entry.
fn to_location(raw: &Value) -> EventLocation {
    EventLocation {
        name: opt_str(raw, "name"),
        latitude: opt_str(raw, "latitude"),
        longitude: opt_str(raw, "longitude"),
        altitude: opt_str(raw, "altitude"),
        street: opt_str(raw, "street"),
        locality: opt_str(raw, "locality"),
        region: opt_str(raw, "region"),
        country: opt_str(raw, "country"),
        postal_code: opt_str(raw, "postalCode"),
        uri: opt_str(raw, "uri"),
        fsq_place_id: opt_str(raw, "fsq_place_id"),
        h3: match opt_str(raw, "$type").as_deref() {
            Some("community.lexicon.location.hthree") => opt_str(raw, "value"),
            _ => None,
        },
    }
}

fn to_locations(value: &Value) -> Vec<EventLocation> {
    let Some(arr) = value.as_array() else {
        return vec![];
    };
    arr.iter()
        .map(to_location)
        .filter(|l| *l != EventLocation::default())
        .collect()
}

fn to_uris(value: &Value) -> Vec<EventUri> {
    let Some(arr) = value.as_array() else {
        return vec![];
    };
    arr.iter()
        .filter_map(|raw| {
            let uri = opt_str(raw, "uri")?;
            let name = opt_str(raw, "name").filter(|n| !n.is_empty());
            Some(EventUri { uri, name })
        })
        .collect()
}

fn to_tags(value: &Value) -> Vec<String> {
    let Some(arr) = value.as_array() else {
        return vec![];
    };
    let raw: Vec<String> = arr
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect();
    normalize_tags(&raw)
}

/// Blob refs arrive as lexicon JSON — { ref: { $link: cid }, mimeType, … } —
/// with a bare string ref tolerated.
fn blob_cid(value: &Value) -> Option<String> {
    let r = value.as_object()?;
    match r.get("ref") {
        Some(Value::Object(inner)) => inner
            .get("$link")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        Some(Value::String(s)) => {
            let s = s.trim();
            (!s.is_empty()).then(|| s.to_owned())
        }
        _ => None,
    }
}

fn to_dimension(value: Option<&Value>) -> Option<i64> {
    value.and_then(Value::as_i64).filter(|n| *n > 0)
}

/// First usable cover from the record's media[]: blob under `image` (Venue's
/// app.bsky.embed.images#image shape) or `content`, with camelCase or
/// snake_case aspect ratio. Mirrors the TS toImage.
fn to_image(value: &Value) -> Option<EventImage> {
    let arr = value.as_array()?;
    for raw in arr {
        let Some(r) = raw.as_object() else {
            continue;
        };
        let blob_raw = match r.get("image") {
            Some(v) if blob_cid(v).is_some() => v,
            _ => r.get("content").unwrap_or(&Value::Null),
        };
        let Some(cid) = blob_cid(blob_raw) else {
            continue;
        };
        let mime_type = blob_raw
            .get("mimeType")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        // A declared non-image blob (video, pdf) must not become the cover.
        if let Some(m) = &mime_type
            && !m.starts_with("image/")
        {
            continue;
        }
        let alt = r
            .get("alt")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let ar = r
            .get("aspectRatio")
            .or_else(|| r.get("aspect_ratio"))
            .and_then(Value::as_object);
        let (width, height) = match ar {
            Some(ar) => {
                let w = to_dimension(ar.get("width"));
                let h = to_dimension(ar.get("height"));
                match (w, h) {
                    (Some(w), Some(h)) => (Some(w), Some(h)),
                    _ => (None, None),
                }
            }
            None => (None, None),
        };
        return Some(EventImage {
            cid,
            alt,
            mime_type,
            width,
            height,
        });
    }
    None
}

/// A jetstream commit record coerced into a `VenueEvent`, or `None` when the
/// record lacks the required name/createdAt. Artists stay `None` here — they
/// come from the extras sidecar, joined onto events at read time (store.rs).
pub fn to_event(
    collection: &str,
    did: &str,
    rkey: &str,
    cid: Option<&str>,
    record: &Value,
) -> Option<VenueEvent> {
    let name = record.get("name")?.as_str()?.trim();
    let created_at = record.get("createdAt")?.as_str()?;
    if name.is_empty() || created_at.is_empty() {
        return None;
    }
    Some(VenueEvent {
        uri: format!("at://{did}/{collection}/{rkey}"),
        cid: cid.map(str::to_owned),
        did: did.to_owned(),
        rkey: rkey.to_owned(),
        name: name.to_owned(),
        description: opt_str(record, "description"),
        created_at: created_at.to_owned(),
        starts_at: opt_str(record, "startsAt"),
        ends_at: opt_str(record, "endsAt"),
        mode: record
            .get("mode")
            .and_then(Value::as_str)
            .and_then(EventMode::parse_lexicon),
        status: opt_str(record, "status"),
        locations: record
            .get("locations")
            .map(to_locations)
            .unwrap_or_default(),
        uris: record.get("uris").map(to_uris).unwrap_or_default(),
        tags: record.get("tags").map(to_tags).unwrap_or_default(),
        image: record.get("media").and_then(to_image),
        artists: None,
        source: EventSource::Atproto,
    })
}

// ---------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------

async fn handle_message(
    text: &str,
    collections: &[String],
    latest_time_us: &mut i64,
    cutoff_ms: i64,
    seen_repos: &mut BTreeSet<String>,
) {
    let Ok(msg) = serde_json::from_str::<Value>(text) else {
        return;
    };
    // Monotonic: one out-of-order frame must not rewind the cursor past
    // commits already applied.
    if let Some(t) = msg.get("time_us").and_then(Value::as_i64)
        && t > *latest_time_us
    {
        *latest_time_us = t;
    }
    if msg.get("kind").and_then(Value::as_str) != Some("commit") {
        return;
    }
    let Some(commit) = msg.get("commit") else {
        return;
    };
    let Some(collection) = commit.get("collection").and_then(Value::as_str) else {
        return;
    };
    let is_extras = collection == EXTRAS_COLLECTION;
    if !is_extras && !collections.iter().any(|c| c == collection) {
        return;
    }
    let (Some(did), Some(rkey)) = (
        msg.get("did").and_then(Value::as_str),
        commit.get("rkey").and_then(Value::as_str),
    ) else {
        return;
    };
    // Remember the repo so later sweeps backfill its full history directly
    // via listRecords — the firehose only carries this commit once, but the
    // repo keeps publishing. Validated first: the known-repo set is durable
    // with no removal path, so a malformed wire DID would otherwise burn a
    // backfill batch slot on every sweep forever.
    if atrium_api::types::string::Did::new(did.to_owned()).is_ok() {
        seen_repos.insert(did.to_owned());
    }
    let operation = commit.get("operation").and_then(Value::as_str);

    if is_extras {
        // Sidecar record carrying artists for a calendar event, keyed by
        // (did, rkey) — the `event` strong ref's pair when present, else the
        // sidecar's own — so a commit maps to one store key with no store
        // read. The firehose gives no ordering guarantee between a sidecar
        // and its event; the read-time join picks the key up whenever the
        // event lands. Deletes have no record body, so they resolve to the
        // same same-rkey home a ref-less upsert used.
        let record = commit.get("record").unwrap_or(&Value::Null);
        let Some(target) = extras_target(did, rkey, record) else {
            return;
        };
        match operation {
            Some("delete") => {
                let _ = delete_extras(&target).await;
            }
            Some("create") | Some("update") => {
                let _ = upsert_extras(&target, &to_artists(record.get("artists"))).await;
            }
            _ => {}
        }
        return;
    }

    let uri = format!("at://{did}/{collection}/{rkey}");
    match operation {
        Some("delete") => {
            let _ = delete_event(&uri).await;
        }
        Some("create") | Some("update") => {
            let cid = commit.get("cid").and_then(Value::as_str);
            let record = commit.get("record").unwrap_or(&Value::Null);
            if let Some(event) = to_event(collection, did, rkey, cid, record) {
                if event_time_ms(&event).is_some_and(|t| t >= cutoff_ms) {
                    let _ = upsert_event(&event).await;
                } else if operation == Some("update") {
                    // An update that moved an indexed event behind the
                    // horizon evicts it. A gated-out CREATE is only skipped:
                    // a replay walking a record's early versions in order
                    // must not clobber the newer in-horizon version already
                    // indexed.
                    let _ = delete_event(&uri).await;
                }
            }
        }
        _ => {}
    }
}

/// Clamp the stored cursor into [now − lookback, now]: never crawl further
/// back than the lookback window, never subscribe past the live edge.
fn clamp_cursor_ms(stored: Option<i64>, now_ms: i64) -> i64 {
    let floor = now_ms - (max_lookback_days() as i64) * DAY_MS;
    let default = now_ms - (history_days() as i64) * DAY_MS;
    stored.unwrap_or(default).clamp(floor, now_ms)
}

/// Resume overlap: re-read this long before the stored cursor, like
/// contrail's jetstream source (10s default). Jetstream's time_us ordering is
/// only approximate around a reconnect, and upserts are idempotent, so
/// re-reading a short window is cheap insurance against a dropped boundary
/// event; the monotonic cursor update means the overlap never rewinds state.
fn overlap_ms() -> u64 {
    env_u64("JETSTREAM_OVERLAP_MS", 10_000)
}

async fn run_replay() -> Result<()> {
    let now_ms = Utc::now().timestamp_millis();
    let stored = get_meta("lastReplayEnd")
        .await?
        .and_then(|raw| raw.parse::<i64>().ok());
    let cursor_us = (clamp_cursor_ms(stored, now_ms) - overlap_ms() as i64).max(0) * 1000;
    let collections = event_collections();
    // The extras sidecar rides along on the subscription so live artist
    // edits land between backfill sweeps; it is not an event collection
    // (handle_message dispatches it separately). Filtered first so an
    // operator listing it in JETSTREAM_COLLECTIONS doesn't double the param.
    let wanted: Vec<String> = collections
        .iter()
        .map(String::as_str)
        .filter(|c| *c != EXTRAS_COLLECTION)
        .chain([EXTRAS_COLLECTION])
        .map(|c| format!("wantedCollections={c}"))
        .collect();
    let url = format!(
        "wss://{}/subscribe?{}&cursor={cursor_us}",
        jetstream_host(),
        wanted.join("&")
    );
    let cutoff_ms = ingest_cutoff_ms(now_ms);

    let mut latest_time_us: i64 = 0;
    let mut record_cursor = true;
    let mut seen_repos: BTreeSet<String> = BTreeSet::new();

    match connect_async(&url).await {
        Ok((ws, _)) => {
            let (_write, mut read) = ws.split();
            let deadline = Instant::now() + Duration::from_millis(replay_ms());
            let idle = Duration::from_millis(idle_ms());
            loop {
                let next = tokio::select! {
                    _ = tokio::time::sleep_until(deadline) => break,
                    next = tokio::time::timeout(idle, read.next()) => next,
                };
                match next {
                    // Idle: the stream caught up to live and went quiet.
                    Err(_) => break,
                    // Closed by the server: keep the cursor unrecorded, like
                    // the TS client, so the window replays again next run.
                    Ok(None) | Ok(Some(Err(_))) => {
                        record_cursor = false;
                        break;
                    }
                    Ok(Some(Ok(Message::Text(text)))) => {
                        handle_message(
                            &text,
                            &collections,
                            &mut latest_time_us,
                            cutoff_ms,
                            &mut seen_repos,
                        )
                        .await;
                    }
                    Ok(Some(Ok(_))) => {}
                }
            }
        }
        Err(_) => {
            record_cursor = false;
        }
    }

    // Repos observed on the stream join the known-repo set so the backfill
    // sweep recovers their full history; one batched write per replay.
    if !seen_repos.is_empty() {
        let dids: Vec<String> = seen_repos.into_iter().collect();
        let _ = add_known_repos(&dids).await;
    }

    if record_cursor {
        // Advance the cursor only from an observed stream position. A silent
        // window (jetstream can scan sparse collections for >idle before the
        // first frame) must not fast-forward past unread history — it just
        // replays again next run. lastRefreshedAt still records the attempt
        // so requests don't stampede replays.
        if latest_time_us > 0 {
            set_meta("lastReplayEnd", &(latest_time_us / 1000).to_string()).await?;
        }
        set_meta(
            "lastRefreshedAt",
            &Utc::now().timestamp_millis().to_string(),
        )
        .await?;
    }

    Ok(())
}

/// The outcome of the backfill legs of a pipeline run, for cron diagnostics.
#[derive(Debug, Default, serde::Serialize)]
pub struct PipelineStats {
    /// DIDs the relay sweep saw (None when discovery wasn't due this run).
    pub discovered: Option<usize>,
    pub discovery_failed: bool,
    pub backfill: SweepStats,
}

/// The ingest pipeline, mirroring the TS forceReplay stages: jetstream
/// replay first (tracks the live edge and discovers repos), then — on `full`
/// runs only — relay discovery on its own cadence and the listRecords
/// backfill of due repos, then the trim. The order is load-bearing: the trim
/// must land after the walks so nothing admitted this run outlives its
/// horizon check. The heavy legs are cron-only — they crawl third-party
/// hosts for minutes, which a page-view-spawned task must never do (like
/// the TS app, where ensureFresh leaves the sweep to the cron pipeline).
async fn run_pipeline(full: bool) -> Result<PipelineStats> {
    let replay = run_replay().await;
    let mut stats = PipelineStats::default();
    if full {
        let atp = Atproto::new();
        if let Some(result) = discover_repos_if_due(&atp, Utc::now().timestamp_millis()).await {
            stats.discovered = Some(result.discovered);
            stats.discovery_failed = result.failed;
        }
        stats.backfill = backfill_due_repos(Utc::now().timestamp_millis()).await;
    }
    let _ = trim_store(Utc::now().timestamp_millis()).await;
    // A replay failure still surfaces after the recovery legs ran: the
    // backfill is exactly what papers over a lost replay window.
    replay.map(|()| stats)
}

fn replay_lock() -> &'static Mutex<()> {
    static LOCK: std::sync::OnceLock<Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

async fn last_refreshed_ms() -> i64 {
    match get_meta("lastRefreshedAt").await {
        Ok(Some(raw)) => raw.parse().unwrap_or(0),
        _ => 0,
    }
}

/// One ingest at a time; a non-forced run that lost the race to a
/// just-finished one skips instead of re-running the same window. Forced
/// (cron) runs execute the full pipeline; page-triggered refreshes only pay
/// the bounded jetstream catch-up + trim — never the network-wide crawl.
async fn replay(force: bool) -> Result<Option<PipelineStats>> {
    let _guard = replay_lock().lock().await;
    if !force {
        let age = Utc::now().timestamp_millis() - last_refreshed_ms().await;
        if age >= 0 && (age as u64) < refresh_ms() {
            return Ok(None);
        }
        return run_pipeline(false).await.map(|_| None);
    }
    run_pipeline(true).await.map(Some)
}

/// Keep the store warm without ever hanging a request on a full replay
/// window: stale stores refresh fully in the background; a cold (empty)
/// store waits a short bounded moment for the background replay to produce
/// a first paint, then serves whatever is there.
async fn ensure_fresh() -> Result<()> {
    let count = crate::store::count_events().await?;
    let age = Utc::now().timestamp_millis() - last_refreshed_ms().await;
    let stale = age < 0 || age as u64 > refresh_ms();
    if count > 0 {
        if stale {
            tokio::spawn(async {
                let _ = replay(false).await;
            });
        }
        return Ok(());
    }
    let handle = tokio::spawn(async {
        let _ = replay(false).await;
    });
    // timeout drops the JoinHandle, not the task — the replay finishes in
    // the background if the wait expires.
    let _ = tokio::time::timeout(Duration::from_millis(cold_wait_ms()), handle).await;
    Ok(())
}

// ---------------------------------------------------------------------------
// Feed ordering: upcoming ascending, then past ascending. Undated events sort
// to the end of the upcoming bucket.
// ---------------------------------------------------------------------------

fn start_instant_ms(e: &VenueEvent) -> i64 {
    e.starts_at
        .as_deref()
        .and_then(crate::store::instant_ms)
        .unwrap_or(i64::MAX)
}

pub fn sort_by_start(events: &mut [VenueEvent], now_ms: i64) {
    // cached_key: one date parse per event, not one per comparison.
    events.sort_by_cached_key(|e| {
        let t = start_instant_ms(e);
        (if t >= now_ms { 0u8 } else { 1u8 }, t, e.uri.clone())
    });
}

pub async fn get_all_events() -> Result<Vec<VenueEvent>> {
    ensure_fresh().await?;
    let mut events = load_all_events().await?;
    sort_by_start(&mut events, Utc::now().timestamp_millis());
    Ok(events)
}

pub async fn get_events_by_tag(tag: &str) -> Result<Vec<VenueEvent>> {
    ensure_fresh().await?;
    let mut events = load_events_by_tag(tag).await?;
    sort_by_start(&mut events, Utc::now().timestamp_millis());
    Ok(events)
}

#[derive(Debug, serde::Serialize)]
pub struct ReplayStats {
    pub ran_ms: i64,
    pub cursor_ms: Option<i64>,
    pub event_count: usize,
    pub pipeline: PipelineStats,
}

pub async fn force_replay() -> Result<ReplayStats> {
    let started = Utc::now().timestamp_millis();
    let pipeline = replay(true).await?.unwrap_or_default();
    let cursor_ms = get_meta("lastReplayEnd")
        .await?
        .and_then(|v| v.parse().ok());
    let event_count = crate::store::count_events().await?;
    Ok(ReplayStats {
        ran_ms: Utc::now().timestamp_millis() - started,
        cursor_ms,
        event_count,
        pipeline,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn to_event_requires_name_and_created_at() {
        let record = json!({"createdAt": "2026-08-01T00:00:00Z"});
        assert!(to_event(COLLECTION, "did:plc:x", "rk", None, &record).is_none());
        let record = json!({"name": "  ", "createdAt": "2026-08-01T00:00:00Z"});
        assert!(to_event(COLLECTION, "did:plc:x", "rk", None, &record).is_none());
        let record = json!({"name": "Show", "createdAt": "2026-08-01T00:00:00Z"});
        let e = to_event(COLLECTION, "did:plc:x", "rk", Some("cid1"), &record).expect("event");
        assert_eq!(e.uri, format!("at://did:plc:x/{COLLECTION}/rk"));
        assert_eq!(e.cid.as_deref(), Some("cid1"));
    }

    #[test]
    fn to_event_parses_mode_from_lexicon_ref_tail() {
        let record = json!({
            "name": "Show",
            "createdAt": "2026-08-01T00:00:00Z",
            "mode": "community.lexicon.calendar.event#hybrid"
        });
        let e = to_event(COLLECTION, "did:plc:x", "rk", None, &record).expect("event");
        assert_eq!(e.mode, Some(EventMode::Hybrid));
        let record = json!({
            "name": "Show",
            "createdAt": "2026-08-01T00:00:00Z",
            "mode": "something#unknown"
        });
        let e = to_event(COLLECTION, "did:plc:x", "rk", None, &record).expect("event");
        assert_eq!(e.mode, None);
    }

    #[test]
    fn to_event_coerces_locations_uris_tags() {
        let record = json!({
            "name": "Show",
            "createdAt": "2026-08-01T00:00:00Z",
            "locations": [
                {"name": "Berghain", "locality": "Berlin"},
                {"unrelated": true},
                "not-an-object"
            ],
            "uris": [{"uri": "https://x.test", "name": ""}, {"noUri": 1}],
            "tags": [" drone ", "drone", "", 42, "ambient"]
        });
        let e = to_event(COLLECTION, "did:plc:x", "rk", None, &record).expect("event");
        assert_eq!(e.locations.len(), 1);
        assert_eq!(e.locations[0].locality.as_deref(), Some("Berlin"));
        assert_eq!(e.uris.len(), 1);
        assert_eq!(e.uris[0].name, None);
        assert_eq!(e.tags, vec!["drone", "ambient"]);
    }

    #[test]
    fn to_event_keeps_a_location_whose_neighbouring_field_is_not_a_string() {
        let record = json!({
            "name": "Show",
            "createdAt": "2026-08-01T00:00:00Z",
            "locations": [
                {"name": "Fylkingen", "latitude": "59.315", "altitude": 12}
            ]
        });
        let e = to_event(COLLECTION, "did:plc:x", "rk", None, &record).expect("event");
        assert_eq!(e.locations.len(), 1);
        assert_eq!(e.locations[0].name.as_deref(), Some("Fylkingen"));
        assert_eq!(e.locations[0].latitude.as_deref(), Some("59.315"));
        assert_eq!(e.locations[0].altitude, None);
    }

    #[test]
    fn to_event_reads_an_h3_cell_only_from_a_tagged_entry() {
        let record = json!({
            "name": "Show",
            "createdAt": "2026-08-01T00:00:00Z",
            "locations": [
                {"$type": "community.lexicon.location.hthree", "value": "8a194ad3056ffff"},
                {"value": "not-a-cell"}
            ]
        });
        let e = to_event(COLLECTION, "did:plc:x", "rk", None, &record).expect("event");
        assert_eq!(e.locations.len(), 1);
        assert_eq!(e.locations[0].h3.as_deref(), Some("8a194ad3056ffff"));
    }

    #[test]
    fn to_event_parses_cover_image_from_media() {
        // Venue shape: blob under `image`, camelCase aspectRatio.
        let record = json!({
            "name": "Show",
            "createdAt": "2026-08-01T00:00:00Z",
            "media": [{
                "image": {"$type": "blob", "ref": {"$link": "bafy1"}, "mimeType": "image/jpeg"},
                "alt": "poster",
                "aspectRatio": {"width": 1200, "height": 800}
            }]
        });
        let e = to_event(COLLECTION, "did:plc:x", "rk", None, &record).expect("event");
        let img = e.image.expect("image");
        assert_eq!(img.cid, "bafy1");
        assert_eq!(img.alt.as_deref(), Some("poster"));
        assert_eq!(img.mime_type.as_deref(), Some("image/jpeg"));
        assert_eq!((img.width, img.height), (Some(1200), Some(800)));

        // Observed-on-jetstream shape: blob under `content`, snake_case ratio;
        // a non-image blob must not become the cover.
        let record = json!({
            "name": "Show",
            "createdAt": "2026-08-01T00:00:00Z",
            "media": [
                {"content": {"ref": {"$link": "bafyvid"}, "mimeType": "video/mp4"}},
                {"content": {"ref": {"$link": "bafy2"}, "mimeType": "image/png"},
                 "aspect_ratio": {"width": 100, "height": 50}}
            ]
        });
        let e = to_event(COLLECTION, "did:plc:x", "rk", None, &record).expect("event");
        let img = e.image.expect("image");
        assert_eq!(img.cid, "bafy2");
        assert_eq!((img.width, img.height), (Some(100), Some(50)));
    }

    #[tokio::test]
    async fn handle_message_ingests_extras_commits_and_remembers_repos() {
        let did = "did:plc:js-extras";
        let collections = event_collections();
        let mut latest = 0i64;
        let mut repos = BTreeSet::new();

        // Event create, then a sidecar for it, then the sidecar's delete.
        let event_msg = json!({
            "time_us": 10,
            "kind": "commit",
            "did": did,
            "commit": {
                "collection": COLLECTION,
                "rkey": "rk1",
                "operation": "create",
                "record": {"name": "Show", "createdAt": "2026-10-01T00:00:00Z",
                            "startsAt": "2099-01-01T00:00:00Z"}
            }
        });
        handle_message(
            &event_msg.to_string(),
            &collections,
            &mut latest,
            0,
            &mut repos,
        )
        .await;
        let extras_msg = json!({
            "time_us": 11,
            "kind": "commit",
            "did": did,
            "commit": {
                "collection": crate::backfill::EXTRAS_COLLECTION,
                "rkey": "rk1",
                "operation": "create",
                "record": {"artists": [{"name": "Ellen Arkbro"}]}
            }
        });
        handle_message(
            &extras_msg.to_string(),
            &collections,
            &mut latest,
            0,
            &mut repos,
        )
        .await;
        assert!(repos.contains(did));
        assert_eq!(latest, 11);

        let events = crate::store::load_all_events().await.unwrap();
        let ev = events.iter().find(|e| e.did == did).expect("event indexed");
        assert_eq!(
            ev.artists
                .as_ref()
                .and_then(|a| a.first())
                .map(|a| a.name.as_str()),
            Some("Ellen Arkbro")
        );

        let delete_msg = json!({
            "time_us": 12,
            "kind": "commit",
            "did": did,
            "commit": {
                "collection": crate::backfill::EXTRAS_COLLECTION,
                "rkey": "rk1",
                "operation": "delete"
            }
        });
        handle_message(
            &delete_msg.to_string(),
            &collections,
            &mut latest,
            0,
            &mut repos,
        )
        .await;
        let events = crate::store::load_all_events().await.unwrap();
        let ev = events.iter().find(|e| e.did == did).expect("event stays");
        assert!(ev.artists.is_none());
    }

    #[test]
    fn clamp_cursor_bounds_lookback_and_future() {
        let now = 1_700_000_000_000;
        let floor = now - 30 * DAY_MS;
        // Ancient cursor clamps to the lookback floor.
        assert_eq!(clamp_cursor_ms(Some(now - 400 * DAY_MS), now), floor);
        // Future cursor clamps to now.
        assert_eq!(clamp_cursor_ms(Some(now + DAY_MS), now), now);
        // In-window cursor passes through.
        assert_eq!(clamp_cursor_ms(Some(now - DAY_MS), now), now - DAY_MS);
        // No cursor: history-days default (30 == lookback floor).
        assert_eq!(clamp_cursor_ms(None, now), floor);
    }

    #[test]
    fn sort_by_start_buckets_upcoming_before_past() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-06-01T00:00:00Z")
            .unwrap()
            .timestamp_millis();
        let mk = |rkey: &str, starts: Option<&str>| {
            let record = json!({
                "name": rkey,
                "createdAt": "2026-01-01T00:00:00Z",
                "startsAt": starts,
            });
            to_event(COLLECTION, "did:plc:x", rkey, None, &record).expect("event")
        };
        let mut events = vec![
            mk("past", Some("2026-05-01T00:00:00Z")),
            mk("undated", None),
            mk("soon", Some("2026-06-02T00:00:00Z")),
            mk("later", Some("2026-07-01T00:00:00Z")),
        ];
        sort_by_start(&mut events, now);
        let order: Vec<&str> = events.iter().map(|e| e.rkey.as_str()).collect();
        assert_eq!(order, vec!["soon", "later", "undated", "past"]);
    }
}
