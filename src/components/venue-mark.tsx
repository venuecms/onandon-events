/**
 * The Venue mark (VEN-1015).
 *
 * Same artwork VenueCMS uses as its own product mark — its sidebar and
 * mobile header draw it from `apps/web/src/components/icons/VenueIcon.tsx`,
 * and its `/favicon.svg` is the same rings — copied in rather than reached
 * for across repos, since the two apps share no package.
 *
 * Inline rather than an <img>: `currentColor` lets the rings take the colour
 * of whatever they sit in, which is how the mark stays welded to the wordmark
 * beside it. The PNGs in the CMS repo are raster art baked onto a black
 * square and would read as a sticker on this app's paper surfaces.
 *
 * No intrinsic size — an svg with only a viewBox fills its box — so every
 * caller sizes it, the same contract VenueIcon has.
 */

// Hoisted because nothing about it varies and the one caller is the header on
// every page: rebuilding a 1.5KB path element buys nothing wherever it
// re-renders. (It used to re-render on every navigation — SiteHeader
// subscribed to the location for the returnTo it handed the sign-in link,
// which VEN-1101 took away. The nav rows and the city picker inside it still
// subscribe for themselves.)
const RINGS = (
  <path
    fillRule="evenodd"
    clipRule="evenodd"
    d="M6.948 0.334C10.601 0.334 13.563 3.295 13.563 6.948C13.563 10.601 10.601 13.563 6.948 13.563C3.295 13.563 0.334 10.601 0.334 6.948C0.334 3.295 3.295 0.334 6.948 0.334ZM6.948 13.897C10.786 13.897 13.897 10.786 13.897 6.948C13.897 3.111 10.786 0 6.948 0C3.111 0 0 3.111 0 6.948C0 10.786 3.111 13.897 6.948 13.897ZM12.062 6.947C12.062 4.123 9.773 1.833 6.948 1.833C4.123 1.833 1.834 4.123 1.834 6.947C1.834 9.772 4.123 12.062 6.948 12.062C9.773 12.062 12.062 9.772 12.062 6.947ZM12.396 6.947C12.396 9.956 9.957 12.396 6.948 12.396C3.939 12.396 1.5 9.956 1.5 6.947C1.5 3.939 3.939 1.499 6.948 1.499C9.957 1.499 12.396 3.939 12.396 6.947ZM6.948 3.525C8.838 3.525 10.37 5.057 10.37 6.947C10.37 8.837 8.838 10.369 6.948 10.369C5.059 10.369 3.527 8.837 3.527 6.947C3.527 5.057 5.059 3.525 6.948 3.525ZM6.948 10.869C9.114 10.869 10.87 9.113 10.87 6.947C10.87 4.781 9.114 3.025 6.948 3.025C4.782 3.025 3.027 4.781 3.027 6.947C3.027 9.113 4.782 10.869 6.948 10.869ZM8.87 6.946C8.87 5.885 8.009 5.024 6.948 5.024C5.887 5.024 5.026 5.885 5.026 6.946C5.026 8.008 5.887 8.868 6.948 8.868C8.009 8.868 8.87 8.008 8.87 6.946ZM9.37 6.946C9.37 8.284 8.286 9.368 6.948 9.368C5.61 9.368 4.526 8.284 4.526 6.946C4.526 5.609 5.61 4.524 6.948 4.524C8.286 4.524 9.37 5.609 9.37 6.946ZM7.648 6.949C7.648 6.563 7.334 6.25 6.948 6.25C6.562 6.25 6.249 6.563 6.249 6.949C6.249 7.336 6.562 7.649 6.948 7.65C7.335 7.65 7.648 7.336 7.648 6.949ZM8.148 6.949C8.148 7.612 7.611 8.15 6.948 8.15C6.286 8.149 5.749 7.612 5.749 6.949C5.749 6.287 6.286 5.75 6.948 5.75C7.611 5.75 8.148 6.287 8.148 6.949Z"
    fill="currentColor"
  />
)

export function VenueMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 14 14"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      // Decoration: the words next to it are the accessible name, and a
      // second one here would have a reader say the brand twice.
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {RINGS}
    </svg>
  )
}
