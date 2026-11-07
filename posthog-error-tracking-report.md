# PostHog Error Tracking

> ⚠️ **Needs your attention**
> - In the linked Vercel project `venue-events`, add `POSTHOG_API_KEY`, `POSTHOG_PROJECT_ID`, and `POSTHOG_HOST` under Settings → Environment Variables for every environment that runs a deploy build, at least Production and Preview.
> - Also configure `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` in those same Vercel environments, using the exact names expected by the app, then redeploy because Vite inlines them at build time.
> - Enable Vercel automatic System Environment Variables if disabled, so the native `VERCEL_GIT_*` metadata is available during builds.

## What you still need to do

1. In the linked Vercel project `venue-events`, open **Settings → Environment Variables** and add these variables for each environment that performs a deploy build (at least **Production** and **Preview**):
   - `POSTHOG_API_KEY` — mark it Sensitive. The value is already available in the local root `.env`; do not commit it.
   - `POSTHOG_PROJECT_ID` — set it to `338970`.
   - `POSTHOG_HOST` — set it to the configured PostHog host.
2. In the same Vercel environments, ensure the existing runtime variables `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` are configured under exactly those names. Redeploy after adding or changing them.
3. Enable Vercel’s automatic **System Environment Variables** exposure if it is disabled. The repository has no CI workflow or deploy script to edit: Vercel’s native Git deployment supplies the release metadata.

## What is working now

Uncaught errors reach PostHog through the existing browser exception capture and TanStack route/render error handling, plus server-side Node exception capture and request middleware:

- `src/lib/analytics/config.ts` and `src/lib/analytics/client.ts` retain the browser setup with `capture_exceptions: true`.
- `src/routes/__root.tsx` reports TanStack-owned route and render failures through the existing root error component.
- `src/lib/analytics/server.ts` provides a server-only `posthog-node` singleton with exception autocapture.
- `src/start.ts` captures errors escaping TanStack Start request work, flushes briefly so short-lived requests can send the exception, and rethrows for normal framework handling.

The SDK is now installed and initialized for server-side error tracking (`posthog-node`); the project started this work without that server capture path.

## Source maps and production builds

Source-map upload is wired in:

- `vite.config.ts`
- `package.json`
- `pnpm-lock.yaml`

The exact production build command is `pnpm build`. It is set up to upload source maps whenever `POSTHOG_API_KEY`, `POSTHOG_PROJECT_ID`, and `POSTHOG_HOST` are present where the build runs. The credentialed verification build completed successfully, ran the PostHog Rollup plugin’s `writeBundle` hook, injected chunk IDs, and removed uploaded generated maps afterward. Every production build with those variables available will upload its source maps. The reusable verification handoff did not retain an exact release name or uploaded-file count.

## Verification

The verified command was `pnpm build`, and it passed. The build used upload credentials, and generated browser bundles contained PostHog chunk IDs; uploaded generated maps were removed afterward. Type checking and the relevant lint checks also passed.

To verify the integration yourself, trigger an error and inspect:

- Errors: https://eu.posthog.com/project/338970/error_tracking
- Uploaded symbol sets: https://eu.posthog.com/project/338970/error_tracking/configuration

Release linking was not wired in this run. Local runs, tests, and pull-request builds therefore remain unchanged and do not send a release ID. The existing Vercel deploy path should keep using Vercel’s native Git metadata; no repository-owned release-linking configuration was added.
