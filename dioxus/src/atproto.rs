//! Atrium transport seam: the typed XRPC calls (atrium-api) and DID→PDS
//! resolution (atrium-identity) that discovery and backfill run on. One
//! `Atproto` hands out per-host typed clients over a shared reqwest client in
//! production; tests swap in canned JSON responses keyed by canonicalized
//! URL. `Transport` is an enum rather than a trait object because atrium's
//! client traits return RPITIT futures and are not object-safe.
//!
//! Orchestration stays ours (see backfill.rs / discovery.rs); only the
//! request/response layer lives on atrium. The list endpoints deliberately
//! bypass atrium's typed page structs (see [`Atproto::paginate_xrpc`]):
//! record rows are user-authored and routinely non-conforming — float geo
//! coordinates, missing fields — and the typed structs let one bad row fail
//! its whole page, or silently drop a value the live jetstream path ingests
//! fine. Accepted trade from the swap: path-based did:web (which the atproto
//! spec forbids) is no longer resolvable at all.

use atrium_api::types::string::Did;
use atrium_common::resolver::Resolver;
use atrium_identity::did::{CommonDidResolver, CommonDidResolverConfig, DEFAULT_PLC_DIRECTORY_URL};
use atrium_xrpc::http::{Method, Request, Response};
use atrium_xrpc::{HttpClient, OutputDataOrBytes, XrpcClient, XrpcRequest};
use atrium_xrpc_client::reqwest::{ReqwestClient, ReqwestClientBuilder};
use serde_json::Value;
#[cfg(test)]
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use crate::store::env_u64;

fn plc_directory_url() -> String {
    std::env::var("PLC_DIRECTORY_URL").unwrap_or_else(|_| DEFAULT_PLC_DIRECTORY_URL.to_owned())
}

/// The HTTP layer under atrium's clients: production reqwest or test stub.
#[derive(Clone)]
pub enum Transport {
    Reqwest(ReqwestClient),
    #[cfg(test)]
    Stub {
        base: String,
        routes: Arc<HashMap<String, (u16, Value)>>,
    },
}

impl HttpClient for Transport {
    async fn send_http(
        &self,
        request: Request<Vec<u8>>,
    ) -> Result<Response<Vec<u8>>, Box<dyn std::error::Error + Send + Sync + 'static>> {
        match self {
            Self::Reqwest(client) => client.send_http(request).await,
            #[cfg(test)]
            Self::Stub { routes, .. } => test_support::respond(routes, &request),
        }
    }
}

impl XrpcClient for Transport {
    fn base_uri(&self) -> String {
        match self {
            Self::Reqwest(client) => client.base_uri(),
            #[cfg(test)]
            Self::Stub { base, .. } => base.clone(),
        }
    }
}

/// Error parameter for the lenient list calls: the list lexicons define no
/// custom errors worth distinguishing — anything but a clean page is just a
/// failed walk.
#[derive(serde::Deserialize, Debug)]
enum NoCustomError {}

/// Client factory shared by a whole sweep: backfill talks to a different PDS
/// per repo, so clients are minted per base URL while the underlying
/// transport (reqwest pool or stub routes) is shared.
#[derive(Clone)]
pub enum Atproto {
    Reqwest(reqwest::Client),
    #[cfg(test)]
    Stub(Arc<HashMap<String, (u16, Value)>>),
}

impl Atproto {
    /// Production transport: one shared reqwest client with a per-request
    /// deadline, so one hung third-party socket cannot block a worker slot
    /// indefinitely.
    pub fn new() -> Self {
        static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
        let client = CLIENT
            .get_or_init(|| {
                reqwest::Client::builder()
                    .timeout(std::time::Duration::from_millis(env_u64(
                        "BACKFILL_FETCH_TIMEOUT_MS",
                        10_000,
                    )))
                    .build()
                    .expect("reqwest client")
            })
            .clone();
        Self::Reqwest(client)
    }

    fn transport_for(&self, base: &str) -> Transport {
        match self {
            Self::Reqwest(client) => Transport::Reqwest(
                ReqwestClientBuilder::new(base)
                    .client(client.clone())
                    .build(),
            ),
            #[cfg(test)]
            Self::Stub(routes) => Transport::Stub {
                base: base.to_owned(),
                routes: routes.clone(),
            },
        }
    }

    /// One GET with typed params and typed error classification but a
    /// lenient JSON body. Everything our ingestion reads tolerated
    /// non-conforming responses under the old fetcher — plain-string revs,
    /// missing content-type — and atrium's strict output structs would
    /// silently turn those into "transient failure" on every sweep, so the
    /// body comes back as raw JSON for the caller to pick over.
    pub(crate) async fn xrpc_get<P, E>(
        &self,
        base: &str,
        nsid: &str,
        params: P,
    ) -> Result<Value, atrium_xrpc::Error<E>>
    where
        P: serde::Serialize + Send + Sync,
        E: serde::de::DeserializeOwned + std::fmt::Debug + Send + Sync,
    {
        let transport = self.transport_for(base.trim_end_matches('/'));
        let request = XrpcRequest::<P, ()> {
            method: Method::GET,
            nsid: nsid.to_owned(),
            parameters: Some(params),
            input: None,
            encoding: None,
        };
        match transport.send_xrpc::<P, (), Value, E>(&request).await? {
            OutputDataOrBytes::Data(body) => Ok(body),
            // A 200 without a JSON content-type still gets one parse
            // attempt — the old fetcher parsed unconditionally. Unparseable
            // bodies surface as Null for the caller to reject.
            OutputDataOrBytes::Bytes(bytes) => {
                Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null))
            }
        }
    }

    /// Walk a cursor-paginated XRPC list endpoint at `base`, concatenating
    /// each page's `rows_key` rows as raw JSON. Rows stay untyped on
    /// purpose: callers filter_map each row, so one malformed record (bad
    /// CID, missing field, float coordinates) skips that row — atrium's
    /// typed page structs would instead fail the whole page, flag the walk,
    /// and re-crawl the repo forever. `failed` marks a call failure — or
    /// hitting the page cap with a cursor still pending — so callers never
    /// stamp a truncated read as complete (the lost tail would then be
    /// skipped on every later walk too).
    pub(crate) async fn paginate_xrpc<P>(
        &self,
        base: &str,
        nsid: &str,
        rows_key: &str,
        max_pages: usize,
        mut params: impl FnMut(Option<String>) -> P,
    ) -> (Vec<Value>, bool)
    where
        P: serde::Serialize + Send + Sync,
    {
        let mut rows: Vec<Value> = vec![];
        let mut cursor: Option<String> = None;
        for _ in 0..max_pages {
            let page = match self
                .xrpc_get::<P, NoCustomError>(base, nsid, params(cursor))
                .await
            {
                Ok(page) => page,
                Err(_) => return (rows, true),
            };
            let Value::Object(mut page) = page else {
                return (rows, true);
            };
            // Both list lexicons declare the rows field required: a page
            // without it (or with a non-array) is a protocol mismatch, never
            // an empty page — treating it as a clean end would stamp the
            // walk complete with zero rows.
            let page_rows = match page.remove(rows_key) {
                Some(Value::Array(page_rows)) => page_rows,
                _ => return (rows, true),
            };
            let empty = page_rows.is_empty();
            rows.extend(page_rows);
            cursor = match page.remove("cursor") {
                Some(Value::String(next)) => Some(next),
                _ => None,
            };
            if cursor.is_none() || empty {
                return (rows, false);
            }
        }
        // Page cap hit with a cursor still pending.
        (rows, true)
    }

    /// DID → PDS service endpoint via atrium-identity (plc.directory for
    /// did:plc, the well-known document for did:web), with two leniency
    /// shims the strict resolvers lack: the transport prunes document
    /// entries their parse would otherwise choke on (see [`LenientDocs`]),
    /// and a percent-escaped did:web host (the dev-PDS `%3A` port form, or
    /// any other spec-legal escape) decodes to the raw form WebDidResolver
    /// can render. The service entry itself must match the reference
    /// @atproto/identity semantics — exact `#atproto_pds` id, exact
    /// AtprotoPersonalDataServer type, http(s) string endpoint — which is
    /// stricter than the old id-substring scan and deliberate: a document
    /// that fails here fails mainstream indexers too. Any failure is None;
    /// callers decide whether a cached endpoint stands in.
    pub async fn resolve_pds(&self, did: &Did) -> Option<String> {
        let did = match did.as_str().strip_prefix("did:web:") {
            // A raw ':' is a path-based did:web — spec-forbidden, and the
            // decode below must never turn one escape kind into the other.
            Some(host) if !host.contains(':') && host.contains('%') => {
                Did::new(format!("did:web:{}", percent_decode(host))).ok()?
            }
            _ => did.clone(),
        };
        let resolver = CommonDidResolver::new(CommonDidResolverConfig {
            plc_directory_url: plc_directory_url(),
            // The resolvers build absolute URLs themselves; the base is
            // unused.
            http_client: Arc::new(LenientDocs {
                transport: self.transport_for(""),
                did: did.as_str().to_owned(),
            }),
        });
        let doc = resolver.resolve(&did).await.ok()?;
        doc.get_pds_endpoint()
            .map(|endpoint| endpoint.trim_end_matches('/').to_owned())
    }
}

impl Default for Atproto {
    fn default() -> Self {
        Self::new()
    }
}

/// HttpClient decorator for DID-document fetches: atrium's DidDocument
/// structs reject W3C-legal shapes (bare-string @context, object
/// serviceEndpoints, type-less services, controller-less verification
/// methods), so one exotic entry would strand its repo on unresolved-pds
/// forever. Pruning those out of successful responses keeps
/// CommonDidResolver the single resolution path — one URL builder, one
/// Accept header, one fetch — since none of them can ever be the
/// #atproto_pds endpoint (which must be an http(s) string).
struct LenientDocs {
    transport: Transport,
    /// The DID being resolved, substituted when a document lacks a usable
    /// top-level id (the strict parse requires one; short `#atproto_pds`
    /// service ids match regardless).
    did: String,
}

impl HttpClient for LenientDocs {
    async fn send_http(
        &self,
        request: Request<Vec<u8>>,
    ) -> Result<Response<Vec<u8>>, Box<dyn std::error::Error + Send + Sync + 'static>> {
        let response = self.transport.send_http(request).await?;
        if !response.status().is_success() {
            return Ok(response);
        }
        let (parts, body) = response.into_parts();
        let body = prune_did_document(&body, &self.did).unwrap_or(body);
        Ok(Response::from_parts(parts, body))
    }
}

/// Reduce a DID document to the fields PDS lookup reads (`id`, string-shaped
/// `service` entries), dropping everything atrium's strict structs could
/// reject; a non-JSON body passes through untouched for the resolver to
/// report.
fn prune_did_document(body: &[u8], did: &str) -> Option<Vec<u8>> {
    let mut doc: Value = serde_json::from_slice(body).ok()?;
    let obj = doc.as_object_mut()?;
    obj.remove("@context");
    obj.remove("alsoKnownAs");
    obj.remove("verificationMethod");
    if !obj.get("id").is_some_and(Value::is_string) {
        obj.insert("id".to_owned(), Value::String(did.to_owned()));
    }
    if let Some(services) = obj.get_mut("service").and_then(Value::as_array_mut) {
        services.retain(|svc| {
            svc.get("id").is_some_and(Value::is_string)
                && svc.get("type").is_some_and(Value::is_string)
                && svc.get("serviceEndpoint").is_some_and(Value::is_string)
        });
    }
    serde_json::to_vec(&doc).ok()
}

/// Minimal %XX decoding for did:web hosts (the did:web spec percent-encodes
/// each segment). Byte-wise so a malformed escape next to a multibyte char
/// can never slice mid-codepoint — DIDs here are untrusted network input,
/// and a panic would wedge every backfill sweep that picks the DID up.
fn percent_decode(seg: &str) -> String {
    fn hex(b: u8) -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            b'A'..=b'F' => Some(b - b'A' + 10),
            _ => None,
        }
    }
    let bytes = seg.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2]))
        {
            out.push(hi * 16 + lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| seg.to_owned())
}

#[cfg(test)]
pub(crate) use test_support::stub_atproto;

#[cfg(test)]
mod test_support {
    use super::*;

    /// Serve a canned response for a canonicalized URL; an unknown URL is a
    /// transport error, like the old stub fetcher.
    pub(crate) fn respond(
        routes: &HashMap<String, (u16, Value)>,
        request: &Request<Vec<u8>>,
    ) -> Result<Response<Vec<u8>>, Box<dyn std::error::Error + Send + Sync + 'static>> {
        let key = canonical_url(&request.uri().to_string());
        let Some((status, body)) = routes.get(&key) else {
            return Err(format!("no stub route for {key}").into());
        };
        Response::builder()
            .status(*status)
            .header("content-type", "application/json")
            .body(serde_json::to_vec(body)?)
            .map_err(Into::into)
    }

    /// Test factory over canonicalized-URL routes (see [`canonical_url`]).
    pub(crate) fn stub_atproto(routes: HashMap<String, (u16, Value)>) -> Atproto {
        let routes = routes
            .into_iter()
            .map(|(url, response)| (canonical_url(&url), response))
            .collect();
        Atproto::Stub(Arc::new(routes))
    }

    /// Percent-decode and sort the query pairs so fixtures don't depend on
    /// serde_html_form's field order or escaping choices. An empty query
    /// (all-None params still append a bare '?') canonicalizes to no query.
    fn canonical_url(url: &str) -> String {
        let Ok(parsed) = reqwest::Url::parse(url) else {
            return url.to_owned();
        };
        let mut pairs: Vec<String> = parsed
            .query_pairs()
            .map(|(k, v)| format!("{k}={v}"))
            .collect();
        let head = &url[..url.find('?').unwrap_or(url.len())];
        if pairs.is_empty() {
            return head.to_owned();
        }
        pairs.sort();
        format!("{head}?{}", pairs.join("&"))
    }

    #[test]
    fn canonical_url_sorts_and_decodes_query() {
        assert_eq!(
            canonical_url("https://h.test/xrpc/x?b=2&a=did%3Aplc%3Ay"),
            "https://h.test/xrpc/x?a=did:plc:y&b=2"
        );
        assert_eq!(canonical_url("https://h.test/doc"), "https://h.test/doc");
        assert_eq!(canonical_url("https://h.test/doc?"), "https://h.test/doc");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Minimal params type for exercising paginate_xrpc directly.
    #[derive(serde::Serialize)]
    struct PageParams {
        #[serde(skip_serializing_if = "Option::is_none")]
        cursor: Option<String>,
    }

    async fn walk(routes: HashMap<String, (u16, Value)>, max_pages: usize) -> (Vec<Value>, bool) {
        stub_atproto(routes)
            .paginate_xrpc(
                "https://h.test",
                "app.test.list",
                "rows",
                max_pages,
                |cursor| PageParams { cursor },
            )
            .await
    }

    fn page_url(cursor: Option<&str>) -> String {
        match cursor {
            Some(c) => format!("https://h.test/xrpc/app.test.list?cursor={c}"),
            None => "https://h.test/xrpc/app.test.list".to_owned(),
        }
    }

    #[tokio::test]
    async fn paginate_flags_cap_hit_with_pending_cursor() {
        let mut routes = HashMap::new();
        routes.insert(page_url(None), (200, json!({"rows": [1], "cursor": "c1"})));
        routes.insert(
            page_url(Some("c1")),
            (200, json!({"rows": [2], "cursor": "c2"})),
        );
        routes.insert(page_url(Some("c2")), (200, json!({"rows": [3]})));
        // Cap of 2 pages with a cursor still pending → failed.
        let (rows, failed) = walk(routes.clone(), 2).await;
        assert_eq!(rows, vec![json!(1), json!(2)]);
        assert!(failed);
        // Enough pages → complete.
        let (rows, failed) = walk(routes, 3).await;
        assert_eq!(rows, vec![json!(1), json!(2), json!(3)]);
        assert!(!failed);
    }

    #[tokio::test]
    async fn paginate_keeps_partial_rows_on_failure_and_rejects_bad_envelopes() {
        // Second page: no route → transport error, partial rows kept.
        let mut routes = HashMap::new();
        routes.insert(page_url(None), (200, json!({"rows": [1], "cursor": "c1"})));
        let (rows, failed) = walk(routes, 5).await;
        assert_eq!(rows, vec![json!(1)]);
        assert!(failed);

        // A 200 whose body isn't an object is a failed walk, not an empty one.
        let mut routes = HashMap::new();
        routes.insert(page_url(None), (200, json!(["not", "an", "object"])));
        let (rows, failed) = walk(routes, 5).await;
        assert!(rows.is_empty());
        assert!(failed);

        // The rows field is required by the lexicons: its absence is a
        // protocol mismatch, never a clean empty page.
        let mut routes = HashMap::new();
        routes.insert(page_url(None), (200, json!({"cursor": "c9"})));
        let (rows, failed) = walk(routes, 5).await;
        assert!(rows.is_empty());
        assert!(failed);
    }

    fn did_doc(did: &str, pds: &str) -> Value {
        json!({
            "id": did,
            "service": [{
                "id": "#atproto_pds",
                "type": "AtprotoPersonalDataServer",
                "serviceEndpoint": pds
            }]
        })
    }

    #[tokio::test]
    async fn resolve_pds_reads_plc_document_and_trims_endpoint() {
        let did = "did:plc:svc-read";
        let mut routes = HashMap::new();
        routes.insert(
            format!("https://plc.directory/{did}"),
            (200, did_doc(did, "https://pds.test/")),
        );
        let atp = stub_atproto(routes);
        let did = Did::new(did.to_owned()).unwrap();
        assert_eq!(
            atp.resolve_pds(&did).await.as_deref(),
            Some("https://pds.test")
        );
    }

    #[tokio::test]
    async fn resolve_pds_requires_the_atproto_pds_service() {
        let did = "did:plc:svc-none";
        let mut routes = HashMap::new();
        routes.insert(
            format!("https://plc.directory/{did}"),
            (
                200,
                json!({"id": did, "service": [
                    {"id": "#other", "type": "X", "serviceEndpoint": "https://notme.test"}
                ]}),
            ),
        );
        let atp = stub_atproto(routes);
        let did = Did::new(did.to_owned()).unwrap();
        assert_eq!(atp.resolve_pds(&did).await, None);
    }

    #[tokio::test]
    async fn resolve_pds_tolerates_exotic_did_documents() {
        // Every W3C-legal shape atrium's strict parse rejects at once: a
        // bare-string @context, a string alsoKnownAs, a missing top-level
        // id, an object serviceEndpoint, a type-less service entry, and a
        // controller-less verification method. The pruning transport strips
        // them all so the valid PDS entry resolves.
        let did = "did:plc:exotic";
        let mut routes = HashMap::new();
        routes.insert(
            format!("https://plc.directory/{did}"),
            (
                200,
                json!({
                    "@context": "https://www.w3.org/ns/did/v1",
                    "alsoKnownAs": "at://exotic.example",
                    "verificationMethod": [{"id": "#atproto", "type": "Multikey"}],
                    "service": [
                        {"id": "#linked_domains", "type": "LinkedDomains",
                         "serviceEndpoint": {"origins": ["https://x.test"]}},
                        {"id": "#no-type", "serviceEndpoint": "https://notme.test"},
                        {"id": "#atproto_pds", "type": "AtprotoPersonalDataServer",
                         "serviceEndpoint": "https://pds.test/"}
                    ]
                }),
            ),
        );
        let atp = stub_atproto(routes);
        let did = Did::new(did.to_owned()).unwrap();
        assert_eq!(
            atp.resolve_pds(&did).await.as_deref(),
            Some("https://pds.test")
        );
    }

    #[test]
    fn percent_decode_never_panics_on_malformed_multibyte_input() {
        // '%' + one hex-ish byte + a multibyte char: byte-slicing would panic
        // mid-codepoint; the byte-wise decoder must pass it through instead.
        assert_eq!(percent_decode("x%aé"), "x%aé");
        assert_eq!(percent_decode("x%3Ay"), "x:y");
        assert_eq!(percent_decode("my%2Dvenue.example"), "my-venue.example");
        assert_eq!(percent_decode("trailing%3"), "trailing%3");
        assert_eq!(percent_decode("%zz"), "%zz");
    }

    #[tokio::test]
    async fn resolve_pds_handles_port_encoded_did_web() {
        let mut routes = HashMap::new();
        routes.insert(
            "https://localhost:8080/.well-known/did.json".to_owned(),
            (
                200,
                json!({
                    "id": "did:web:localhost%3A8080",
                    "service": [{"id": "#atproto_pds", "type": "AtprotoPersonalDataServer",
                                 "serviceEndpoint": "https://localhost:8080"}]
                }),
            ),
        );
        let atp = stub_atproto(routes);
        let did = Did::new("did:web:localhost%3A8080".to_owned()).unwrap();
        assert_eq!(
            atp.resolve_pds(&did).await.as_deref(),
            Some("https://localhost:8080")
        );
    }
}
