// Lives in packages/core, re-exported from its old path because /welcome
// renders the resolved packs in the browser while the API resolves them.
//
// The catalog keys travel as a union of literals (StarterPackKey), so
// `t(pack.titleKey)` here is what proves every curated key is one this app's
// message catalog carries — core has no catalog to check against.

export * from '@onandon-events/core/onboarding/packs'
