import { throughBreaker } from '../../../../../kernel/breaker.ts'
import { validation } from '../../../../../kernel/errors.ts'
import { signS3Request, uriEncode } from './s3-signing.ts'
import type { FilesDriver } from './types.ts'

export interface S3FilesOptions {
  /** Who calls, for the bucket's circuit breaker (decision 0018 point 13): `media` or `backups`. */
  owner: 'media' | 'backups'
  bucket: string
  region: string
  /** Custom endpoint for S3-compatible services (RustFS, R2, Scaleway, Hetzner). */
  endpoint?: string
  accessKeyId: string
  secretAccessKey: string
  /** R2 and RustFS usually need path-style addressing. */
  forcePathStyle?: boolean
  /** Public base URL for objects (bucket website or CDN), without trailing slash. */
  publicBaseUrl: string
  /** Optional key prefix inside the bucket, e.g. `shade/`. */
  prefix?: string
  /** Injected for tests: answers the driver's requests in place of the network. */
  fetch?: typeof fetch
}

/** Keys as local storage accepts them: relative, forward slashes, no `..` or empty segments. */
function checkKey(key: string): string {
  const segments = key.split('/')
  if (!key || key.startsWith('/') || key.includes('\\') || segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw validation(`Invalid storage key "${key}"`)
  }
  return key
}

const ATTEMPTS = 3
const TIMEOUT_MS = 30_000

/**
 * How long one attempt at storing `bytes` may take: 30 seconds, plus a second per MB (a 100 MB video gets over two
 * minutes, enough below 27 Mbit/s of upload), at most the 5 minutes a part of a multipart upload gets.
 */
export function putTimeoutMs(bytes: number): number {
  return Math.min(TIMEOUT_MS + Math.floor(bytes / 1_048_576) * 1_000, 5 * 60_000)
}
/** Answers worth another try: the service was busy or failed for a moment. */
const retryable = (status: number) => status === 429 || status >= 500

/** S3's error code from an error body (`<Code>NoSuchBucket</Code>`), read with a pattern: no XML parser. */
export const errorCodeOf = (body: string) => /<Code>([A-Za-z0-9.]{1,64})<\/Code>/.exec(body)?.[1]

export class S3HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface S3RequestInit {
  body?: Uint8Array
  headers?: Record<string, string>
  /** Query parameters (multipart upload, listing), signed with the request. */
  query?: Record<string, string>
  /** Aborts the request and its retries (a lost lease, a stopping worker). */
  signal?: AbortSignal
  /** Per attempt, the body included (default 30 seconds): a part of a large upload or a stream being read takes longer. */
  timeoutMs?: number
}

/** What the media driver and the object client (`s3-objects.ts`) share: signed requests with their retries, and errors. */
export interface S3Requester {
  /** The key as stored: `prefix` in front, the key checked like local storage's. */
  objectKey: (key: string) => string
  /** The configured prefix with its trailing slash, or ''. */
  prefix: string
  /** One signed request, tried up to three times; the answer, whatever its status (the caller reads it). `key` null: the bucket itself. */
  request: (method: string, key: string | null, action: string, init?: S3RequestInit) => Promise<Response>
  /** An answer that isn't a success, as an error with the status and S3's code (HEAD has no body: the status only). */
  fail: (response: Response, action: string, key: string) => Promise<never>
}

export function createS3Requester(options: S3FilesOptions): S3Requester {
  const prefix = options.prefix ? options.prefix.replace(/^\/+|\/+$/g, '') + '/' : ''
  const objectKey = (key: string) => `${prefix}${checkKey(key)}`
  const send = options.fetch ?? fetch
  const credentials = { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey }

  /** The address of an object, or of the bucket itself (an empty key). */
  function addressOf(key: string, query: Record<string, string> = {}): URL {
    const path = key.split('/').map(segment => uriEncode(segment, false)).join('/')
    let url: URL
    if (!options.endpoint) url = new URL(`https://${options.bucket}.s3.${options.region}.amazonaws.com/${path}`)
    else {
      const endpoint = new URL(options.endpoint)
      const base = endpoint.pathname.replace(/\/+$/, '')
      url = options.forcePathStyle
        ? new URL(`${endpoint.protocol}//${endpoint.host}${base}/${uriEncode(options.bucket, false)}/${path}`)
        : new URL(`${endpoint.protocol}//${options.bucket}.${endpoint.host}${base}/${path}`)
    }
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
    return url
  }

  /** A request through the owner's breaker for the bucket's host, its three attempts counted as one call (decision 0018 point 13). */
  function request(method: string, key: string | null, action: string, init: S3RequestInit = {}): Promise<Response> {
    const url = addressOf(key === null ? '' : objectKey(key), init.query)
    return throughBreaker(options.owner, url, () => attempts(url, method, key, action, init), { timeoutMs: (init.timeoutMs ?? TIMEOUT_MS) * ATTEMPTS })
  }

  async function attempts(url: URL, method: string, key: string | null, action: string, init: S3RequestInit): Promise<Response> {
    const { body, headers = {}, signal } = init
    const named = key ?? 'the bucket'
    let last: unknown
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      signal?.throwIfAborted()
      if (attempt > 1) await new Promise(resolve => setTimeout(resolve, 100 * 2 ** (attempt - 2)))
      try {
        const signed = signS3Request({ method, url, headers, ...(body ? { body } : {}), region: options.region, credentials })
        const timeout = AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS)
        const response = await send(url, { method, headers: signed, ...(body ? { body: body as BodyInit } : {}), signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
        if (retryable(response.status) && attempt < ATTEMPTS) {
          await response.body?.cancel()
          last = new S3HttpError(response.status, `S3 ${action} of "${named}" failed: ${response.status}`)
          continue
        }
        return response
      } catch (error) {
        // Stopped on purpose: not tried again.
        if (signal?.aborted) throw signal.reason
        last = error
      }
    }
    if (last instanceof S3HttpError) throw last
    throw new Error(`S3 ${action} of "${named}" failed: ${last instanceof Error ? last.name : 'error'}`)
  }

  async function fail(response: Response, action: string, key: string): Promise<never> {
    const code = response.body ? errorCodeOf(await response.text().catch(() => '')) : undefined
    throw new S3HttpError(response.status, `S3 ${action} of "${key}" failed: ${response.status}${code ? ` ${code}` : ''}`)
  }

  return { objectKey, prefix, request, fail }
}

/**
 * Stores files in an S3-compatible bucket (AWS, Scaleway, Hetzner, RustFS, R2), signing its own requests (decision 0008 point 13:
 * Signature Version 4 in `s3-signing.ts`, sent with `fetch`; no SDK).
 * - Keys are checked like local storage's, then `prefix` is put in front.
 * - `put`: PUT with the content type and `Cache-Control: public, max-age=31536000, immutable` (keys are random UUIDs,
 *   never rewritten, so a key never changes content); an SVG with `Content-Disposition: attachment`.
 * - `get`: GET → bytes; missing → `null`. `delete`: DELETE (a missing key is fine). `exists`: HEAD.
 * - `url`: `${publicBaseUrl}/${prefix}${key}`, each segment encoded.
 * - Addresses: `https://<bucket>.s3.<region>.amazonaws.com/<key>`, or the endpoint's, path-style when asked
 *   (`<endpoint>/<bucket>/<key>`) or virtual-hosted (`<bucket>.<endpoint host>`).
 * - Each attempt times out after 30 seconds; at most three, again only after a network error, a 5xx or a 429, with a
 *   short backoff. No checksum headers beyond the content hash, which every S3-compatible service accepts.
 * - Errors name the action, the key, the status and S3's error code; never the credentials or the request's headers.
 */
export function createS3Files(options: S3FilesOptions): FilesDriver {
  const { objectKey, request, fail } = createS3Requester(options)

  return {
    async put(key, body, putOptions) {
      const contentType = putOptions?.contentType ?? 'application/octet-stream'
      const response = await request('PUT', key, 'put', {
        body,
        timeoutMs: putTimeoutMs(body.byteLength),
        headers: {
          'content-type': contentType,
          'cache-control': 'public, max-age=31536000, immutable',
          // A bucket serves no Content-Security-Policy: an SVG opened on its own is downloaded, not shown at the bucket's
          // address (an <img> shows it all the same). The SVG passed the upload check; this is the second layer.
          ...(contentType === 'image/svg+xml' ? { 'content-disposition': 'attachment' } : {})
        }
      })
      if (!response.ok) await fail(response, 'put', key)
      await response.body?.cancel()
    },
    async get(key) {
      const response = await request('GET', key, 'get')
      if (response.status === 404) {
        await response.body?.cancel()
        return null
      }
      if (!response.ok) return fail(response, 'get', key)
      return new Uint8Array(await response.arrayBuffer())
    },
    async delete(key) {
      const response = await request('DELETE', key, 'delete')
      if (!response.ok && response.status !== 404) await fail(response, 'delete', key)
      await response.body?.cancel()
    },
    async exists(key) {
      const response = await request('HEAD', key, 'exists check')
      if (response.status === 404) return false
      if (!response.ok) return fail(response, 'exists check', key)
      return true
    },
    url(key) {
      return `${options.publicBaseUrl.replace(/\/+$/, '')}/${objectKey(key).split('/').map(encodeURIComponent).join('/')}`
    }
  }
}
