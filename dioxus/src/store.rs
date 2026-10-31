//! Redis-backed event store with an in-memory fallback. Key *shapes* follow
//! the TS app's `lib/events/store.ts` (`<prefix>:event:*`,
//! `<prefix>:events:by-start`, `<prefix>:tag:*`, `<prefix>:meta`), but the
//! default prefix is `venue:rs1` — an isolated keyspace. The TS store also
//! maintains feed/text/facet indexes and a cross-instance ingest lease that
//! this port does not yet write, so pointing both apps at one prefix would
//! corrupt those indexes; sharing a keyspace is deferred to the cutover issue.

use crate::types::{EventArtist, VenueEvent};
use anyhow::Result;
use chrono::DateTime;
use redis::AsyncCommands;
use redis::aio::ConnectionManager;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Mutex, OnceLock};
use tokio::sync::OnceCell;

/// Numeric env knob with a fallback; empty or non-numeric values fall back
/// rather than zeroing a cadence or cap.
pub(crate) fn env_u64(name: &str, default: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
}

pub(crate) const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// Oldest event time (ms) still accepted at ingest and kept by the trim —
/// shared by both so no path admits events the other would drop. Mirrors the
/// TS app's `ingestCutoffMs` (EVENT_MAX_AGE_DAYS, default 30).
pub(crate) fn ingest_cutoff_ms(now_ms: i64) -> i64 {
    let days = env_u64("EVENT_MAX_AGE_DAYS", 30).max(1) as i64;
    now_ms - days * DAY_MS
}

fn key_prefix() -> String {
    // Deliberately NOT the TS app's REDIS_KEY_PREFIX: sharing an env file
    // with the TS app must not collapse the two apps into one keyspace.
    std::env::var("VENUE_RS_KEY_PREFIX").unwrap_or_else(|_| "venue:rs1".to_owned())
}

// Its own knob, not the TS store's `REDIS_MAX_INDEXED`. The two apps share a
// redis instance but not a keyspace, and after VEN-971 they no longer want the
// same number: the TS store's cap had to rise above the network's event count
// so it stops evicting events that exist, while this twin is a parallel
// rebuild serving nobody yet and should not grow its footprint on the instance
// that just ran out of memory. One name with two defaults is worse than two
// names.
fn max_indexed() -> usize {
    env_u64("VENUE_RS_MAX_INDEXED", 5000) as usize
}

fn event_key(uri: &str) -> String {
    format!("{}:event:{uri}", key_prefix())
}

fn tag_key(tag: &str) -> String {
    format!("{}:tag:{}", key_prefix(), tag.to_lowercase())
}

fn order_key() -> String {
    format!("{}:events:by-start", key_prefix())
}

fn tag_set_key() -> String {
    format!("{}:tags", key_prefix())
}

fn meta_key() -> String {
    format!("{}:meta", key_prefix())
}

fn repos_key() -> String {
    format!("{}:repos", key_prefix())
}

fn repo_state_key() -> String {
    format!("{}:repo-state", key_prefix())
}

fn repo_synced_key() -> String {
    format!("{}:repo-synced", key_prefix())
}

/// Extras are keyed by the *event's* (did, rkey) — the sidecar's strong-ref
/// target — so the read-time join needs no index: an event row's own pair is
/// its extras key. Mirrors the TS `extrasKey` (VEN-847).
fn extras_key(did: &str, rkey: &str) -> String {
    format!("{}:extras:{did}:{rkey}", key_prefix())
}

fn extras_id(did: &str, rkey: &str) -> String {
    format!("{did}:{rkey}")
}

/// Cached DID→PDS resolution and the last fully-walked repo rev, like the TS
/// RepoState. Stored as a JSON field per DID in one hash.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pds: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pds_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rev: Option<String>,
}

/// The (did, rkey) pair an extras sidecar applies to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtrasTarget {
    pub did: String,
    pub rkey: String,
}

/// The other event-collection URIs that share this (did, rkey). Extras are
/// keyed collection-blind, so a sidecar may still belong to a same-rkey twin
/// (e.g. an event dual-published under community.lexicon and smokesignal)
/// after one copy is deleted — reclaiming it then would strip the survivor's
/// artists. Mirrors the TS store's indexed-twin probe.
fn twin_uris(did: &str, rkey: &str, deleted_uri: &str) -> Vec<String> {
    crate::jetstream::event_collections()
        .iter()
        .map(|c| format!("at://{did}/{c}/{rkey}"))
        .filter(|u| u != deleted_uri)
        .collect()
}

pub use crate::text::normalize_tags;

/// Lenient like the TS app's Date.parse: full RFC3339, offset-less
/// date-times (taken as UTC), and bare dates all parse; anything else is
/// "no date". Strictness here would reject real firehose records the TS
/// app indexes.
pub(crate) fn instant_ms(iso: &str) -> Option<i64> {
    let raw = iso.trim();
    if let Ok(d) = DateTime::parse_from_rfc3339(raw) {
        return Some(d.timestamp_millis());
    }
    for fmt in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"] {
        if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(raw, fmt) {
            return Some(naive.and_utc().timestamp_millis());
        }
    }
    if let Ok(date) = chrono::NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
        return Some(date.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
    }
    None
}

/// The time that decides whether an event is live: the later of its start and
/// end (a running multi-day event stays live), falling back to createdAt only
/// when the event carries no usable dates. Mirrors the TS app's eventTimeMs.
pub fn event_time_ms(e: &VenueEvent) -> Option<i64> {
    let max = [e.ends_at.as_deref(), e.starts_at.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(instant_ms)
        .max();
    max.or_else(|| instant_ms(&e.created_at))
}

/// Feed-order zset score: event time (max of start/end, else created), else 0.
pub fn order_score(e: &VenueEvent) -> i64 {
    event_time_ms(e).unwrap_or(0)
}

fn parse_event(raw: &str) -> Option<VenueEvent> {
    serde_json::from_str(raw).ok()
}

// ---------------------------------------------------------------------------
// In-memory fallback (no REDIS_URL): same semantics, process-local.
// ---------------------------------------------------------------------------

#[derive(Default)]
pub(crate) struct MemoryStore {
    by_uri: BTreeMap<String, VenueEvent>,
    tag_index: BTreeMap<String, BTreeSet<String>>,
    meta: BTreeMap<String, String>,
    repos: BTreeSet<String>,
    repo_states: BTreeMap<String, RepoState>,
    sync_times: BTreeMap<String, i64>,
    extras: BTreeMap<String, Vec<EventArtist>>,
}

impl MemoryStore {
    pub(crate) fn upsert(&mut self, event: VenueEvent) {
        if let Some(existing) = self.by_uri.get(&event.uri) {
            for t in &existing.tags {
                if let Some(set) = self.tag_index.get_mut(&t.to_lowercase()) {
                    set.remove(&event.uri);
                }
            }
        }
        for t in &event.tags {
            self.tag_index
                .entry(t.to_lowercase())
                .or_default()
                .insert(event.uri.clone());
        }
        self.by_uri.insert(event.uri.clone(), event);
    }

    pub(crate) fn delete(&mut self, uri: &str) {
        if let Some(existing) = self.by_uri.remove(uri) {
            for t in &existing.tags {
                if let Some(set) = self.tag_index.get_mut(&t.to_lowercase()) {
                    set.remove(uri);
                }
            }
            // Extras keys are only ever reclaimed alongside their indexed
            // event (the backfill's orphan-guard relies on this invariant) —
            // and only when no same-rkey twin in another event collection
            // still overlays the sidecar.
            let twin_indexed = twin_uris(&existing.did, &existing.rkey, uri)
                .iter()
                .any(|u| self.by_uri.contains_key(u));
            if !twin_indexed {
                self.extras
                    .remove(&extras_id(&existing.did, &existing.rkey));
            }
        }
    }

    pub(crate) fn load_all(&self) -> Vec<VenueEvent> {
        self.by_uri.values().cloned().collect()
    }

    pub(crate) fn by_tag(&self, tag: &str) -> Vec<VenueEvent> {
        let Some(uris) = self.tag_index.get(&tag.to_lowercase()) else {
            return vec![];
        };
        uris.iter()
            .filter_map(|u| self.by_uri.get(u).cloned())
            .collect()
    }

    pub(crate) fn trim(&mut self, max: usize) {
        if self.by_uri.len() <= max {
            return;
        }
        let mut all = self.load_all();
        all.sort_by_key(|e| std::cmp::Reverse(order_score(e)));
        let drop: Vec<String> = all[max..].iter().map(|e| e.uri.clone()).collect();
        for uri in drop {
            self.delete(&uri);
        }
    }

    pub(crate) fn overlay(&self, event: VenueEvent) -> VenueEvent {
        let sidecar = self
            .extras
            .get(&extras_id(&event.did, &event.rkey))
            .cloned();
        overlay_artists(event, sidecar)
    }

    pub(crate) fn trim_aged(&mut self, cutoff_ms: i64) {
        let aged: Vec<String> = self
            .by_uri
            .values()
            .filter(|e| order_score(e) < cutoff_ms)
            .map(|e| e.uri.clone())
            .collect();
        for uri in aged {
            self.delete(&uri);
        }
    }
}

fn memory() -> &'static Mutex<MemoryStore> {
    static MEMORY: OnceLock<Mutex<MemoryStore>> = OnceLock::new();
    MEMORY.get_or_init(|| Mutex::new(MemoryStore::default()))
}

fn mem_lock() -> std::sync::MutexGuard<'static, MemoryStore> {
    // A poisoned lock only means another thread panicked mid-write; the
    // store itself is still structurally sound for this best-effort cache.
    memory().lock().unwrap_or_else(|p| p.into_inner())
}

// ---------------------------------------------------------------------------
// Redis client
// ---------------------------------------------------------------------------

async fn get_client() -> Result<Option<ConnectionManager>> {
    // ConnectionManager reconnects after dropped sockets, so one redis
    // restart doesn't poison the cached handle for the process lifetime.
    static CLIENT: OnceCell<Option<ConnectionManager>> = OnceCell::const_new();
    let con = CLIENT
        .get_or_try_init(|| async {
            let Ok(url) = std::env::var("REDIS_URL") else {
                return Ok::<_, anyhow::Error>(None);
            };
            let client = redis::Client::open(url)?;
            let con = client.get_connection_manager().await?;
            Ok(Some(con))
        })
        .await?;
    Ok(con.clone())
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

pub async fn upsert_event(event: &VenueEvent) -> Result<()> {
    let mut with_tags = event.clone();
    with_tags.tags = normalize_tags(&event.tags);
    let score = order_score(&with_tags);

    let Some(mut redis) = get_client().await? else {
        mem_lock().upsert(with_tags);
        return Ok(());
    };

    let existing: Option<String> = redis.get(event_key(&event.uri)).await?;
    let existing = existing.as_deref().and_then(parse_event);

    let mut pipe = redis::pipe();
    if let Some(prev) = &existing {
        for t in &prev.tags {
            pipe.srem(tag_key(t), &event.uri).ignore();
        }
    }
    pipe.set(event_key(&event.uri), serde_json::to_string(&with_tags)?)
        .ignore();
    pipe.zadd(order_key(), &event.uri, score).ignore();
    for t in &with_tags.tags {
        pipe.sadd(tag_key(t), &event.uri).ignore();
        pipe.sadd(tag_set_key(), t).ignore();
    }
    pipe.query_async::<()>(&mut redis).await?;
    Ok(())
}

pub async fn delete_event(uri: &str) -> Result<()> {
    let Some(mut redis) = get_client().await? else {
        mem_lock().delete(uri);
        return Ok(());
    };
    let existing: Option<String> = redis.get(event_key(uri)).await?;
    let existing = existing.as_deref().and_then(parse_event);
    let mut pipe = redis::pipe();
    pipe.del(event_key(uri)).ignore();
    pipe.zrem(order_key(), uri).ignore();
    if let Some(prev) = &existing {
        for t in &prev.tags {
            pipe.srem(tag_key(t), uri).ignore();
        }
        // Reclaim the sidecar with its event (see MemoryStore::delete),
        // unless a same-rkey twin in another event collection still owns it.
        if !twin_indexed(&mut redis, &prev.did, &prev.rkey, uri, &BTreeSet::new()).await? {
            pipe.del(extras_key(&prev.did, &prev.rkey)).ignore();
        }
    }
    pipe.query_async::<()>(&mut redis).await?;
    Ok(())
}

/// Whether any same-rkey event in another collection is still indexed (see
/// twin_uris). `excluded` holds URIs being removed in the same batch — those
/// don't count as survivors.
async fn twin_indexed(
    redis: &mut ConnectionManager,
    did: &str,
    rkey: &str,
    deleted_uri: &str,
    excluded: &BTreeSet<&String>,
) -> Result<bool> {
    let keys: Vec<String> = twin_uris(did, rkey, deleted_uri)
        .into_iter()
        .filter(|u| !excluded.contains(u))
        .map(|u| event_key(&u))
        .collect();
    if keys.is_empty() {
        return Ok(false);
    }
    let found: i64 = redis.exists(&keys).await?;
    Ok(found > 0)
}

/// MGET event payloads for a uri list, skipping missing/unparseable blobs.
async fn fetch_by_uris(
    redis: &mut ConnectionManager,
    uris: &[String],
) -> Result<Vec<Option<VenueEvent>>> {
    if uris.is_empty() {
        return Ok(vec![]);
    }
    let keys: Vec<String> = uris.iter().map(|u| event_key(u)).collect();
    let values: Vec<Option<String>> = redis.mget(&keys).await?;
    Ok(values
        .into_iter()
        .map(|v| v.as_deref().and_then(parse_event))
        .collect())
}

async fn remove_uris(redis: &mut ConnectionManager, stale: &[String]) -> Result<()> {
    if stale.is_empty() {
        return Ok(());
    }
    let events = fetch_by_uris(redis, stale).await?;
    let batch: BTreeSet<&String> = stale.iter().collect();

    // One batched existence probe for every twin candidate in the whole
    // batch (a per-event round trip would make large trims O(N) in redis
    // RTTs). A twin being removed in this same batch doesn't keep the
    // sidecar alive; only a surviving one does (see twin_uris).
    let mut candidates: BTreeSet<String> = BTreeSet::new();
    for (uri, event) in stale.iter().zip(events.iter()) {
        if let Some(ev) = event {
            candidates.extend(
                twin_uris(&ev.did, &ev.rkey, uri)
                    .into_iter()
                    .filter(|u| !batch.contains(u)),
            );
        }
    }
    let candidates: Vec<String> = candidates.into_iter().collect();
    let mut surviving: BTreeSet<&String> = BTreeSet::new();
    if !candidates.is_empty() {
        let keys: Vec<String> = candidates.iter().map(|u| event_key(u)).collect();
        let values: Vec<Option<String>> = redis.mget(&keys).await?;
        for (uri, value) in candidates.iter().zip(values) {
            if value.is_some() {
                surviving.insert(uri);
            }
        }
    }

    let mut pipe = redis::pipe();
    for (uri, event) in stale.iter().zip(events) {
        pipe.del(event_key(uri)).ignore();
        pipe.zrem(order_key(), uri).ignore();
        if let Some(ev) = event {
            for t in &ev.tags {
                pipe.srem(tag_key(t), uri).ignore();
            }
            let survivor = twin_uris(&ev.did, &ev.rkey, uri)
                .iter()
                .any(|u| surviving.contains(u));
            if !survivor {
                pipe.del(extras_key(&ev.did, &ev.rkey)).ignore();
            }
        }
    }
    pipe.query_async::<()>(redis).await?;
    Ok(())
}

/// Age pass (drop events past the ingest horizon — scores are event-time ms)
/// then capacity pass, like the TS trimStore.
pub async fn trim_store(now_ms: i64) -> Result<()> {
    let max = max_indexed();
    let cutoff = ingest_cutoff_ms(now_ms);
    let Some(mut redis) = get_client().await? else {
        let mut m = mem_lock();
        m.trim_aged(cutoff);
        m.trim(max);
        return Ok(());
    };
    let aged: Vec<String> = redis
        .zrangebyscore(order_key(), "-inf", (cutoff - 1).to_string())
        .await?;
    remove_uris(&mut redis, &aged).await?;
    let size: usize = redis.zcard(order_key()).await?;
    if size <= max {
        return Ok(());
    }
    let excess = size - max;
    let stale: Vec<String> = redis.zrange(order_key(), 0, excess as isize - 1).await?;
    remove_uris(&mut redis, &stale).await?;
    Ok(())
}

/// Cheap store-size probe for freshness checks (ZCARD, not a full load).
pub async fn count_events() -> Result<usize> {
    let Some(mut redis) = get_client().await? else {
        return Ok(mem_lock().by_uri.len());
    };
    let size: usize = redis.zcard(order_key()).await?;
    Ok(size)
}

/// Read-time join: overlay sidecar artists onto events without mutating the
/// stored records. A present sidecar wins (it is the artists' only source of
/// truth); an absent one keeps whatever the event already carried. Mirrors
/// the TS `withExtrasArtists`.
fn overlay_artists(event: VenueEvent, sidecar: Option<Vec<EventArtist>>) -> VenueEvent {
    match sidecar {
        Some(artists) if !artists.is_empty() => VenueEvent {
            artists: Some(artists),
            ..event
        },
        _ => event,
    }
}

async fn overlay_extras(
    redis: &mut ConnectionManager,
    events: Vec<VenueEvent>,
) -> Result<Vec<VenueEvent>> {
    if events.is_empty() {
        return Ok(events);
    }
    let keys: Vec<String> = events.iter().map(|e| extras_key(&e.did, &e.rkey)).collect();
    let values: Vec<Option<String>> = redis.mget(&keys).await?;
    Ok(events
        .into_iter()
        .zip(values)
        .map(|(e, raw)| {
            let sidecar = raw.as_deref().and_then(|r| serde_json::from_str(r).ok());
            overlay_artists(e, sidecar)
        })
        .collect())
}

pub async fn load_all_events() -> Result<Vec<VenueEvent>> {
    let Some(mut redis) = get_client().await? else {
        let m = mem_lock();
        return Ok(m.load_all().into_iter().map(|e| m.overlay(e)).collect());
    };
    let uris: Vec<String> = redis.zrevrange(order_key(), 0, -1).await?;
    let events = fetch_by_uris(&mut redis, &uris).await?;
    overlay_extras(&mut redis, events.into_iter().flatten().collect()).await
}

pub async fn load_events_by_tag(tag: &str) -> Result<Vec<VenueEvent>> {
    let t = tag.trim();
    if t.is_empty() {
        return Ok(vec![]);
    }
    let Some(mut redis) = get_client().await? else {
        let m = mem_lock();
        return Ok(m.by_tag(t).into_iter().map(|e| m.overlay(e)).collect());
    };
    let uris: Vec<String> = redis.smembers(tag_key(t)).await?;
    let events = fetch_by_uris(&mut redis, &uris).await?;
    overlay_extras(&mut redis, events.into_iter().flatten().collect()).await
}

pub async fn set_meta(field: &str, value: &str) -> Result<()> {
    let Some(mut redis) = get_client().await? else {
        mem_lock().meta.insert(field.to_owned(), value.to_owned());
        return Ok(());
    };
    redis.hset::<_, _, _, ()>(meta_key(), field, value).await?;
    Ok(())
}

pub async fn get_meta(field: &str) -> Result<Option<String>> {
    let Some(mut redis) = get_client().await? else {
        return Ok(mem_lock().meta.get(field).cloned());
    };
    let v: Option<String> = redis.hget(meta_key(), field).await?;
    Ok(v)
}

// ---------------------------------------------------------------------------
// Known repos, repo state, sync stamps (backfill bookkeeping)
// ---------------------------------------------------------------------------

/// Register DIDs as known publishers; one batched SADD, idempotent.
pub async fn add_known_repos(dids: &[String]) -> Result<()> {
    let dids: Vec<&String> = dids.iter().filter(|d| !d.trim().is_empty()).collect();
    if dids.is_empty() {
        return Ok(());
    }
    let Some(mut redis) = get_client().await? else {
        let mut m = mem_lock();
        for d in dids {
            m.repos.insert(d.clone());
        }
        return Ok(());
    };
    redis.sadd::<_, _, ()>(repos_key(), &dids).await?;
    Ok(())
}

pub async fn get_known_repos() -> Result<Vec<String>> {
    let Some(mut redis) = get_client().await? else {
        return Ok(mem_lock().repos.iter().cloned().collect());
    };
    let repos: Vec<String> = redis.smembers(repos_key()).await?;
    Ok(repos)
}

pub async fn get_repo_state(did: &str) -> Result<RepoState> {
    let Some(mut redis) = get_client().await? else {
        return Ok(mem_lock().repo_states.get(did).cloned().unwrap_or_default());
    };
    let raw: Option<String> = redis.hget(repo_state_key(), did).await?;
    Ok(raw
        .as_deref()
        .and_then(|r| serde_json::from_str(r).ok())
        .unwrap_or_default())
}

pub async fn set_repo_state(did: &str, state: &RepoState) -> Result<()> {
    let Some(mut redis) = get_client().await? else {
        mem_lock().repo_states.insert(did.to_owned(), state.clone());
        return Ok(());
    };
    redis
        .hset::<_, _, _, ()>(repo_state_key(), did, serde_json::to_string(state)?)
        .await?;
    Ok(())
}

/// Last sweep stamp per DID (ms since epoch); drives the due-selection.
pub async fn get_repo_sync_times() -> Result<BTreeMap<String, i64>> {
    let Some(mut redis) = get_client().await? else {
        return Ok(mem_lock().sync_times.clone());
    };
    let raw: BTreeMap<String, String> = redis.hgetall(repo_synced_key()).await?;
    Ok(raw
        .into_iter()
        .filter_map(|(k, v)| v.parse().ok().map(|ms| (k, ms)))
        .collect())
}

pub async fn mark_repo_synced(did: &str, at_ms: i64) -> Result<()> {
    let Some(mut redis) = get_client().await? else {
        mem_lock().sync_times.insert(did.to_owned(), at_ms);
        return Ok(());
    };
    redis
        .hset::<_, _, _, ()>(repo_synced_key(), did, at_ms.to_string())
        .await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Extras sidecars (artists)
// ---------------------------------------------------------------------------

/// Write (or, for an empty artist list, delete) the extras sidecar for an
/// event. An empty sidecar is a delete, not a synced record — mirrors the TS
/// upsertExtras.
pub async fn upsert_extras(target: &ExtrasTarget, artists: &[EventArtist]) -> Result<()> {
    if artists.is_empty() {
        return delete_extras(target).await;
    }
    let Some(mut redis) = get_client().await? else {
        mem_lock()
            .extras
            .insert(extras_id(&target.did, &target.rkey), artists.to_vec());
        return Ok(());
    };
    redis
        .set::<_, _, ()>(
            extras_key(&target.did, &target.rkey),
            serde_json::to_string(artists)?,
        )
        .await?;
    Ok(())
}

pub async fn delete_extras(target: &ExtrasTarget) -> Result<()> {
    let Some(mut redis) = get_client().await? else {
        mem_lock()
            .extras
            .remove(&extras_id(&target.did, &target.rkey));
        return Ok(());
    };
    redis
        .del::<_, ()>(extras_key(&target.did, &target.rkey))
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::EventSource;

    fn event(uri: &str, tags: &[&str], starts_at: Option<&str>) -> VenueEvent {
        VenueEvent {
            uri: uri.to_owned(),
            cid: None,
            did: "did:plc:test".into(),
            rkey: uri.rsplit('/').next().unwrap_or("rk").to_owned(),
            name: format!("Event {uri}"),
            description: None,
            created_at: "2026-08-01T00:00:00.000Z".into(),
            starts_at: starts_at.map(str::to_owned),
            ends_at: None,
            mode: None,
            status: None,
            locations: vec![],
            uris: vec![],
            tags: tags.iter().map(|t| (*t).to_owned()).collect(),
            image: None,
            artists: None,
            source: EventSource::Atproto,
        }
    }

    #[test]
    fn upsert_moves_tag_index_entries_on_retag() {
        let mut m = MemoryStore::default();
        m.upsert(event("at://a/1", &["Drone"], None));
        assert_eq!(m.by_tag("drone").len(), 1);
        m.upsert(event("at://a/1", &["ambient"], None));
        assert_eq!(m.by_tag("drone").len(), 0);
        assert_eq!(m.by_tag("AMBIENT").len(), 1);
    }

    #[test]
    fn delete_removes_event_and_tag_entries() {
        let mut m = MemoryStore::default();
        m.upsert(event("at://a/1", &["drone"], None));
        m.delete("at://a/1");
        assert!(m.load_all().is_empty());
        assert!(m.by_tag("drone").is_empty());
    }

    #[test]
    fn trim_drops_oldest_beyond_cap() {
        let mut m = MemoryStore::default();
        m.upsert(event("at://a/1", &[], Some("2026-01-01T00:00:00Z")));
        m.upsert(event("at://a/2", &[], Some("2026-02-01T00:00:00Z")));
        m.upsert(event("at://a/3", &[], Some("2026-03-01T00:00:00Z")));
        m.trim(2);
        let mut uris: Vec<String> = m.load_all().into_iter().map(|e| e.uri).collect();
        uris.sort();
        assert_eq!(uris, vec!["at://a/2", "at://a/3"]);
    }

    #[test]
    fn order_score_prefers_start_then_created() {
        let e = event("at://a/1", &[], Some("2026-03-01T00:00:00Z"));
        assert_eq!(
            order_score(&e),
            DateTime::parse_from_rfc3339("2026-03-01T00:00:00Z")
                .unwrap()
                .timestamp_millis()
        );
        let e = event("at://a/2", &[], None);
        assert_eq!(
            order_score(&e),
            DateTime::parse_from_rfc3339("2026-08-01T00:00:00.000Z")
                .unwrap()
                .timestamp_millis()
        );
    }

    #[test]
    fn event_time_is_latest_of_start_and_end() {
        // A running multi-day event stays live: end wins over start.
        let mut e = event("at://a/1", &[], Some("2026-01-01T00:00:00Z"));
        e.ends_at = Some("2026-03-01T00:00:00Z".into());
        assert_eq!(event_time_ms(&e), instant_ms("2026-03-01T00:00:00Z"));
        // A broken endsAt predating startsAt cannot drop an upcoming show.
        e.ends_at = Some("2025-01-01T00:00:00Z".into());
        assert_eq!(event_time_ms(&e), instant_ms("2026-01-01T00:00:00Z"));
    }

    #[test]
    fn trim_aged_drops_events_past_the_horizon() {
        let mut m = MemoryStore::default();
        m.upsert(event("at://a/old", &["x"], Some("2025-01-01T00:00:00Z")));
        m.upsert(event("at://a/new", &[], Some("2026-10-01T00:00:00Z")));
        let cutoff = instant_ms("2026-01-01T00:00:00Z").unwrap();
        m.trim_aged(cutoff);
        let uris: Vec<String> = m.load_all().into_iter().map(|e| e.uri).collect();
        assert_eq!(uris, vec!["at://a/new"]);
        assert!(m.by_tag("x").is_empty());
    }

    #[test]
    fn deleting_an_event_reclaims_its_extras() {
        let mut m = MemoryStore::default();
        let mut e = event("at://did:plc:test/c/rk-x", &[], None);
        e.rkey = "rk-x".into();
        m.upsert(e.clone());
        m.extras.insert(
            extras_id("did:plc:test", "rk-x"),
            vec![EventArtist {
                name: "Kali Malone".into(),
                order: 0,
                url: None,
                image: None,
                uri: None,
            }],
        );
        assert_eq!(m.overlay(e.clone()).artists.as_ref().map(Vec::len), Some(1));
        m.delete(&e.uri);
        assert!(m.extras.is_empty());
    }

    #[test]
    fn surviving_same_rkey_twin_keeps_the_extras() {
        let mut m = MemoryStore::default();
        let twin_a = format!("at://did:plc:test/{}/rk-twin", crate::jetstream::COLLECTION);
        let twin_b = format!(
            "at://did:plc:test/{}/rk-twin",
            crate::jetstream::SMOKESIGNAL_COLLECTION
        );
        for uri in [&twin_a, &twin_b] {
            let mut e = event(uri, &[], None);
            e.rkey = "rk-twin".into();
            m.upsert(e);
        }
        m.extras.insert(
            extras_id("did:plc:test", "rk-twin"),
            vec![EventArtist {
                name: "Kali Malone".into(),
                order: 0,
                url: None,
                image: None,
                uri: None,
            }],
        );
        // Deleting one copy keeps the sidecar for the survivor...
        m.delete(&twin_b);
        assert!(!m.extras.is_empty());
        // ...and deleting the last copy reclaims it.
        m.delete(&twin_a);
        assert!(m.extras.is_empty());
    }

    #[test]
    fn normalize_tags_trims_and_dedupes() {
        let tags: Vec<String> = ["  drone ", "drone", "", "ambient"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        assert_eq!(normalize_tags(&tags), vec!["drone", "ambient"]);
    }
}
