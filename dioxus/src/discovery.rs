//! Network-wide repo discovery, ported from the TS app's
//! `lib/events/discovery.ts` (the same method contrail/atmo-events uses).
//! The relay indexes which repos hold records of a given collection
//! (`com.atproto.sync.listReposByCollection`), so every calendar-event
//! publisher on the network is findable without predefined DIDs. Discovered
//! DIDs land in the store's known-repo set; the listRecords backfill then
//! pulls each repo's full history.

use crate::backfill::{Fetcher, paginate_xrpc};
use crate::store::{add_known_repos, env_u64, get_meta, set_meta};
use serde_json::Value;
use std::collections::BTreeSet;

const PAGE_LIMIT: usize = 2000;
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
/// `failed` marks a walk that ended on a fetch failure (possibly incomplete).
pub async fn list_repos_by_collection(
    collection: &str,
    fetch: &Fetcher,
    relay: &str,
) -> (Vec<String>, bool) {
    let (rows, failed) = paginate_xrpc(
        |cursor| {
            let mut url = format!(
                "{}/xrpc/com.atproto.sync.listReposByCollection?collection={collection}&limit={PAGE_LIMIT}",
                relay.trim_end_matches('/')
            );
            if let Some(c) = cursor {
                url.push_str(&format!("&cursor={}", crate::backfill::url_encode(c)));
            }
            url
        },
        "repos",
        fetch,
        MAX_PAGES,
    )
    .await;
    let dids = rows
        .iter()
        .filter_map(|repo| repo.get("did").and_then(Value::as_str))
        .filter(|d| !d.is_empty())
        .map(str::to_owned)
        .collect();
    (dids, failed)
}

pub struct DiscoveryResult {
    pub discovered: usize,
    pub failed: bool,
}

/// Sweep the relay for every repo holding any of our event collections and
/// register the distinct DIDs as known repos in one batched write. Idempotent.
pub async fn discover_repos(fetch: &Fetcher) -> DiscoveryResult {
    let relay = relay_url();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut any_failed = false;
    // Sequential walks: discovery runs on the cron path where latency is
    // cheap, and the collection list is two entries by default.
    for collection in crate::jetstream::event_collections() {
        let (dids, failed) = list_repos_by_collection(&collection, fetch, &relay).await;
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
pub async fn discover_repos_if_due(fetch: &Fetcher, now_ms: i64) -> Option<DiscoveryResult> {
    let last: i64 = get_meta(DISCOVERY_STAMP_KEY)
        .await
        .ok()
        .flatten()
        .and_then(|raw| raw.parse().ok())
        .unwrap_or(0);
    if now_ms - last < discovery_interval_ms() {
        return None;
    }
    let result = discover_repos(fetch).await;
    if !result.failed {
        let _ = set_meta(DISCOVERY_STAMP_KEY, &now_ms.to_string()).await;
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backfill::stub_fetcher;
    use serde_json::json;
    use std::collections::HashMap;

    #[tokio::test]
    async fn walks_relay_pagination_and_collects_dids() {
        let relay = "https://relay.test";
        let base = format!(
            "{relay}/xrpc/com.atproto.sync.listReposByCollection?collection=app.coll&limit=2000"
        );
        let mut routes = HashMap::new();
        routes.insert(
            base.clone(),
            (
                200,
                json!({"repos": [{"did": "did:plc:a"}, {"did": "did:plc:b"}], "cursor": "c1"}),
            ),
        );
        routes.insert(
            format!("{base}&cursor=c1"),
            (200, json!({"repos": [{"did": "did:plc:c"}, {"notdid": 1}]})),
        );
        let fetch = stub_fetcher(routes);
        let (dids, failed) = list_repos_by_collection("app.coll", &fetch, relay).await;
        assert!(!failed);
        assert_eq!(dids, vec!["did:plc:a", "did:plc:b", "did:plc:c"]);
    }

    #[tokio::test]
    async fn failed_walk_keeps_partial_dids_and_flags() {
        let relay = "https://relay.test";
        let base = format!(
            "{relay}/xrpc/com.atproto.sync.listReposByCollection?collection=app.coll&limit=2000"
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
        let fetch = stub_fetcher(routes);
        let (dids, failed) = list_repos_by_collection("app.coll", &fetch, relay).await;
        assert!(failed);
        assert_eq!(dids, vec!["did:plc:a"]);
    }
}
