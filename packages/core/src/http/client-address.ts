// As trustworthy as the proxy in front: fit for a traffic ceiling, never for
// authorization.

export interface AddressedRequest {
  headers: { get: (name: string) => string | null }
}

// An IPv6 address with a zone id fits.
const MAX_LENGTH = 64

// Lowercased: IPv6 in either case is one address.
export function addressValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim().toLowerCase()
  if (trimmed === '' || trimmed.length > MAX_LENGTH) return undefined
  return trimmed
}

// The forwarded chain's first entry before `x-real-ip`: behind the front end's
// rewrite, `x-real-ip` is the rewrite's own address, the same for every viewer.
export function clientAddress(request: AddressedRequest): string | undefined {
  const [first] = (request.headers.get('x-forwarded-for') ?? '').split(',')
  return (
    addressValue(first) ??
    addressValue(request.headers.get('x-real-ip') ?? undefined)
  )
}
