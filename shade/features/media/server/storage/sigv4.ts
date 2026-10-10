import { createHash, createHmac } from 'node:crypto'

/*
 * AWS Signature Version 4 for S3 requests, with node:crypto only (no S3 SDK). This is the one place that signs:
 * swapping it for a library (aws4fetch) changes nothing else in the S3 driver. Checked against the worked
 * example in AWS's S3 documentation (sigv4.test.ts).
 * https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
 */

export interface Credentials {
  accessKeyId: string
  secretAccessKey: string
}

export interface SignInput {
  method: string
  url: URL
  /** Headers to send and sign (lowercase or not); `host`, `x-amz-date` and `x-amz-content-sha256` are added. */
  headers?: Record<string, string>
  /** The body's SHA-256 in hex; default the empty body's. */
  payloadHash?: string
  region: string
  service?: string
  credentials: Credentials
  now?: Date
}

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data).digest()

/** RFC 3986 encoding, as SigV4 wants it (`encodeURIComponent` leaves `!'()*` alone). */
const encode = (value: string): string => encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

/** The headers to send: the given ones plus the signature's (`authorization`, `x-amz-date`, `x-amz-content-sha256`). */
export function signRequest(input: SignInput): Record<string, string> {
  const service = input.service ?? 's3'
  const now = input.now ?? new Date()
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const date = amzDate.slice(0, 8)
  const payloadHash = input.payloadHash ?? sha256Hex('')

  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(input.headers ?? {})) headers[name.toLowerCase()] = String(value).trim().replace(/\s+/g, ' ')
  headers.host = input.url.host
  headers['x-amz-date'] = amzDate
  headers['x-amz-content-sha256'] = payloadHash

  const names = Object.keys(headers).sort()
  // The path as sent (already encoded once by the caller); S3 does not encode it again.
  const canonicalUri = input.url.pathname || '/'
  const canonicalQuery = [...input.url.searchParams.entries()]
    .map(([name, value]) => [encode(name), encode(value)] as const)
    .sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&')
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    names.map(name => `${name}:${headers[name]}\n`).join(''),
    names.join(';'),
    payloadHash
  ].join('\n')

  const scope = `${date}/${input.region}/${service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const key = hmac(hmac(hmac(hmac(`AWS4${input.credentials.secretAccessKey}`, date), input.region), service), 'aws4_request')
  const signature = createHmac('sha256', key).update(stringToSign).digest('hex')

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`
  }
}

/** One path segment of an S3 key, encoded for the URL (and so for the canonical URI). */
export const encodeKeySegment = encode
