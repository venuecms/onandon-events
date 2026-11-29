import { buildAtprotoLoopbackClientMetadata } from '@atproto/oauth-client-node'
import type { OAuthClientMetadataInput } from '@atproto/oauth-client-node'
import { BRAND_NAME } from '../brand.ts'

export const OAUTH_SCOPE = 'atproto transition:generic'
export const CALLBACK_PATH = '/oauth/callback'
export const METADATA_PATH = '/oauth/client-metadata.json'

/** Loopback redirects must use an IP literal, not `localhost`. */
const DEV_ORIGIN = 'http://127.0.0.1:3000'

/**
 * Discoverable client for an https `appUrl`; otherwise the loopback client,
 * since authorization servers reject http discoverable clients.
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
    // Only a label: renaming it changes nothing an authorization server has on file.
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
