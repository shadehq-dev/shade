import type { S3ClientConfig } from '@aws-sdk/client-s3'
import { validation } from '../../../../kernel/errors.ts'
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
  /** Injected for tests: answers the SDK's HTTP requests. */
  requestHandler?: S3ClientConfig['requestHandler']
}

/** Keys as local storage accepts them: relative, forward slashes, no `..` or empty segments. */
function checkKey(key: string): string {
  const segments = key.split('/')
  if (!key || key.startsWith('/') || key.includes('\\') || segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw validation(`Invalid storage key "${key}"`)
  }
  return key
}

/** The AWS SDK's S3 client module, imported on the first call (`createS3Files`). */
type S3Sdk = typeof import('@aws-sdk/client-s3')

/**
 * Stores files in an S3-compatible bucket (AWS, Scaleway, Hetzner, MinIO, R2) with the official AWS SDK
 * (`@aws-sdk/client-s3`), which signs the requests.
 * - Keys are checked like local storage's, then `prefix` is put in front.
 * - `put`: PutObject with the content type and `Cache-Control: public, max-age=31536000, immutable` (keys are
 *   random UUIDs, never rewritten, so a key never changes content); an SVG with `Content-Disposition: attachment`.
 * - `get`: GetObject → bytes; missing → `null`. `delete`: DeleteObject (a missing key is fine). `exists`: HeadObject.
 * - `url`: `${publicBaseUrl}/${prefix}${key}`, each segment encoded.
 * - Checksums only where S3 requires them: the SDK's default CRC32 headers are refused by some S3-compatible services.
 * - Errors carry the status and S3's error code, never the credentials. Every call times out after 30 seconds.
 * - The SDK is imported on the first call, not with core: it takes a while to load, and only an instance that stores
 *   its files in S3 uses it.
 */
export function createS3Files(options: S3FilesOptions): FilesDriver {
  const prefix = options.prefix ? options.prefix.replace(/^\/+|\/+$/g, '') + '/' : ''
  const objectKey = (key: string) => `${prefix}${checkKey(key)}`
  // The SDK and its client, made on the first call.
  let sdk: Promise<{ s3: S3Sdk, client: InstanceType<S3Sdk['S3Client']> }> | undefined
  const connect = () => sdk ??= import('@aws-sdk/client-s3').then(s3 => ({
    s3,
    client: new s3.S3Client({
      region: options.region,
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      forcePathStyle: options.forcePathStyle ?? false,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 3,
      ...(options.requestHandler ? { requestHandler: options.requestHandler } : {})
    })
  }))
  const timeout = () => ({ abortSignal: AbortSignal.timeout(30_000) })

  /** The SDK's error for a missing object: `NoSuchKey` from GET, a bare 404 (`NotFound`) from HEAD. */
  const isMissing = (s3: S3Sdk, error: unknown) =>
    error instanceof s3.S3ServiceException && (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata.httpStatusCode === 404)

  function fail(s3: S3Sdk, error: unknown, action: string, key: string): never {
    if (error instanceof s3.S3ServiceException) {
      throw new Error(`S3 ${action} of "${key}" failed: ${error.$metadata.httpStatusCode ?? '?'} ${error.name}`)
    }
    throw new Error(`S3 ${action} of "${key}" failed: ${error instanceof Error ? error.name : 'error'}`)
  }

  return {
    async put(key, body, putOptions) {
      const { s3, client } = await connect()
      const command = new s3.PutObjectCommand({
        Bucket: options.bucket,
        Key: objectKey(key),
        Body: body,
        ContentType: putOptions?.contentType ?? 'application/octet-stream',
        CacheControl: 'public, max-age=31536000, immutable',
        // A bucket serves no Content-Security-Policy: an SVG opened on its own is downloaded, not shown at the bucket's
        // address (an <img> shows it all the same). The SVG passed the upload check; this is the second layer.
        ...(putOptions?.contentType === 'image/svg+xml' ? { ContentDisposition: 'attachment' } : {})
      })
      await client.send(command, timeout()).catch(error => fail(s3, error, 'put', key))
    },
    async get(key) {
      const { s3, client } = await connect()
      const command = new s3.GetObjectCommand({ Bucket: options.bucket, Key: objectKey(key) })
      try {
        const response = await client.send(command, timeout())
        return response.Body ? await response.Body.transformToByteArray() : new Uint8Array()
      } catch (error) {
        if (isMissing(s3, error)) return null
        return fail(s3, error, 'get', key)
      }
    },
    async delete(key) {
      const { s3, client } = await connect()
      const command = new s3.DeleteObjectCommand({ Bucket: options.bucket, Key: objectKey(key) })
      await client.send(command, timeout()).catch((error) => {
        if (!isMissing(s3, error)) fail(s3, error, 'delete', key)
      })
    },
    async exists(key) {
      const { s3, client } = await connect()
      const command = new s3.HeadObjectCommand({ Bucket: options.bucket, Key: objectKey(key) })
      try {
        await client.send(command, timeout())
        return true
      } catch (error) {
        if (isMissing(s3, error)) return false
        return fail(s3, error, 'exists check', key)
      }
    },
    url(key) {
      return `${options.publicBaseUrl.replace(/\/+$/, '')}/${objectKey(key).split('/').map(encodeURIComponent).join('/')}`
    }
  }
}
