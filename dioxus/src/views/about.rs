use dioxus::prelude::*;

#[component]
pub fn About() -> Element {
    rsx! {
        div { class: "container container--narrow page",
            h1 { "About" }
            div { class: "prose muted",
                p {
                    "VENUE.events is a directory of events published to the AT Protocol under the "
                    code { "community.lexicon.calendar.event" }
                    " lexicon (the same one used by "
                    a {
                        href: "https://smokesignal.events",
                        target: "_blank",
                        rel: "noreferrer",
                        "smokesignal.events"
                    }
                    "). The site subscribes to the public ATProto "
                    a {
                        href: "https://github.com/bluesky-social/jetstream",
                        target: "_blank",
                        rel: "noreferrer",
                        "jetstream"
                    }
                    " firehose, filters commits to that collection, and renders whatever venues "
                    "and organizers publish to their PDS."
                }
                p {
                    "Point at a different jetstream instance with "
                    code { "JETSTREAM_HOST" }
                    " or widen the replay window with "
                    code { "JETSTREAM_HISTORY_DAYS" }
                    "."
                }
            }
        }
    }
}
