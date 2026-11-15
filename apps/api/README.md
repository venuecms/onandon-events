# @atoll/api

The Hono service that will host the API surface. Scaffolding until
[VEN-1111](https://github.com/venuecms/venue-events/issues) gives it
middleware, env loading, error mapping and its Node and Vercel entries.

`@atoll/core` is request-neutral as of VEN-1109: session lookup, login, logout
and the OAuth callback all take a `Request` and return the `Set-Cookie` the
caller owes the response (`@atoll/core/auth/request`), so this service drives
the same functions apps/web's server fns do. `@atoll/core/http/public-cache`
holds the CDN policy with no opinion about who writes the headers.

## CSRF: what this service has to replace

apps/web gets CSRF protection from one line in `apps/web/src/start.ts`:

```ts
createCsrfMiddleware({
  filter: ({ handlerType }) => handlerType === 'serverFn',
})
```

Nothing in `@atoll/core` participates, so none of it moved here with the auth
code. What that middleware does today, from `@tanstack/start-client-core`:

- **Scope.** Server-fn RPCs only. Server _route_ handlers — `/api/calendar.ics`,
  `/api/cron/replay`, the media proxy, `/oauth/callback` — are not checked.
- **Decision**, first rule that applies:
  1. `Sec-Fetch-Site` present → must be exactly `same-origin`.
  2. else `Origin` present → must equal the request url's own origin.
  3. else `Referer` present → must be the request's origin, or continue into
     it at a `/`, `?` or `#`.
  4. none of the three present → **rejected**. Fails closed.
- **Failure.** `403 Forbidden`, before the handler runs.
- No token, no session state: it is a header check only.

The rules do not port as written, because the threat model changes when the
browser calls this service from another origin with `credentials: 'include'`
(VEN-1116). What the replacement has to cover:

- **Same-origin is the wrong test.** Every legitimate browser call will arrive
  `Sec-Fetch-Site: cross-site` (or `same-site`) with an `Origin` of the web
  app. The check becomes an **allowlist of configured web origins**, shared
  with the CORS config so the two cannot disagree — an origin CORS permits and
  CSRF rejects is a feature that half works.
- **Scope by effect, not by handler kind.** `handlerType === 'serverFn'` has no
  counterpart here. The rule to encode is: every route that both reads the
  session cookie and is not safe/idempotent must be checked. Expressing it as a
  route-definition property (like the cache policy) rather than a path pattern
  is what keeps a new mutation from arriving unchecked.
- **Keep failing closed.** A cookie-authenticated mutation carrying no
  `Origin`, `Sec-Fetch-Site` or `Referer` must be rejected, not waved through.
- **`atoll_sid` loses `SameSite=Lax` as a backstop.** A cookie sent to another
  origin needs `SameSite=None; Secure`, which is exactly the protection Lax was
  providing underneath the middleware. After that this check is the only layer,
  so it cannot be opt-in. Staying same-site by putting the API behind a path on
  the app's own domain is the alternative; that is a deployment decision for
  scazan, and the cookie attributes follow from it
  (`@atoll/core/auth/cookie`).
- **Exempt what cannot carry an Origin, deliberately.** `/oauth/callback` is a
  top-level GET navigation from the viewer's authorization server and arrives
  cross-site by definition; it is safe because its own `state` parameter is the
  anti-forgery token and the OAuth client verifies it. `/api/cron/replay`
  authenticates with a bearer secret and never reads the cookie. Each exemption
  should say which of those two it is.
