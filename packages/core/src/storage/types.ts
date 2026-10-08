/**
 * Where uploaded files live. Implementations: local filesystem and S3-compatible (phase 03).
 * Keys are relative, forward-slash separated paths such as `media/2026/09/abc123.webp`.
 */
export interface StorageDriver {
  /** Writes `body` under `key`, overwriting any existing object. */
  put(key: string, body: Uint8Array, options?: { contentType?: string }): Promise<void>
  /** Reads the object, or returns `null` when it does not exist. */
  get(key: string): Promise<Uint8Array | null>
  /** Deletes the object. Deleting a missing key is not an error. */
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  /** Absolute public URL for the object. */
  url(key: string): string
}
