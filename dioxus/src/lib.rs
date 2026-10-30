pub mod api;
#[cfg(feature = "server")]
pub mod atproto;
#[cfg(feature = "server")]
pub mod backfill;
pub mod components;
#[cfg(feature = "server")]
pub mod discovery;
pub mod display;
pub mod filter;
#[cfg(feature = "server")]
pub mod jetstream;
#[cfg(feature = "server")]
pub mod store;
pub mod submit;
pub mod text;
pub mod types;
pub mod views;

use dioxus::prelude::*;
use views::{About, Home, Shell, Submit};

#[derive(Routable, Clone, Debug, PartialEq)]
#[rustfmt::skip]
pub enum Route {
    #[layout(Shell)]
    #[route("/?:q&:location&:mode&:tag")]
    Home { q: String, location: String, mode: String, tag: String },
    #[route("/submit")]
    Submit {},
    #[route("/about")]
    About {},
}

impl Route {
    /// The listings page with no filters applied.
    pub fn home() -> Self {
        Route::Home {
            q: String::new(),
            location: String::new(),
            mode: String::new(),
            tag: String::new(),
        }
    }
}

const THEME_CSS: Asset = asset!("/assets/dx-components-theme.css");
const APP_CSS: Asset = asset!("/assets/app.css");

fn app() -> Element {
    rsx! {
        document::Title { "VENUE.events — live event listings from AT Proto" }
        document::Meta {
            name: "description",
            content: "Discover live music events published to the AT Protocol by venues. Filter by genre, city, and venue.",
        }
        document::Stylesheet { href: THEME_CSS }
        document::Stylesheet { href: APP_CSS }
        Router::<Route> {}
    }
}

pub fn run() {
    #[cfg(not(feature = "server"))]
    dioxus::launch(app);

    // The server adds the cron replay endpoint next to the Dioxus app, taking
    // over the role of the TS app's /api/cron/replay route handler.
    #[cfg(feature = "server")]
    dioxus::serve(|| async move {
        use dioxus::server::axum::routing::get;
        Ok(dioxus::server::router(app).route("/api/cron/replay", get(server::cron_replay)))
    });
}

#[cfg(feature = "server")]
mod server {
    use dioxus::server::axum::http::{HeaderMap, StatusCode};
    use dioxus::server::axum::response::{IntoResponse, Json};
    use serde_json::json;

    /// GET /api/cron/replay — force a jetstream replay. Guarded by
    /// CRON_SECRET (Bearer) when set, mirroring the TS route handler.
    pub async fn cron_replay(headers: HeaderMap) -> impl IntoResponse {
        if let Ok(secret) = std::env::var("CRON_SECRET") {
            let auth = headers
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default();
            if auth != format!("Bearer {secret}") {
                return (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({"error": "unauthorized"})),
                );
            }
        }
        match crate::jetstream::force_replay().await {
            Ok(stats) => (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "ranMs": stats.ran_ms,
                    "cursorMs": stats.cursor_ms,
                    "eventCount": stats.event_count,
                    "pipeline": stats.pipeline,
                })),
            ),
            Err(err) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({"ok": false, "error": err.to_string()})),
            ),
        }
    }
}
