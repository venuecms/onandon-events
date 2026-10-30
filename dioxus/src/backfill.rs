//! Direct-from-PDS backfill, ported from the TS app's `lib/events/backfill.ts`
//! (the same method contrail/atmo-events uses). Jetstream only carries a
//! repo's commits while the firehose happens to be replaying them and drops
//! anything older than its retention, so events published outside a replay
//! window never surface. Reading each repo's history with
//! `com.atproto.repo.listRecords` is retention-independent and deterministic.
//!
//! Deliberate divergence from the TS file: no handle resolution (the
//! known-repo set only ever holds DIDs) and no venue-presence heal (this port
//! has no venues feature yet — cutover issue).
//!
//! The XRPC calls and DID resolution ride atrium's typed clients (see
//! atproto.rs); the orchestration — pagination failure semantics, the PDS
//! TTL, the rev skip, sweep scheduling, the extras sidecar — stays ours.

use crate::atproto::Atproto;
use crate::jetstream::to_event;
use crate::store::{
    ExtrasTarget, RepoState, get_known_repos, get_repo_state, get_repo_sync_times,
    ingest_cutoff_ms, mark_repo_synced, set_repo_state, upsert_event, upsert_extras,
};
use crate::store::{env_u64, event_time_ms};
use crate::types::EventArtist;
use atrium_api::com::atproto::repo::list_records;
use atrium_api::com::atproto::sync::get_latest_commit;
use atrium_api::types::LimitedNonZeroU8;
use atrium_api::types::string::{AtIdentifier, Did, Nsid};
use atrium_xrpc::error::{Error as XrpcError, XrpcErrorKind};
use futures_util::stream::{self, StreamExt};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

pub const EXTRAS_COLLECTION: &str = "com.venuecms.event.extras";

// The lexicon maximum, as the lexicon's own type so an atrium bump that
// lowers the bound fails to compile instead of panicking mid-sweep.
const PAGE_LIMIT: LimitedNonZeroU8<100> = LimitedNonZeroU8::MAX;
const BACKFILL_CONCURRENCY: usize = 4;

fn max_pages() -> usize {
    env_u64("BACKFILL_MAX_PAGES", 50) as usize
}

/// How long a cached DID→PDS resolution is trusted before the DID document is
/// consulted again (bounds how long a repo migration can go unnoticed).
fn pds_ttl_ms() -> i64 {
    env_u64("BACKFILL_PDS_TTL_MS", 24 * 60 * 60 * 1000) as i64
}

fn resync_ms() -> i64 {
    env_u64("BACKFILL_RESYNC_MS", 6 * 60 * 60 * 1000) as i64
}

fn batch_size() -> usize {
    env_u64("BACKFILL_BATCH_SIZE", 50) as usize
}

fn failure_retry_ms() -> i64 {
    env_u64("BACKFILL_RETRY_MS", 15 * 60 * 1000) as i64
}

// ---------------------------------------------------------------------------
// Extras sidecar parsing (TS parse.ts extrasTarget / toArtists)
// ---------------------------------------------------------------------------

fn clean_str(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// Parse `at://did/collection/rkey`; anything malformed is None.
pub fn parse_at_uri(uri: &str) -> Option<(String, String, String)> {
    let rest = uri.strip_prefix("at://")?;
    let mut parts = rest.split('/');
    let (did, collection, rkey) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some()
        || !did.starts_with("did:")
        || collection.is_empty()
        || rkey.is_empty()
    {
        return None;
    }
    Some((did.to_owned(), collection.to_owned(), rkey.to_owned()))
}

/// The (did, rkey) an extras sidecar applies to: the `event` strong ref's
/// pair when present, otherwise the sidecar's own. A malformed at:// ref
/// resolves to no target at all and the record is dropped — writing it under
/// the sidecar's own key would attach artists to the wrong event.
pub fn extras_target(did: &str, rkey: &str, record: &Value) -> Option<ExtrasTarget> {
    if let Some(ref_uri) = clean_str(record.get("event"))
        && ref_uri.starts_with("at://")
    {
        let (did, _, rkey) = parse_at_uri(&ref_uri)?;
        return Some(ExtrasTarget { did, rkey });
    }
    Some(ExtrasTarget {
        did: did.to_owned(),
        rkey: rkey.to_owned(),
    })
}

/// Artists from a sidecar record: name required, order defaults to array
/// position, sorted by order. Mirrors the TS toArtists.
pub fn to_artists(value: Option<&Value>) -> Vec<EventArtist> {
    let Some(arr) = value.and_then(Value::as_array) else {
        return vec![];
    };
    let mut out: Vec<EventArtist> = arr
        .iter()
        .enumerate()
        .filter_map(|(i, raw)| {
            let r = raw.as_object()?;
            let name = clean_str(r.get("name"))?;
            Some(EventArtist {
                name,
                order: r.get("order").and_then(Value::as_i64).unwrap_or(i as i64),
                url: clean_str(r.get("url")),
                image: clean_str(r.get("image")),
                uri: clean_str(r.get("uri")),
            })
        })
        .collect();
    out.sort_by_key(|a| a.order);
    out
}

// ---------------------------------------------------------------------------
// Typed XRPC calls (atrium-api) under our pagination/error semantics
// ---------------------------------------------------------------------------

struct CommitProbe {
    rev: Option<String>,
    /// This host does not hold the repo (it may have migrated — re-resolve).
    repo_missing: bool,
    /// The account is unavailable wherever it lives (deactivated/taken down);
    /// re-resolving returns the same host and walking it is wasted work.
    repo_gone: bool,
}

/// Current repo rev from com.atproto.sync.getLatestCommit, with the TS
/// error-name semantics: only an explicit "not here"/"gone" answer
/// invalidates anything; transient failures (timeout, 429, 5xx, a PDS that
/// doesn't route the endpoint) keep the cached endpoint and fall back to a
/// full walk. One deliberate divergence from the TS pipeline: RepoSuspended
/// also counts as gone — walking a suspended repo fails anyway, and the
/// failure-horizon stamp retries it either way, so skipping the walk loses
/// nothing when the suspension lifts.
async fn latest_commit_rev(pds: &str, did: &Did, atp: &Atproto) -> CommitProbe {
    // Typed params and typed error classification, lenient output: the
    // reference PDS emits rev as a 13-char TID next to a cid, but the old
    // probe read rev as a plain string from an unconditionally-parsed body —
    // a strict output parse would turn any deviation into "transient", never
    // obtain a rev, and silently re-walk the repo in full on every sweep.
    let result = atp
        .xrpc_get::<_, get_latest_commit::Error>(
            pds,
            get_latest_commit::NSID,
            get_latest_commit::Parameters::from(get_latest_commit::ParametersData {
                did: did.clone(),
            }),
        )
        .await;
    match result {
        Ok(body) => CommitProbe {
            rev: clean_str(body.get("rev")),
            repo_missing: false,
            repo_gone: false,
        },
        Err(XrpcError::XrpcResponse(err)) => {
            use get_latest_commit::Error as E;
            // Exhaustive over the typed error enum so an atrium upgrade that
            // adds a variant forces a classification decision here. The
            // Undefined arm re-checks the same names by string: a body whose
            // `message` isn't a string fails the typed parse but still names
            // its error.
            let (gone, missing) = match &err.error {
                Some(XrpcErrorKind::Custom(
                    E::RepoDeactivated(_) | E::RepoTakendown(_) | E::RepoSuspended(_),
                )) => (true, true),
                Some(XrpcErrorKind::Custom(E::RepoNotFound(_))) => (false, true),
                Some(XrpcErrorKind::Undefined(body)) => match body.error.as_deref() {
                    Some(
                        "AccountDeactivated" | "RepoDeactivated" | "RepoTakendown"
                        | "RepoSuspended",
                    ) => (true, true),
                    Some("RepoNotFound") => (false, true),
                    _ => (false, false),
                },
                None => (false, false),
            };
            let gone = gone || err.status.as_u16() == 410;
            CommitProbe {
                rev: None,
                repo_missing: missing || gone,
                repo_gone: gone,
            }
        }
        Err(_) => CommitProbe {
            rev: None,
            repo_missing: false,
            repo_gone: false,
        },
    }
}

struct RawRecord {
    uri: String,
    cid: Option<String>,
    value: Value,
}

/// Every record in a repo collection, following listRecords pagination. Rows
/// parse per-record (a malformed record skips, never fails its page — record
/// values are user-authored, and float coordinates or odd fields must ingest
/// here exactly as they do on the live jetstream path); the walk-level
/// failure semantics live in paginate_xrpc.
async fn list_all_records(
    pds: &str,
    did: &Did,
    collection: &str,
    atp: &Atproto,
) -> (Vec<RawRecord>, bool) {
    // A collection that isn't a valid NSID can't be asked of the PDS at all;
    // surface it as the failed walk its HTTP 400 would have been — and say
    // so, because the symptom (no repo ever stamping complete) appears two
    // layers away from the JETSTREAM_COLLECTIONS typo that causes it.
    let Ok(nsid) = Nsid::new(collection.to_owned()) else {
        eprintln!(
            "backfill: '{collection}' is not a valid NSID; every walk will fail until JETSTREAM_COLLECTIONS is fixed"
        );
        return (vec![], true);
    };
    let (rows, failed) = atp
        .paginate_xrpc(
            pds,
            list_records::NSID,
            "records",
            max_pages(),
            |cursor| -> list_records::Parameters {
                list_records::ParametersData {
                    collection: nsid.clone(),
                    cursor,
                    limit: Some(PAGE_LIMIT),
                    repo: AtIdentifier::Did(did.clone()),
                    reverse: None,
                }
                .into()
            },
        )
        .await;
    let records = rows
        .into_iter()
        .filter_map(|rec| {
            let Value::Object(mut rec) = rec else {
                return None;
            };
            let uri = clean_str(rec.get("uri"))?;
            Some(RawRecord {
                uri,
                cid: clean_str(rec.get("cid")),
                value: rec.remove("value").unwrap_or(Value::Null),
            })
        })
        .collect();
    (records, failed)
}

// ---------------------------------------------------------------------------
// Repo backfill
// ---------------------------------------------------------------------------

#[derive(Debug, Default)]
pub struct RepoBackfillResult {
    pub events: usize,
    pub extras: usize,
    /// Records that parsed fine but fell outside the ingest horizon.
    pub skipped: usize,
    /// Every walk finished without a fetch failure; only then is the rev
    /// stamped, so a missed tail is re-pulled instead of skipped forever.
    pub complete: bool,
    /// The repo's latest commit rev matches the last complete walk's —
    /// nothing to re-pull.
    pub unchanged: bool,
    pub error: Option<&'static str>,
}

/// Backfill one repo: its calendar events and, if present, its
/// com.venuecms.event.extras sidecars. The repo-state cache keeps the sweep
/// incremental: the DID→PDS resolution is reused across sweeps, and a repo
/// whose latest commit rev matches the last complete walk's is skipped
/// without touching listRecords at all.
pub async fn backfill_repo(did: &str, atp: &Atproto, cutoff_ms: i64) -> RepoBackfillResult {
    let mut result = RepoBackfillResult::default();
    let Ok(did) = Did::new(did.to_owned()) else {
        result.error = Some("invalid-did");
        return result;
    };

    let state = get_repo_state(&did).await.unwrap_or_default();
    let now_ms = chrono::Utc::now().timestamp_millis();

    // Probe the cached PDS first — but only while its resolution is fresh. A
    // migrated repo's old host can keep answering getLatestCommit with a
    // frozen rev indefinitely, so without the TTL the DID document would
    // never be consulted again. A probe that says the repo isn't on this
    // host re-resolves immediately; a transient probe failure keeps the
    // cached endpoint and walks instead.
    let mut pds: Option<String> = None;
    let mut pds_at = state.pds_at.unwrap_or(0);
    let mut rev: Option<String> = None;
    let mut probed_pds: Option<String> = None;
    let mut probe_said_gone = false;
    if let Some(cached) = &state.pds
        && now_ms - pds_at < pds_ttl_ms()
    {
        probed_pds = Some(cached.clone());
        let probe = latest_commit_rev(cached, &did, atp).await;
        if probe.repo_gone {
            result.error = Some("repo-unavailable");
            return result;
        }
        if probe.repo_missing {
            probe_said_gone = true;
        } else {
            pds = Some(cached.clone());
            rev = probe.rev;
        }
    }
    if pds.is_none() {
        if let Some(resolved) = atp.resolve_pds(&did).await {
            pds_at = now_ms;
            // Skip the second probe when resolution landed on the host that
            // just answered — the answer wouldn't change.
            if probed_pds.as_deref() != Some(resolved.as_str()) {
                let probe = latest_commit_rev(&resolved, &did, atp).await;
                if probe.repo_gone {
                    result.error = Some("repo-unavailable");
                    return result;
                }
                rev = probe.rev;
            }
            pds = Some(resolved);
        } else if state.pds.is_some() && !probe_said_gone {
            // A PLC outage is no reason to drop a known-good endpoint: keep
            // walking the cached PDS and leave pds_at untouched so the
            // re-resolution is retried next sweep.
            pds = state.pds.clone();
        } else {
            result.error = Some("unresolved-pds");
            return result;
        }
    }
    let pds = pds.expect("pds resolved above");

    // Unchanged since the last complete walk: nothing to re-pull. The rev
    // only ever comes from a probe made *before* its walk, so commits that
    // raced the walk surface as a rev change on the next sweep.
    if rev.is_some() && state.rev == rev {
        result.complete = true;
        result.unchanged = true;
        let next = RepoState {
            pds: Some(pds),
            pds_at: Some(pds_at),
            rev,
        };
        if state != next {
            let _ = set_repo_state(&did, &next).await;
        }
        return result;
    }

    let mut any_failed = false;
    // Rkeys this walk ingested (any collection) — what the sidecar pass
    // checks a same-repo extras target against (extras key by (did, rkey)).
    let mut ingested: BTreeSet<String> = BTreeSet::new();
    for collection in crate::jetstream::event_collections() {
        // The extras sidecar is never an event collection, even if an
        // operator lists it in JETSTREAM_COLLECTIONS (the subscription does
        // want it): walking it here would index sidecars as phantom events
        // and let their rkeys defeat the orphan guard below.
        if collection == EXTRAS_COLLECTION {
            continue;
        }
        let (records, failed) = list_all_records(&pds, &did, &collection, atp).await;
        // A failed read may be partial: keep what we got, but leave the repo
        // marked incomplete so the sweep retries it on the failure horizon.
        if failed {
            any_failed = true;
        }
        for rec in records {
            let Some((_, _, rkey)) = parse_at_uri(&rec.uri) else {
                continue;
            };
            let Some(event) = to_event(&collection, &did, &rkey, rec.cid.as_deref(), &rec.value)
            else {
                continue;
            };
            // Horizon gate: a repo's history can span years, but only events
            // still live or within the max-age window are worth indexing.
            if event_time_ms(&event).is_none_or(|t| t < cutoff_ms) {
                result.skipped += 1;
                continue;
            }
            if upsert_event(&event).await.is_ok() {
                result.events += 1;
                ingested.insert(event.rkey);
            } else {
                any_failed = true;
            }
        }
    }

    let (extras, extras_failed) = list_all_records(&pds, &did, EXTRAS_COLLECTION, atp).await;
    if extras_failed {
        any_failed = true;
    }
    for rec in extras {
        let Some((_, _, rkey)) = parse_at_uri(&rec.uri) else {
            continue;
        };
        let Some(target) = extras_target(&did, &rkey, &rec.value) else {
            continue;
        };
        // A sidecar for an event the horizon just skipped must not be
        // written: extras keys are only ever reclaimed alongside an indexed
        // event, so it would be a permanent orphan re-created on every
        // sweep. A cross-repo strong ref can't be checked against this
        // repo's walk and passes through.
        if target.did == *did && !ingested.contains(&target.rkey) {
            continue;
        }
        let artists = to_artists(rec.value.get("artists"));
        if upsert_extras(&target, &artists).await.is_ok() {
            // An empty-artist sidecar is a delete, not a synced sidecar.
            if !artists.is_empty() {
                result.extras += 1;
            }
        } else {
            any_failed = true;
        }
    }

    result.complete = !any_failed;
    // The rev is only stamped after a complete walk (a partial one hasn't
    // seen everything up to that rev). A complete walk whose rev probe
    // failed keeps the previous rev: the walk superset-covers it.
    let _ = set_repo_state(
        &did,
        &RepoState {
            pds: Some(pds),
            pds_at: Some(pds_at),
            rev: if result.complete {
                rev.or(state.rev)
            } else {
                state.rev
            },
        },
    )
    .await;
    result
}

// ---------------------------------------------------------------------------
// Sweep scheduling
// ---------------------------------------------------------------------------

/// Optional env seeds: repos the deployment especially cares about. Discovery
/// makes these unnecessary for coverage; seeds lead the union so they win
/// batch slots on a cold store.
pub fn seed_dids() -> Vec<String> {
    std::env::var("VENUE_SEED_DIDS")
        .ok()
        .map(|raw| {
            raw.split(',')
                .map(str::trim)
                .filter(|v| v.starts_with("did:"))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// Which repos a sweep should backfill now: anything never synced or whose
/// last sync is older than resync_ms, stalest first (never-synced sort
/// first), capped at batch_size so a single run stays bounded.
pub fn select_repos_to_sync(
    repos: &[String],
    sync_times: &BTreeMap<String, i64>,
    now_ms: i64,
    resync_ms: i64,
    batch_size: usize,
) -> Vec<String> {
    let mut due: Vec<&String> = repos
        .iter()
        .filter(|r| match sync_times.get(*r) {
            Some(t) => now_ms - t >= resync_ms,
            None => true,
        })
        .collect();
    due.sort_by_key(|r| sync_times.get(*r).copied().unwrap_or(0));
    due.into_iter().take(batch_size).cloned().collect()
}

#[derive(Debug, Default, serde::Serialize)]
pub struct SweepStats {
    pub attempted: usize,
    pub events: usize,
    pub extras: usize,
    pub unchanged: usize,
    pub incomplete: usize,
}

/// Backfill the due slice of seeds plus every known repo (jetstream- or
/// relay-discovered), with bounded concurrency. Successful syncs are stamped
/// `now`; failed or partial ones are stamped on a shorter retry horizon
/// (backdated) instead of not at all — an unstamped repo sorts stalest
/// forever, so a handful of permanently unresolvable DIDs would otherwise
/// occupy every batch head and starve the healthy backlog.
pub async fn backfill_due_repos(now_ms: i64) -> SweepStats {
    let seeds = seed_dids();
    let (known, sync_times) = tokio::join!(get_known_repos(), get_repo_sync_times());
    let known = known.unwrap_or_default();
    let sync_times = sync_times.unwrap_or_default();

    let mut union: Vec<String> = vec![];
    let mut seen: BTreeSet<&String> = BTreeSet::new();
    for did in seeds.iter().chain(known.iter()) {
        if seen.insert(did) {
            union.push(did.clone());
        }
    }
    let resync = resync_ms();
    let due = select_repos_to_sync(&union, &sync_times, now_ms, resync, batch_size());

    let failure_stamp_ms = now_ms - (resync - failure_retry_ms()).max(0);
    let cutoff_ms = ingest_cutoff_ms(now_ms);
    let atp = Atproto::new();

    let results: Vec<RepoBackfillResult> = stream::iter(due.into_iter().map(|did| {
        let atp = atp.clone();
        async move {
            let result = backfill_repo(&did, &atp, cutoff_ms).await;
            // Stamp as each repo completes, so progress survives a mid-batch
            // serverless timeout.
            let stamp = if result.error.is_none() && result.complete {
                now_ms
            } else {
                failure_stamp_ms
            };
            let _ = mark_repo_synced(&did, stamp).await;
            result
        }
    }))
    .buffer_unordered(BACKFILL_CONCURRENCY)
    .collect()
    .await;

    let mut stats = SweepStats {
        attempted: results.len(),
        ..Default::default()
    };
    for r in &results {
        stats.events += r.events;
        stats.extras += r.extras;
        if r.unchanged {
            stats.unchanged += 1;
        }
        if r.error.is_some() || !r.complete {
            stats.incomplete += 1;
        }
    }
    stats
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atproto::stub_atproto;
    use serde_json::json;
    use std::collections::HashMap;

    #[test]
    fn parse_at_uri_requires_three_segments_and_did() {
        assert_eq!(
            parse_at_uri("at://did:plc:x/app.coll/rk"),
            Some(("did:plc:x".into(), "app.coll".into(), "rk".into()))
        );
        assert_eq!(parse_at_uri("at://did:plc:x/app.coll"), None);
        assert_eq!(parse_at_uri("at://notadid/app.coll/rk"), None);
        assert_eq!(parse_at_uri("https://x.test/a/b"), None);
    }

    #[test]
    fn extras_target_prefers_strong_ref_and_drops_malformed() {
        // No ref: the sidecar's own (did, rkey).
        let t = extras_target("did:plc:a", "rk1", &json!({})).unwrap();
        assert_eq!((t.did.as_str(), t.rkey.as_str()), ("did:plc:a", "rk1"));
        // Strong ref wins.
        let t = extras_target(
            "did:plc:a",
            "rk1",
            &json!({"event": "at://did:plc:b/community.lexicon.calendar.event/rk9"}),
        )
        .unwrap();
        assert_eq!((t.did.as_str(), t.rkey.as_str()), ("did:plc:b", "rk9"));
        // Malformed at:// ref: dropped, not misfiled under the sidecar's key.
        assert!(extras_target("did:plc:a", "rk1", &json!({"event": "at://junk"})).is_none());
        // Non-at:// ref falls back to the sidecar's own pair.
        let t = extras_target("did:plc:a", "rk1", &json!({"event": "https://x"})).unwrap();
        assert_eq!(t.did, "did:plc:a");
    }

    #[test]
    fn to_artists_requires_name_defaults_order_and_sorts() {
        let artists = to_artists(Some(&json!([
            {"name": "B", "order": 2, "url": " https://b.test "},
            {"name": "A"},
            {"noname": true},
            {"name": "  "}
        ])));
        assert_eq!(artists.len(), 2);
        // "A" has no order → its array index (1); sorts before order 2.
        assert_eq!(artists[0].name, "A");
        assert_eq!(artists[1].name, "B");
        assert_eq!(artists[1].url.as_deref(), Some("https://b.test"));
    }

    fn did_doc(did: &str, pds: &str) -> serde_json::Value {
        json!({
            "id": did,
            "service": [{
                "id": "#atproto_pds",
                "type": "AtprotoPersonalDataServer",
                "serviceEndpoint": pds
            }]
        })
    }

    #[test]
    fn select_repos_due_stalest_first_never_synced_leads() {
        let repos: Vec<String> = ["did:plc:fresh", "did:plc:stale", "did:plc:new"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        let mut times = BTreeMap::new();
        times.insert("did:plc:fresh".to_owned(), 1_000_000);
        times.insert("did:plc:stale".to_owned(), 100);
        let due = select_repos_to_sync(&repos, &times, 1_000_500, 3_600, 10);
        assert_eq!(due, vec!["did:plc:new", "did:plc:stale"]);
        // Batch cap applies after sorting.
        let due = select_repos_to_sync(&repos, &times, 1_000_500, 3_600, 1);
        assert_eq!(due, vec!["did:plc:new"]);
    }

    fn latest_commit_route(pds: &str, did: &str) -> String {
        format!("{pds}/xrpc/com.atproto.sync.getLatestCommit?did={did}")
    }

    fn list_records_route(pds: &str, did: &str, collection: &str) -> String {
        format!(
            "{pds}/xrpc/com.atproto.repo.listRecords?collection={collection}&limit=100&repo={did}"
        )
    }

    #[tokio::test]
    async fn backfill_repo_walks_events_and_correlates_extras() {
        // Store uses the in-memory fallback (no REDIS_URL under test).
        let did = "did:plc:bfill1";
        let pds = "https://pds.test";
        let event_rec = json!({
            "name": "Show",
            "createdAt": "2026-10-01T00:00:00Z",
            "startsAt": "2099-01-01T00:00:00Z"
        });
        let old_rec = json!({
            "name": "Ancient",
            "createdAt": "2020-01-01T00:00:00Z",
            "startsAt": "2020-01-02T00:00:00Z"
        });
        let mut routes = HashMap::new();
        routes.insert(
            format!("https://plc.directory/{did}"),
            (200, did_doc(did, pds)),
        );
        routes.insert(latest_commit_route(pds, did), (200, json!({"rev": "rev1"})));
        for coll in crate::jetstream::event_collections() {
            let records = if coll == crate::jetstream::COLLECTION {
                json!({"records": [
                    {"uri": format!("at://{did}/{coll}/rk1"), "cid": "c1", "value": event_rec},
                    {"uri": format!("at://{did}/{coll}/rkold"), "cid": "c1", "value": old_rec}
                ]})
            } else {
                json!({"records": []})
            };
            routes.insert(list_records_route(pds, did, &coll), (200, records));
        }
        routes.insert(
            list_records_route(pds, did, EXTRAS_COLLECTION),
            (
                200,
                json!({"records": [
                    // Correlates with rk1 (ingested) → written.
                    {"uri": format!("at://{did}/{}/rk1", EXTRAS_COLLECTION), "cid": "c1",
                     "value": {"artists": [{"name": "Kali Malone"}]}},
                    // Targets the horizon-skipped rkold → dropped (orphan guard).
                    {"uri": format!("at://{did}/{}/rkold", EXTRAS_COLLECTION), "cid": "c1",
                     "value": {"artists": [{"name": "Ghost"}]}}
                ]}),
            ),
        );
        let atp = stub_atproto(routes);
        let cutoff = crate::store::instant_ms("2026-09-01T00:00:00Z").unwrap();

        let result = backfill_repo(did, &atp, cutoff).await;
        assert_eq!(result.error, None);
        assert!(result.complete);
        assert_eq!(result.events, 1);
        assert_eq!(result.extras, 1);
        assert_eq!(result.skipped, 1);

        // The overlay serves the sidecar artists on the indexed event.
        let events = crate::store::load_all_events().await.unwrap();
        let ev = events.iter().find(|e| e.did == did).expect("indexed");
        let artists = ev.artists.as_ref().expect("artists overlaid");
        assert_eq!(artists[0].name, "Kali Malone");

        // Second sweep: rev unchanged → no listRecords walk, unchanged skip.
        let result = backfill_repo(did, &atp, cutoff).await;
        assert!(result.unchanged);
        assert_eq!(result.events, 0);
    }

    #[tokio::test]
    async fn backfill_repo_reports_unavailable_and_unresolved() {
        let did = "did:plc:bfill-gone";
        let mut routes = HashMap::new();
        routes.insert(
            format!("https://plc.directory/{did}"),
            (200, did_doc(did, "https://gone.test")),
        );
        routes.insert(
            latest_commit_route("https://gone.test", did),
            (400, json!({"error": "RepoDeactivated"})),
        );
        let atp = stub_atproto(routes);
        let result = backfill_repo(did, &atp, 0).await;
        assert_eq!(result.error, Some("repo-unavailable"));

        let atp = stub_atproto(HashMap::new());
        let result = backfill_repo("did:plc:bfill-nodoc", &atp, 0).await;
        assert_eq!(result.error, Some("unresolved-pds"));

        let result = backfill_repo("not-a-did", &atp, 0).await;
        assert_eq!(result.error, Some("invalid-did"));
    }
}
