use crate::components::badge::{Badge, BadgeVariant};
use crate::components::card::{Card, CardContent, CardDescription, CardHeader, CardTitle};
use crate::display::{format_event_date, safe_href, status_note, truncate};
use crate::types::{EventSource, VenueEvent};
use crate::Route;
use dioxus::prelude::*;

#[component]
pub fn EventCard(event: ReadSignal<VenueEvent>) -> Element {
    let e = event();
    let first_loc = e
        .locations
        .iter()
        .find_map(|l| l.display_name().map(str::to_owned));
    let subtitle = first_loc.unwrap_or_else(|| {
        e.mode
            .map(|m| m.label().to_owned())
            .unwrap_or_else(|| "Location TBA".to_owned())
    });
    let primary_link = e.uris.first().and_then(|u| {
        safe_href(&u.uri).map(|href| {
            (
                href.to_owned(),
                u.name.clone().unwrap_or_else(|| "Details".to_owned()),
            )
        })
    });

    rsx! {
        Card {
            CardHeader {
                div { class: "event-date", {format_event_date(e.starts_at.as_deref())} }
                CardTitle { {e.name.clone()} }
                CardDescription { {subtitle} }
            }
            CardContent {
                if let Some(description) = &e.description {
                    p { class: "event-description", {truncate(description, 240)} }
                }
                div { class: "badge-row",
                    if let Some(note) = status_note(e.status.as_deref()) {
                        Badge { variant: BadgeVariant::Destructive, {note} }
                    }
                    if let Some(mode) = e.mode {
                        Badge { variant: BadgeVariant::Outline, {mode.label()} }
                    }
                    if e.source == EventSource::Local {
                        Badge { variant: BadgeVariant::Outline, "Local" }
                    }
                    for tag in e.tags.clone() {
                        Link {
                            key: "{tag}",
                            to: Route::Home {
                                q: String::new(),
                                location: String::new(),
                                mode: String::new(),
                                tag: tag.clone(),
                            },
                            Badge { variant: BadgeVariant::Secondary, "#{tag}" }
                        }
                    }
                }
                if let Some((href, link_name)) = primary_link {
                    a {
                        class: "event-link",
                        href,
                        target: "_blank",
                        rel: "noreferrer",
                        {link_name}
                    }
                }
            }
        }
    }
}
