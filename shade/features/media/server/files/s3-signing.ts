import { createHash, createHmac } from 'node:crypto'

/*
 * AWS Signature Version 4 for S3 (decision 0005 point 13): what `files/s3.ts` signs its four calls with, by `node:crypto` only.
 * The canonical request, the string to sign, the signing key derived from the secret, the date, the region and the
 * service, and the `Authorization` header. The body's SHA-256 is always sent as `x-amz-content-sha256` (bodies are in
 * memory), so nothing is signed as UNSIGNED-PAYLOAD.
 */

export interface S3Credentials {
  accessKeyId: string
  secretAccessKey: string
}

export interface SignInput {
  method: string
  url: URL
  /** Headers to send besides the signed ones SHADE adds (`host`, `x-amz-date`, `x-amz-content-sha256`). */
  headers?: Record<string, string>
  body?: Uint8Array
  region: string
  credentials: S3Credentials
  /** The moment of signing; now when left out. */
  now?: Date
  /** `s3` (the default). */
  service?: string
}

const sha256Hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()

/** RFC 3986 encoding as S3 wants it: everything but unreserved characters; `/` kept in paths. */
export function uriEncode(value: string, keepSlash: boolean): string {
  return Array.from(new TextEncoder().encode(value), (byte) => {
    const char = String.fromCharCode(byte)
    if (/[A-Za-z0-9\-._~]/.test(char) || (keepSlash && char === '/')) return char
    return `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
  }).join('')
}

/** `20130524T000000Z` and `20130524`. */
function stamps(now: Date): { amzDate: string, day: string } {
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  return { amzDate, day: amzDate.slice(0, 8) }
}

/** The path as signed: each segment encoded once (S3 does not double-encode). */
function canonicalPath(url: URL): string {
  return decodeURIComponent(url.pathname).split('/').map(segment => uriEncode(segment, false)).join('/') || '/'
}

function canonicalQuery(url: URL): string {
  return [...url.searchParams.entries()]
    .map(([key, value]) => [uriEncode(key, false), uriEncode(value, false)] as const)
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
}

/**
 * The headers to send for this request: the given ones, plus `host`, `x-amz-date`, `x-amz-content-sha256` and the
 * `Authorization` header that signs them all.
 */
export function signS3Request(input: SignInput): Record<string, string> {
  const { amzDate, day } = stamps(input.now ?? new Date())
  const service = input.service ?? 's3'
  const payloadHash = sha256Hex(input.body ?? new Uint8Array())
  const headers: Record<string, string> = {
    ...Object.fromEntries(Object.entries(input.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])),
    'host': input.url.host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash
  }
  const names = Object.keys(headers).sort()
  const canonicalHeaders = names.map(name => `${name}:${headers[name]!.trim().replace(/\s+/g, ' ')}\n`).join('')
  const signedHeaders = names.join(';')
  const canonicalRequest = [input.method.toUpperCase(), canonicalPath(input.url), canonicalQuery(input.url), canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${day}/${input.region}/${service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${input.credentials.secretAccessKey}`, day), input.region), service), 'aws4_request')
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex')
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  }
}
