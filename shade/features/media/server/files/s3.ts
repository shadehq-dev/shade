import { validation } from '../../../../kernel/errors.ts'
import { signS3Request, uriEncode } from './s3-signing.ts'
import type { FilesDriver } from './types.ts'

export interface S3FilesOptions {
  bucket: string
  region: string
  /** Custom endpoint for S3-compatible services (MinIO, R2, Scaleway, Hetzner). */
  endpoint?: string
  accessKeyId: string
  secretAccessKey: string
  /** R2/MinIO usually need path-style addressing. */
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
/** Answers worth another try: the service was busy or failed for a moment. */
const retryable = (status: number) => status === 429 || status >= 500

/** S3's error code from an error body (`<Code>NoSuchBucket</Code>`), read with a pattern: no XML parser. */
const errorCodeOf = (body: string) => /<Code>([A-Za-z0-9.]{1,64})<\/Code>/.exec(body)?.[1]

class S3HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/**
 * Stores files in an S3-compatible bucket (AWS, Scaleway, Hetzner, MinIO, R2), signing its own requests (decision 0037:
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
  const prefix = options.prefix ? options.prefix.replace(/^\/+|\/+$/g, '') + '/' : ''
  const objectKey = (key: string) => `${prefix}${checkKey(key)}`
  const send = options.fetch ?? fetch
  const credentials = { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey }

  /** The object's address, as the bucket is reached. */
  function addressOf(key: string): URL {
    const path = key.split('/').map(segment => uriEncode(segment, false)).join('/')
    if (!options.endpoint) return new URL(`https://${options.bucket}.s3.${options.region}.amazonaws.com/${path}`)
    const endpoint = new URL(options.endpoint)
    const base = endpoint.pathname.replace(/\/+$/, '')
    if (options.forcePathStyle) return new URL(`${endpoint.protocol}//${endpoint.host}${base}/${uriEncode(options.bucket, false)}/${path}`)
    return new URL(`${endpoint.protocol}//${options.bucket}.${endpoint.host}${base}/${path}`)
  }

  /** One signed request, tried up to three times; the answer, whatever its status (the caller reads it). */
  async function request(method: string, key: string, action: string, body?: Uint8Array, headers: Record<string, string> = {}): Promise<Response> {
    const url = addressOf(objectKey(key))
    let last: unknown
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      if (attempt > 1) await new Promise(resolve => setTimeout(resolve, 100 * 2 ** (attempt - 2)))
      try {
        const signed = signS3Request({ method, url, headers, ...(body ? { body } : {}), region: options.region, credentials })
        const response = await send(url, { method, headers: signed, ...(body ? { body: body as BodyInit } : {}), signal: AbortSignal.timeout(TIMEOUT_MS) })
        if (retryable(response.status) && attempt < ATTEMPTS) {
          await response.body?.cancel()
          last = new S3HttpError(response.status, `S3 ${action} of "${key}" failed: ${response.status}`)
          continue
        }
        return response
      } catch (error) {
        last = error
      }
    }
    if (last instanceof S3HttpError) throw last
    throw new Error(`S3 ${action} of "${key}" failed: ${last instanceof Error ? last.name : 'error'}`)
  }

  /** An answer that isn't a success, as an error with the status and S3's code (HEAD has no body: the status only). */
  async function fail(response: Response, action: string, key: string): Promise<never> {
    const code = response.body ? errorCodeOf(await response.text().catch(() => '')) : undefined
    throw new S3HttpError(response.status, `S3 ${action} of "${key}" failed: ${response.status}${code ? ` ${code}` : ''}`)
  }

  return {
    async put(key, body, putOptions) {
      const contentType = putOptions?.contentType ?? 'application/octet-stream'
      const response = await request('PUT', key, 'put', body, {
        'content-type': contentType,
        'cache-control': 'public, max-age=31536000, immutable',
        // A bucket serves no Content-Security-Policy: an SVG opened on its own is downloaded, not shown at the bucket's
        // address (an <img> shows it all the same). The SVG passed the upload check; this is the second layer.
        ...(contentType === 'image/svg+xml' ? { 'content-disposition': 'attachment' } : {})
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
