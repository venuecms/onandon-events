use crate::components::button::{Button, ButtonSize};
use crate::Route;
use dioxus::prelude::*;

/// Site chrome: header, routed content, footer.
#[component]
pub fn Shell() -> Element {
    rsx! {
        header { class: "site-header",
            div { class: "container",
                Link { class: "brand", to: Route::home(), "VENUE" span { class: "muted", ".events" } }
                nav {
                    Link { to: Route::home(), "Listings" }
                    Link { to: Route::About {}, "About" }
                    Link { to: Route::Submit {},
                        Button { size: ButtonSize::Sm, "Submit event" }
                    }
                }
            }
        }
        main {
            Outlet::<Route> {}
        }
        footer { class: "site-footer",
            div { class: "container", "Powered by AT Protocol." }
        }
    }
}
