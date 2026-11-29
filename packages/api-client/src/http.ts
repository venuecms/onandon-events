import { ApiError, problemError } from './error.ts'

// Isomorphic: `fetch`, `URL` and `AbortSignal` only, so one client serves the
// browser and SSR.

export type QueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<string | number | boolean>

export type Query = Readonly<Record<string, QueryValue>>

export interface RequestOptions {
  signal?: AbortSignal
}

/** Read off the runtime: this package has no DOM lib. */
export type FetchLike = typeof globalThis.fetch

export type Credentials = 'include' | 'same-origin' | 'omit'

export interface ApiClientOptions {
  /** No trailing slash. `''` is same-origin, i.e. the API proxied under the front end. */
  baseUrl: string
  fetch?: FetchLike
  /** `'include'` in a browser; omitted under SSR, which supplies the cookie header itself. */
  credentials?: Credentials
  /** Read per call: under SSR they belong to the request being rendered. */
  headers?: () => Record<string, string> | undefined
  /** Lets SSR carry an API `Set-Cookie` onto the document it renders. */
  onResponse?: (response: Response) => void
}

/** Drops `undefined`/`null` rather than sending them as strings; an array repeats its key. */
export function queryString(query: Query | undefined): string {
  if (!query) return ''
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue
    for (const entry of Array.isArray(value) ? value : [value]) {
      params.append(key, String(entry))
    }
  }
  const search = params.toString()
  return search ? `?${search}` : ''
}

export interface Transport {
  get: <TResult>(
    path: string,
    query?: Query,
    options?: RequestOptions,
  ) => Promise<TResult>
  post: <TResult>(
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ) => Promise<TResult>
  send: (
    method: 'POST' | 'DELETE',
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ) => Promise<void>
}

const JSON_TYPES = ['application/json', 'application/problem+json']

function isJson(response: Response): boolean {
  const type = response.headers.get('content-type') ?? ''
  return JSON_TYPES.some((json) => type.includes(json))
}

/** Undefined for no body or a failed parse; `request` turns that into the error on success. */
async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204 || !isJson(response)) return undefined
  return response.json().catch(() => undefined)
}

export function createTransport(options: ApiClientOptions): Transport {
  const doFetch = options.fetch ?? globalThis.fetch
  const base = options.baseUrl.replace(/\/+$/, '')

  async function request<TResult>(
    method: string,
    path: string,
    init: {
      query?: Query
      body?: unknown
      signal?: AbortSignal
      status?: 204
    },
  ): Promise<TResult> {
    const headers = new Headers(options.headers?.())
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    headers.set('accept', 'application/json')
    const response = await doFetch(`${base}${path}${queryString(init.query)}`, {
      method,
      headers,
      ...(options.credentials ? { credentials: options.credentials } : {}),
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(init.signal ? { signal: init.signal } : {}),
    })
    options.onResponse?.(response)
    const body = await readBody(response)
    if (!response.ok) throw problemError(response.status, body)
    // A 2xx the service cannot have sent (a missing rewrite serving index.html)
    // must fail rather than resolve to a payload-shaped nothing.
    if (init.status !== undefined && response.status !== init.status) {
      throw new ApiError(
        response.status,
        'unexpected_response',
        `The API answered ${response.status} where ${init.status} was the only success`,
      )
    }
    if (body === undefined && init.status === undefined) {
      throw new ApiError(
        response.status,
        'unexpected_response',
        `The API answered ${response.status} with no JSON body`,
      )
    }
    // Unvalidated on purpose: zod here would add ~26kB to the browser bundle.
    return body as TResult
  }

  return {
    get: (path, query, requestOptions) =>
      request('GET', path, { query, signal: requestOptions?.signal }),
    post: (path, body, requestOptions) =>
      request('POST', path, { body, signal: requestOptions?.signal }),
    send: async (method, path, body, requestOptions) => {
      await request<unknown>(method, path, {
        body,
        signal: requestOptions?.signal,
        status: 204,
      })
    },
  }
}
