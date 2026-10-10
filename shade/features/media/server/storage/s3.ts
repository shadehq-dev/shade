import { validation } from '../../../../platform/errors'
import { encodeKeySegment, sha256Hex, signRequest } from './sigv4'
import type { StorageDriver } from './types'

export interface S3StorageOptions {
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
  /** Injected for tests. */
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

/**
 * Stores files in an S3-compatible bucket (AWS, Scaleway, Hetzner, MinIO, R2), signing each request with SigV4
 * (`sigv4.ts`, node:crypto; no SDK).
 * - Keys are checked like local storage's, then `prefix` is put in front.
 * - `put`: PutObject with the content type and `Cache-Control: public, max-age=31536000, immutable` (keys are
 *   content-addressed, so a key never changes content).
 * - `get`: GetObject → bytes; 404 → `null`. `delete`: DeleteObject (a missing key is fine). `exists`: HeadObject.
 * - `url`: `${publicBaseUrl}/${prefix}${key}`, each segment encoded.
 * - Errors carry the status and S3's error code, never the credentials. Every call times out after 30 seconds.
 */
export function createS3Storage(options: S3StorageOptions): StorageDriver {
  const http = options.fetch ?? fetch
  const prefix = options.prefix ? options.prefix.replace(/^\/+|\/+$/g, '') + '/' : ''
  const endpoint = new URL(options.endpoint ?? `https://s3.${options.region}.amazonaws.com`)
  const credentials = { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey }
  const encodedPath = (key: string) => `${prefix}${checkKey(key)}`.split('/').map(encodeKeySegment).join('/')

  /** The object's URL: `https://bucket.s3.region.amazonaws.com/key`, or `https://endpoint/bucket/key`. */
  function objectUrl(key: string): URL {
    const url = new URL(endpoint)
    const base = url.pathname.replace(/\/+$/, '')
    if (options.forcePathStyle) url.pathname = `${base}/${encodeKeySegment(options.bucket)}/${encodedPath(key)}`
    else {
      url.hostname = `${options.bucket}.${url.hostname}`
      url.pathname = `${base}/${encodedPath(key)}`
    }
    return url
  }

  async function send(method: string, key: string, init: { body?: Uint8Array, headers?: Record<string, string> } = {}): Promise<Response> {
    const url = objectUrl(key)
    const headers = signRequest({ method, url, region: options.region, credentials, headers: init.headers ?? {}, payloadHash: sha256Hex(init.body ?? '') })
    // A Uint8Array is a valid body; the DOM types only take ones backed by a plain ArrayBuffer.
    return http(url, { method, headers, ...(init.body ? { body: init.body as NonNullable<RequestInit['body']> } : {}), signal: AbortSignal.timeout(30_000) })
  }

  async function fail(response: Response, action: string, key: string): Promise<never> {
    const text = await response.text().catch(() => '')
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? response.statusText
    throw new Error(`S3 ${action} of "${key}" failed: ${response.status} ${code}`)
  }

  return {
    async put(key, body, putOptions) {
      const response = await send('PUT', key, {
        body,
        headers: {
          'content-type': putOptions?.contentType ?? 'application/octet-stream',
          'cache-control': 'public, max-age=31536000, immutable'
        }
      })
      if (!response.ok) await fail(response, 'put', key)
    },
    async get(key) {
      const response = await send('GET', key)
      if (response.status === 404) return null
      if (!response.ok) await fail(response, 'get', key)
      return new Uint8Array(await response.arrayBuffer())
    },
    async delete(key) {
      const response = await send('DELETE', key)
      if (!response.ok && response.status !== 404) await fail(response, 'delete', key)
    },
    async exists(key) {
      const response = await send('HEAD', key)
      if (response.status === 404) return false
      if (!response.ok) await fail(response, 'exists check', key)
      return true
    },
    url(key) {
      return `${options.publicBaseUrl.replace(/\/+$/, '')}/${encodedPath(key)}`
    }
  }
}
