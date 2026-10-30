//! Network-wide repo discovery, ported from the TS app's
//! `lib/events/discovery.ts` (the same method contrail/atmo-events uses).
//! The relay indexes which repos hold records of a given collection
//! (`com.atproto.sync.listReposByCollection`), so every calendar-event
//! publisher on the network is findable without predefined DIDs. Discovered
//! DIDs land in the store's known-repo set; the listRecords backfill then
//! pulls each repo's full history.

use crate::atproto::Atproto;
use crate::store::{add_known_repos, env_u64, get_meta, set_meta};
use atrium_api::com::atproto::sync::list_repos_by_collection;
use atrium_api::types::LimitedNonZeroU16;
use atrium_api::types::string::{Did, Nsid};
use serde_json::Value;
use std::collections::BTreeSet;

// The lexicon maximum, as the lexicon's own type so an atrium bump that
// lowers the bound fails to compile instead of panicking mid-sweep.
const PAGE_LIMIT: LimitedNonZeroU16<2000> = LimitedNonZeroU16::MAX;
// 25 pages × 2000 = 50k repos per collection — far above today's network-wide
// publisher count, while still bounding a malformed/hostile cursor loop.
const MAX_PAGES: usize = 25;

fn relay_url() -> String {
    std::env::var("ATPROTO_RELAY_URL")
        .unwrap_or_else(|_| "https://relay1.us-east.bsky.network".into())
}

fn discovery_interval_ms() -> i64 {
    env_u64("DISCOVERY_INTERVAL_MS", 5 * 60_000) as i64
}

const DISCOVERY_STAMP_KEY: &str = "lastDiscoveredAt";

/// Enumerate every DID the relay knows to hold records in `collection`.
/// `failed` marks a walk that ended on a call failure (possibly incomplete).
pub async fn list_repos_by_collection(
    collection: &str,
    atp: &Atproto,
    relay: &str,
) -> (Vec<String>, bool) {
    // A collection that isn't a valid NSID can't be asked of the relay at
    // all; surface it as the failed walk its HTTP 400 would have been — and
    // say so, because the symptom (discovery never stamping, eternal relay
    // re-sweeps) appears two layers away from the JETSTREAM_COLLECTIONS typo
    // that causes it.
    let Ok(nsid) = Nsid::new(collection.to_owned()) else {
        eprintln!(
            "discovery: '{collection}' is not a valid NSID; every sweep will fail until JETSTREAM_COLLECTIONS is fixed"
        );
        return (vec![], true);
    };
    // Rows parse per-entry (a malformed relay row skips, never fails the
    // page); the walk-level failure semantics live in paginate_xrpc.
    let (rows, failed) = atp
        .paginate_xrpc(
            relay,
            list_repos_by_collection::NSID,
            "repos",
            MAX_PAGES,
            |cursor| -> list_repos_by_collection::Parameters {
                list_repos_by_collection::ParametersData {
                    collection: nsid.clone(),
                    cursor,
                    limit: Some(PAGE_LIMIT),
                }
                .into()
            },
        )
        .await;
    // Validated before entering the durable known-repo set: there is no
    // removal path, so one malformed relay row would otherwise burn a batch
    // slot on every future sweep (backfill_repo rejects it as invalid-did).
    let dids = rows
        .into_iter()
        .filter_map(|row| {
            let Value::Object(mut row) = row else {
                return None;
            };
            match row.remove("did") {
                Some(Value::String(did)) if Did::new(did.clone()).is_ok() => Some(did),
                _ => None,
            }
        })
        .collect();
    (dids, failed)
}

pub struct DiscoveryResult {
    pub discovered: usize,
    pub failed: bool,
}

/// Sweep the relay for every repo holding any of our event collections and
/// register the distinct DIDs as known repos in one batched write. Idempotent.
pub async fn discover_repos(atp: &Atproto) -> DiscoveryResult {
    let relay = relay_url();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut any_failed = false;
    // Sequential walks: discovery runs on the cron path where latency is
    // cheap, and the collection list is two entries by default.
    for collection in crate::jetstream::event_collections() {
        let (dids, failed) = list_repos_by_collection(&collection, atp, &relay).await;
        if failed {
            any_failed = true;
        }
        seen.extend(dids);
    }
    let discovered = seen.len();
    if discovered > 0 {
        // A failed persist must surface as a failed sweep: the DIDs were
        // found but not stored, so stamping this run as successful would
        // silently drop them until the next relay change.
        let dids: Vec<String> = seen.into_iter().collect();
        if add_known_repos(&dids).await.is_err() {
            any_failed = true;
        }
    }
    DiscoveryResult {
        discovered,
        failed: any_failed,
    }
}

/// Relay discovery on its own persisted cadence, decoupled from the replay
/// staleness window — otherwise every stale page view would sweep the relay.
/// Only a sweep that both walked the relay and persisted its DIDs is stamped;
/// a failed one retries on the next trigger.
pub async fn discover_repos_if_due(atp: &Atproto, now_ms: i64) -> Option<DiscoveryResult> {
    let last: i64 = get_meta(DISCOVERY_STAMP_KEY)
        .await
        .ok()
        .flatten()
        .and_then(|raw| raw.parse().ok())
        .unwrap_or(0);
    if now_ms - last < discovery_interval_ms() {
        return None;
    }
    let result = discover_repos(atp).await;
    if !result.failed {
        let _ = set_meta(DISCOVERY_STAMP_KEY, &now_ms.to_string()).await;
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atproto::stub_atproto;
    use serde_json::json;
    use std::collections::HashMap;

    #[tokio::test]
    async fn walks_relay_pagination_and_collects_dids() {
        let relay = "https://relay.test";
        let base = format!(
            "{relay}/xrpc/com.atproto.sync.listReposByCollection?collection=app.test.coll&limit=2000"
        );
        let mut routes = HashMap::new();
        routes.insert(
            base.clone(),
            (
                200,
                json!({"repos": [{"did": "did:plc:a"}, {"did": "did:plc:b"}], "cursor": "c1"}),
            ),
        );
        // A malformed relay entry is skipped, never allowed to fail the page.
        routes.insert(
            format!("{base}&cursor=c1"),
            (200, json!({"repos": [{"did": "did:plc:c"}, {"notdid": 1}]})),
        );
        let atp = stub_atproto(routes);
        let (dids, failed) = list_repos_by_collection("app.test.coll", &atp, relay).await;
        assert!(!failed);
        assert_eq!(dids, vec!["did:plc:a", "did:plc:b", "did:plc:c"]);
    }

    #[tokio::test]
    async fn failed_walk_keeps_partial_dids_and_flags() {
        let relay = "https://relay.test";
        let base = format!(
            "{relay}/xrpc/com.atproto.sync.listReposByCollection?collection=app.test.coll&limit=2000"
        );
        let mut routes = HashMap::new();
        routes.insert(
            base.clone(),
            (
                200,
                json!({"repos": [{"did": "did:plc:a"}], "cursor": "c1"}),
            ),
        );
        // Next page: no route → transport error.
        let atp = stub_atproto(routes);
        let (dids, failed) = list_repos_by_collection("app.test.coll", &atp, relay).await;
        assert!(failed);
        assert_eq!(dids, vec!["did:plc:a"]);
    }

    #[tokio::test]
    async fn invalid_collection_nsid_is_a_failed_walk() {
        let atp = stub_atproto(HashMap::new());
        let (dids, failed) = list_repos_by_collection("not-an-nsid", &atp, "https://r.test").await;
        assert!(failed);
        assert!(dids.is_empty());
    }
}
