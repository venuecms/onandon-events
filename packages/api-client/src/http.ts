import { ApiError, problemError } from './error.ts'

// The transport every typed method in ./client.ts is written on: one place
// that knows how a request is addressed, how a query string is spelled, and
// what a refusal becomes. Isomorphic by rule — `fetch`, `URL` and
// `AbortSignal` and nothing else, so the same client serves a browser and an
// SSR render.

/** What a query parameter may be before it is a string, or absent. */
export type QueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<string | number | boolean>

export type Query = Readonly<Record<string, QueryValue>>

export interface RequestOptions {
  /** Threaded from react-query, so a cancelled read really stops. */
  signal?: AbortSignal
}

/**
 * `fetch`'s own signature, read off the runtime rather than named: this
 * package is typed against @types/node alone — no DOM lib, so nothing here can
 * reach for a `document` — and the credential modes are spelled out below for
 * the same reason.
 */
export type FetchLike = typeof globalThis.fetch

/** What a browser caller passes; SSR passes nothing and sends its own cookie. */
export type Credentials = 'include' | 'same-origin' | 'omit'

export interface ApiClientOptions {
  /**
   * Origin the API is served from, with no trailing slash. `''` is
   * same-origin, which is what a deployment that proxies the API under its own
   * hostname wants — and the only arrangement where the browser's cookie needs
   * no second thought.
   */
  baseUrl: string
  /** Overridden by a test, and by a runtime whose global is not the one to use. */
  fetch?: FetchLike
  /**
   * `'include'` in a browser, so the session cookie travels cross-origin.
   * Omitted under SSR, where there is no ambient cookie jar and the header is
   * supplied explicitly.
   */
  credentials?: Credentials
  /**
   * Headers to put on every request, read per call rather than closed over: an
   * SSR client forwards the viewer's own `cookie` and `accept-language`, and
   * those belong to the request being rendered, not to the client.
   */
  headers?: () => Record<string, string> | undefined
  /**
   * Every response, before its body is read. An SSR caller uses this to carry
   * a `Set-Cookie` the API emitted (the session teardown) onto the document it
   * is rendering, which is otherwise dropped.
   */
  onResponse?: (response: Response) => void
}

/**
 * A query string, or `''` when nothing survives.
 *
 * Absent is absent: `undefined` and `null` are dropped rather than sent as the
 * strings "undefined" and "null", which every input schema in @onandon/events-contracts
 * would then read as a filter the viewer never set. An array repeats its key,
 * which is how the API reads a multi-select (see the tag filter).
 */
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
  /** A write whose answer is nothing: 204, and no body to read. */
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

/**
 * The parsed body, or undefined for a response that has none.
 *
 * A failed parse is not re-raised: on an error response the status is already
 * the answer, and on a success one `request` below turns the absence into the
 * error, which reads better than a syntax error naming a byte offset.
 */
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
      /**
       * The only success this call accepts. Every mutation on the `/v1`
       * surface answers 204 and nothing else, so "no body" is the answer
       * rather than a missing one — but only at that status.
       */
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
    // A 2xx this call cannot have come from the service is not an answer: it
    // is something in front of it — a missing rewrite that let the front
    // end's own index.html answer, a captive portal. Resolving it would hand
    // a component a payload-shaped nothing and crash it in render rather than
    // failing the read, and for a mutation it is worse: a 200 of HTML would
    // report a delete or a sign-out that never happened.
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
    // Unvalidated beyond that, deliberately: the schemas that describe these
    // payloads are zod, and running them here would put ~26kB of validator in
    // the browser for an answer this deployment's own service produced from
    // those same schemas. The OpenAPI document is where a third-party client
    // gets its guarantees.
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
