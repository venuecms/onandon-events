use super::event_card::EventCard;
use crate::api::fetch_events;
use crate::components::button::{Button, ButtonVariant};
use crate::components::input::Input;
use crate::components::label::Label;
use crate::filter::{clean_param, collect_facets, filter_events};
use crate::types::{EventFilters, EventMode};
use crate::Route;
use dioxus::prelude::*;

#[component]
pub fn Home(
    q: ReadSignal<String>,
    location: ReadSignal<String>,
    mode: ReadSignal<String>,
    tag: ReadSignal<String>,
) -> Element {
    let events = use_loader(fetch_events)?;

    let filters = use_memo(move || EventFilters {
        q: clean_param(&q()),
        location: clean_param(&location()),
        mode: clean_param(&mode()),
        tag: clean_param(&tag()),
        ..EventFilters::default()
    });

    let facets = use_memo(move || collect_facets(&events()));
    let visible = use_memo(move || filter_events(&events(), &filters()));
    let count = visible().len();
    let any_active = use_memo(move || filters() != EventFilters::default());

    // One route builder per param: each select replaces only its own value.
    let on_q = move |v: String| {
        navigator().replace(Route::Home {
            q: v,
            location: location(),
            mode: mode(),
            tag: tag(),
        });
    };
    let on_location = move |v: String| {
        navigator().replace(Route::Home {
            q: q(),
            location: v,
            mode: mode(),
            tag: tag(),
        });
    };
    let on_mode = move |v: String| {
        navigator().replace(Route::Home {
            q: q(),
            location: location(),
            mode: v,
            tag: tag(),
        });
    };
    let on_tag = move |v: String| {
        navigator().replace(Route::Home {
            q: q(),
            location: location(),
            mode: mode(),
            tag: v,
        });
    };

    let f = facets();
    let location_options: Vec<(String, String)> =
        f.locations.iter().map(|o| (o.clone(), o.clone())).collect();
    let mode_options: Vec<(String, String)> = f
        .modes
        .iter()
        .map(|o| {
            let label = EventMode::parse(o)
                .map(|m| m.label().to_owned())
                .unwrap_or_else(|| o.clone());
            (o.clone(), label)
        })
        .collect();
    let tag_options: Vec<(String, String)> =
        f.tags.iter().map(|o| (o.clone(), o.clone())).collect();

    rsx! {
        div { class: "container page",
            section {
                h1 { "Live events" }
                p { class: "muted lede",
                    "Live "
                    code { "community.lexicon.calendar.event" }
                    " records streamed from the ATProto jetstream. Filter by location or attendance mode. Got a show? "
                    Link { to: Route::Submit {}, "Add it here" }
                    "."
                }
            }

            div { class: "filters",
                div { class: "field",
                    Label { html_for: "q", "Search" }
                    Input {
                        id: "q",
                        value: q(),
                        placeholder: "Event, description, place, tag…",
                        oninput: move |e: FormEvent| on_q(e.value()),
                    }
                }
                FilterSelect {
                    id: "filter-location",
                    label: "Location",
                    placeholder: "All locations",
                    value: location(),
                    options: location_options,
                    onchange: on_location,
                }
                FilterSelect {
                    id: "filter-mode",
                    label: "Mode",
                    placeholder: "Any mode",
                    value: mode(),
                    options: mode_options,
                    onchange: on_mode,
                }
                FilterSelect {
                    id: "filter-tag",
                    label: "Tag",
                    placeholder: "Any tag",
                    value: tag(),
                    options: tag_options,
                    onchange: on_tag,
                }
                div { class: "field",
                    Button {
                        variant: ButtonVariant::Outline,
                        disabled: !any_active(),
                        onclick: move |_| {
                            navigator().replace(Route::home());
                        },
                        "Reset"
                    }
                }
            }

            section {
                div { class: "result-count muted",
                    if count == 1 {
                        "1 event"
                    } else {
                        "{count} events"
                    }
                }
                if count == 0 {
                    div { class: "empty-state muted", "No events match those filters." }
                } else {
                    div { class: "card-grid",
                        for event in visible() {
                            EventCard { key: "{event.uri}", event: event.clone() }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn FilterSelect(
    id: String,
    label: String,
    placeholder: String,
    value: String,
    options: Vec<(String, String)>,
    onchange: EventHandler<String>,
) -> Element {
    let raw = if value.is_empty() { "all".to_owned() } else { value };
    // The select's value must match an option's exact spelling or the browser
    // resets to the placeholder; URL params arrive in whatever case the tag
    // badge or a shared link carried, so map to the canonical option first.
    let current = options
        .iter()
        .find(|(v, _)| v.eq_ignore_ascii_case(&raw))
        .map(|(v, _)| v.clone())
        .unwrap_or(raw);
    // An active URL value that facets no longer (or never) offer must still
    // render as selected, or the select reads "All" while the list is
    // filtered and the user can't see what to clear.
    let stale = current != "all" && !options.iter().any(|(v, _)| *v == current);
    rsx! {
        div { class: "field",
            Label { html_for: id.clone(), {label.clone()} }
            select {
                id: id.clone(),
                class: "native-select",
                value: current.clone(),
                onchange: move |e: FormEvent| {
                    let picked = e.value();
                    onchange.call(if picked == "all" { String::new() } else { picked });
                },
                option { value: "all", selected: current == "all", {placeholder.clone()} }
                if stale {
                    option { value: current.clone(), selected: true, {current.clone()} }
                }
                for (opt, opt_label) in options {
                    option {
                        key: "{opt}",
                        value: opt.clone(),
                        selected: current.eq_ignore_ascii_case(&opt),
                        {opt_label.clone()}
                    }
                }
            }
        }
    }
}
