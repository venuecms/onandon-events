// Lives in packages/core, re-exported from its old path because apps/web's
// browser code reads it too. The proxy route that serves what these hrefs
// point at is the API's now (packages/core/src/media/proxy.ts), and the two
// halves of the rewrite have to agree on the path. VEN-1116 is what removes
// this arrow.

export * from '@onandon-events/core/media/url'
