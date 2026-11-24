// Lives in packages/core, re-exported from its old path because apps/web's
// browser code reads it too. Links (artist pages, event ticket/website URIs)
// originate from arbitrary ATProto repos, so they are untrusted, and the same
// rules gate what the API accepts and what the renderer will paint — core's
// markdown and feed renderers are now on the other side of that line.
//
// safeHref and isDid are @onandon/events-contracts', re-exported through core. VEN-1116
// is what removes this arrow.

export {
  bareHost,
  isDid,
  safeDescriptionHref,
  safeHref,
} from '@onandon/events-core/url'
