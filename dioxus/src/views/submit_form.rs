use crate::api::{submit_local_event, SubmitOutcome};
use crate::components::button::{Button, ButtonVariant};
use crate::components::input::Input;
use crate::components::label::Label;
use crate::components::textarea::Textarea;
use crate::submit::SubmitInput;
use crate::Route;
use dioxus::prelude::*;

#[component]
pub fn Submit() -> Element {
    let name = use_signal(String::new);
    let description = use_signal(String::new);
    let starts_at = use_signal(String::new);
    let mode = use_signal(String::new);
    let location_name = use_signal(String::new);
    let url = use_signal(String::new);
    let tags = use_signal(String::new);

    let mut pending = use_signal(|| false);
    let mut outcome = use_signal(|| None::<SubmitOutcome>);

    let submitted_ok = outcome().map(|o| o.ok).unwrap_or(false);
    let error = outcome().and_then(|o| o.error);

    let submit = move |_| {
        if pending() {
            return;
        }
        pending.set(true);
        let input = SubmitInput {
            name: name(),
            description: description(),
            starts_at: starts_at(),
            mode: mode(),
            location_name: location_name(),
            url: url(),
            tags: tags(),
        };
        spawn(async move {
            let result = submit_local_event(input).await;
            pending.set(false);
            match result {
                Ok(o) => outcome.set(Some(o)),
                Err(err) => outcome.set(Some(SubmitOutcome {
                    ok: false,
                    error: Some(format!("Submission failed: {err}")),
                })),
            }
        });
    };

    rsx! {
        div { class: "container container--narrow page",
            section {
                h1 { "Submit an event" }
                p { class: "muted lede",
                    "Add a show that hasn't been published to AT Proto yet. This stores "
                    "submissions in the shared event store; production would sign and publish "
                    "to your PDS."
                }
            }

            if submitted_ok {
                div { class: "success-panel",
                    h2 { "Event added" }
                    p { class: "muted",
                        "It's now in the listings. Publishing to ATProto requires a signed "
                        code { "community.lexicon.calendar.event" }
                        " record on your PDS — sign-in coming soon."
                    }
                    div { class: "form-actions",
                        Link { to: Route::home(),
                            Button { "Back to listings" }
                        }
                        Button {
                            variant: ButtonVariant::Outline,
                            onclick: move |_| outcome.set(None),
                            "Add another"
                        }
                    }
                }
            } else {
                div { class: "form",
                    div { class: "form-grid",
                        Field { name: "name", label: "Event name", required: true, value: name }
                        Field {
                            name: "startsAt",
                            label: "Starts at",
                            input_type: "datetime-local",
                            value: starts_at,
                        }
                        Field {
                            name: "locationName",
                            label: "Location",
                            placeholder: "Venue or city",
                            value: location_name,
                        }
                        ModeField { value: mode }
                        Field {
                            name: "url",
                            label: "URL",
                            placeholder: "https://…",
                            input_type: "url",
                            value: url,
                        }
                        Field {
                            name: "tags",
                            label: "Tags",
                            placeholder: "music, indie, brooklyn",
                            value: tags,
                        }
                    }
                    div { class: "field",
                        Label { html_for: "description", "Description" }
                        Textarea {
                            id: "description",
                            rows: 4,
                            oninput: {
                                let mut description = description;
                                move |e: FormEvent| description.set(e.value())
                            },
                        }
                    }
                    if let Some(error) = error {
                        p { class: "form-error", {error} }
                    }
                    div { class: "form-actions",
                        Button {
                            disabled: pending(),
                            onclick: submit,
                            if pending() { "Submitting…" } else { "Submit event" }
                        }
                        Link { to: Route::home(),
                            Button { variant: ButtonVariant::Outline, "Cancel" }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn Field(
    name: String,
    label: String,
    #[props(default = String::from("text"))] input_type: String,
    #[props(default)] required: bool,
    #[props(default)] placeholder: String,
    value: Signal<String>,
) -> Element {
    let mut value = value;
    rsx! {
        div { class: "field",
            Label { html_for: name.clone(),
                {label.clone()}
                if required {
                    span { class: "muted", " *" }
                }
            }
            Input {
                id: name.clone(),
                name: name.clone(),
                r#type: input_type.clone(),
                required,
                placeholder: placeholder.clone(),
                value: value(),
                oninput: move |e: FormEvent| value.set(e.value()),
            }
        }
    }
}

#[component]
fn ModeField(value: Signal<String>) -> Element {
    let mut value = value;
    rsx! {
        div { class: "field",
            Label { html_for: "mode", "Mode" }
            select {
                class: "native-select",
                id: "mode",
                name: "mode",
                value: value(),
                onchange: move |e: FormEvent| value.set(e.value()),
                option { value: "", "Unspecified" }
                for mode in crate::types::EventMode::ALL {
                    option { value: mode.as_str(), {mode.label()} }
                }
            }
        }
    }
}
