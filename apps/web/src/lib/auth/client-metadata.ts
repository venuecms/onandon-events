import { buildAtprotoLoopbackClientMetadata } from '@atproto/oauth-client-node'
import type { OAuthClientMetadataInput } from '@atproto/oauth-client-node'
import { BRAND_NAME } from '#/lib/brand'

export const OAUTH_SCOPE = 'atproto transition:generic'
export const CALLBACK_PATH = '/oauth/callback'
export const METADATA_PATH = '/oauth/client-metadata.json'

/** Loopback redirects must use an IP literal, not `localhost`. */
const DEV_ORIGIN = 'http://127.0.0.1:3000'

/**
 * Client metadata for the atproto OAuth flow.
 *
 * With a public `appUrl` (https) this is a discoverable client whose
 * `client_id` is the served metadata URL. Without one — or with any
 * non-https url, since authorization servers reject http discoverable
 * clients — it falls back to the spec's loopback client, which PDSes
 * accept without a publicly reachable metadata document.
 */
export function buildClientMetadata(
  appUrl: string | undefined,
): OAuthClientMetadataInput & { client_id: string } {
  if (!appUrl || new URL(appUrl).protocol !== 'https:') {
    return buildAtprotoLoopbackClientMetadata({
      scope: OAUTH_SCOPE,
      redirect_uris: [`${DEV_ORIGIN}${CALLBACK_PATH}`],
    })
  }

  const origin = new URL(appUrl).origin
  return {
    client_id: `${origin}${METADATA_PATH}`,
    // What the viewer's PDS calls us on its consent screen. The client_id
    // above is the identity; this is only the label beside it, so renaming it
    // renames nothing an authorization server has on file.
    client_name: BRAND_NAME,
    client_uri: origin,
    redirect_uris: [`${origin}${CALLBACK_PATH}`],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: OAUTH_SCOPE,
    application_type: 'web',
    token_endpoint_auth_method: 'none',
    dpop_bound_access_tokens: true,
  }
}
