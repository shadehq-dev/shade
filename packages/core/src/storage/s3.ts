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
}

/**
 * Stores files in an S3-compatible bucket.
 *
 * Needs an S3 client — **ask before adding one**. Options: `@aws-sdk/client-s3` (official, heavy)
 * or `aws4fetch` (tiny, SigV4 over fetch, works with every S3-compatible provider).
 *
 * - Same key validation as local storage (no `..`, no leading `/`), then prepend `prefix`.
 * - `put`: PutObject with `ContentType` and `Cache-Control: public, max-age=31536000, immutable`
 *   (keys are content-addressed, so they never change).
 * - `get`: GetObject → bytes; `NoSuchKey`/404 → `null`.
 * - `delete`: DeleteObject (idempotent). `exists`: HeadObject.
 * - `url`: `${publicBaseUrl}/${prefix}${key}`.
 */
export function createS3Storage(_options: S3StorageOptions): StorageDriver {
  // TODO(03-media)
  throw new Error('Not implemented')
}
