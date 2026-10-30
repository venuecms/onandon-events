//! Server actions: the client/server seam.

use crate::submit::SubmitInput;
use crate::types::VenueEvent;
use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

/// All events, feed-ordered (upcoming first). Triggers a jetstream replay
/// when the store is cold or stale, like the TS app's loader.
#[get("/api/events")]
pub async fn fetch_events() -> Result<Vec<VenueEvent>> {
    Ok(crate::jetstream::get_all_events().await?)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubmitOutcome {
    pub ok: bool,
    pub error: Option<String>,
}

/// Store a locally submitted event. Validation errors come back as a normal
/// outcome (not a transport error) so the form can render them inline.
#[post("/api/events/submit")]
pub async fn submit_local_event(input: SubmitInput) -> Result<SubmitOutcome> {
    use chrono::Utc;

    let now = Utc::now();
    let rkey = format!(
        "local-{}-{}",
        crate::submit::base36(now.timestamp_millis().max(0) as u128),
        crate::submit::base36(now.timestamp_subsec_nanos() as u128)
    );

    match crate::submit::build_local_event(&input, now, rkey) {
        Ok(event) => {
            // Same admission rule as jetstream ingest: an out-of-horizon
            // event would be accepted here only to be reaped by the next
            // trim — surface the rejection instead of storing phantom data.
            let cutoff = crate::store::ingest_cutoff_ms(now.timestamp_millis());
            if crate::store::event_time_ms(&event).is_none_or(|t| t < cutoff) {
                return Ok(SubmitOutcome {
                    ok: false,
                    error: Some("Events that ended more than ~2 months ago can't be listed.".into()),
                });
            }
            crate::store::upsert_event(&event).await?;
            Ok(SubmitOutcome {
                ok: true,
                error: None,
            })
        }
        Err(message) => Ok(SubmitOutcome {
            ok: false,
            error: Some(message),
        }),
    }
}
