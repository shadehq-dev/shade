import { createS3Files, createS3Requester, errorCodeOf, S3HttpError, type S3FilesOptions } from './s3.ts'

/*
 * Streamed objects for backups (decisions 0003 point 9 and 0005 point 13): what `createS3Files` does not do, on the same signed
 * requests. `put` takes a stream of any length: up to one part it is a single PUT, beyond it a multipart upload (the
 * initiate, one request per part, complete; abort when anything fails), so the dump of a database goes to S3 without a
 * temporary file and without the 5 GB limit of one PUT. `list` pages through ListObjectsV2.
 *
 * Memory: at most two parts (`partSize`, 16 MiB by default): the one on its way and the next being read. Parts go one after the other; a part that fails is tried
 * again from the buffer it is held in (the three attempts of every request), and a part that still fails aborts the
 * upload, so no parts are left behind to be paid for.
 */

/** S3's smallest part, the last one excepted. */
export const MIN_PART_SIZE = 5 * 1024 * 1024
/** S3's most parts in one upload. */
export const MAX_PARTS = 10_000
/** What one part of an upload, and a whole stream being read, may take. */
const PART_TIMEOUT_MS = 5 * 60_000
const STREAM_TIMEOUT_MS = 6 * 3_600_000
export const DEFAULT_PART_SIZE = 16 * 1024 * 1024

export interface S3ObjectsOptions extends S3FilesOptions {
  /** Bytes per part (at least 5 MiB, the default 16 MiB): at most 10,000 parts, so 160 GB by default. */
  partSize?: number
}

export interface S3Object {
  /** The key without the configured prefix. */
  key: string
  size: number
  lastModified: Date
}

export interface PutStreamResult {
  bytes: number
  /** 0 for an object small enough for one PUT. */
  parts: number
}

export interface S3Objects {
  /** Stores a stream under `key`; aborts when `signal` does. */
  put: (key: string, body: AsyncIterable<Uint8Array>, options?: { contentType?: string, signal?: AbortSignal }) => Promise<PutStreamResult>
  get: (key: string) => Promise<Uint8Array | null>
  /** The object as a stream, for what is too large to hold (a backup part), or null when it is not there. Not retried once it has started. */
  getStream: (key: string, options?: { signal?: AbortSignal }) => Promise<AsyncIterable<Uint8Array> | null>
  delete: (key: string) => Promise<void>
  /** Every object whose key starts with `prefix`, in key order. */
  list: (prefix: string, options?: { signal?: AbortSignal }) => Promise<S3Object[]>
}

const unescapeXml = (text: string) => text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', apos: '\'', amp: '&' })[name]!)

/** Fills buffers of `size` bytes from a stream: the last one is shorter. Memory: one buffer. */
async function* parts(source: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Uint8Array> {
  let buffer = Buffer.allocUnsafe(size)
  let filled = 0
  for await (const chunk of source) {
    let offset = 0
    while (offset < chunk.length) {
      const take = Math.min(size - filled, chunk.length - offset)
      buffer.set(chunk.subarray(offset, offset + take), filled)
      filled += take
      offset += take
      if (filled === size) {
        yield buffer
        buffer = Buffer.allocUnsafe(size)
        filled = 0
      }
    }
  }
  if (filled) yield buffer.subarray(0, filled)
}

export function createS3Objects(options: S3ObjectsOptions): S3Objects {
  const partSize = options.partSize ?? DEFAULT_PART_SIZE
  if (!Number.isInteger(partSize) || partSize < MIN_PART_SIZE) throw new Error(`The part size must be a whole number of bytes, at least ${MIN_PART_SIZE}`)
  const { request, fail, prefix } = createS3Requester(options)
  const files = createS3Files(options)

  async function singlePut(key: string, body: Uint8Array, contentType: string, signal?: AbortSignal): Promise<void> {
    const response = await request('PUT', key, 'put', { body, headers: { 'content-type': contentType }, ...(signal ? { signal } : {}) })
    if (!response.ok) await fail(response, 'put', key)
    await response.body?.cancel()
  }

  /** The multipart upload of `first` and the rest of `source`. */
  async function multipart(key: string, first: Uint8Array, rest: AsyncIterator<Uint8Array>, contentType: string, signal?: AbortSignal): Promise<PutStreamResult> {
    const withSignal = signal ? { signal } : {}
    const initiated = await request('POST', key, 'multipart start', { query: { uploads: '' }, headers: { 'content-type': contentType }, ...withSignal })
    if (!initiated.ok) await fail(initiated, 'multipart start', key)
    const uploadId = /<UploadId>([^<]{1,1024})<\/UploadId>/.exec(await initiated.text())?.[1]
    if (!uploadId) throw new S3HttpError(initiated.status, `S3 multipart start of "${key}" gave no upload id`)
    const done: { number: number, etag: string }[] = []
    let bytes = 0
    try {
      let current: Uint8Array | undefined = first
      while (current) {
        const number = done.length + 1
        if (number > MAX_PARTS) throw new Error(`S3 multipart upload of "${key}" is over ${MAX_PARTS} parts of ${partSize} bytes`)
        const response = await request('PUT', key, `upload of part ${number}`, { body: current, query: { partNumber: String(number), uploadId }, timeoutMs: PART_TIMEOUT_MS, ...withSignal })
        if (!response.ok) await fail(response, `upload of part ${number}`, key)
        await response.body?.cancel()
        const etag = response.headers.get('etag')
        if (!etag) throw new S3HttpError(response.status, `S3 upload of part ${number} of "${key}" gave no ETag`)
        done.push({ number, etag })
        bytes += current.length
        const next = await rest.next()
        current = next.done ? undefined : next.value
      }
      const list = done.map(part => `<Part><PartNumber>${part.number}</PartNumber><ETag>${part.etag.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</ETag></Part>`).join('')
      const completed = await request('POST', key, 'multipart complete', {
        body: new TextEncoder().encode(`<CompleteMultipartUpload>${list}</CompleteMultipartUpload>`),
        query: { uploadId },
        headers: { 'content-type': 'application/xml' },
        ...withSignal
      })
      // S3 may answer 200 and still say, in the body, that it failed.
      const answer = await completed.text()
      if (!completed.ok || /<Error>/.test(answer)) {
        const code = errorCodeOf(answer)
        throw new S3HttpError(completed.status, `S3 multipart complete of "${key}" failed: ${completed.status}${code ? ` ${code}` : ''}`)
      }
      return { bytes, parts: done.length }
    } catch (error) {
      // Nothing is left to be stored and paid for. The original error is the one that matters.
      await request('DELETE', key, 'multipart abort', { query: { uploadId } }).then(response => response.body?.cancel(), () => {})
      throw error
    }
  }

  return {
    async put(key, body, putOptions = {}) {
      const contentType = putOptions.contentType ?? 'application/octet-stream'
      const iterator = parts(body, partSize)[Symbol.asyncIterator]()
      try {
        const first = await iterator.next()
        const bytes = first.done ? new Uint8Array() : first.value
        const second = first.done ? first : await iterator.next()
        // One part or less: one PUT. (An empty stream is an empty object.)
        if (second.done) {
          await singlePut(key, bytes, contentType, putOptions.signal)
          return { bytes: bytes.length, parts: 0 }
        }
        // The second part is read already: it goes back in front of the rest.
        let pending: IteratorResult<Uint8Array> | undefined = second
        const rest: AsyncIterator<Uint8Array> = {
          next: async () => {
            const value = pending ?? await iterator.next()
            pending = undefined
            return value
          }
        }
        return await multipart(key, bytes, rest, contentType, putOptions.signal)
      } finally {
        await iterator.return?.(undefined)
      }
    },
    get: key => files.get(key),
    async getStream(key, streamOptions = {}) {
      const response = await request('GET', key, 'get', { timeoutMs: STREAM_TIMEOUT_MS, ...(streamOptions.signal ? { signal: streamOptions.signal } : {}) })
      if (response.status === 404) {
        await response.body?.cancel()
        return null
      }
      if (!response.ok) return fail(response, 'get', key)
      if (!response.body) throw new S3HttpError(response.status, `S3 get of "${key}" gave no body`)
      return response.body as unknown as AsyncIterable<Uint8Array>
    },
    delete: key => files.delete(key),
    async list(listPrefix, listOptions = {}) {
      const found: S3Object[] = []
      let token: string | undefined
      do {
        const response = await request('GET', null, 'list', { query: { 'list-type': '2', 'prefix': `${prefix}${listPrefix}`, ...(token ? { 'continuation-token': token } : {}) }, ...(listOptions.signal ? { signal: listOptions.signal } : {}) })
        if (!response.ok) await fail(response, 'list', listPrefix)
        const body = await response.text()
        for (const [, entry] of body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = /<Key>([\s\S]*?)<\/Key>/.exec(entry!)?.[1]
          if (key === undefined) continue
          found.push({
            key: unescapeXml(key).slice(prefix.length),
            size: Number(/<Size>(\d+)<\/Size>/.exec(entry!)?.[1] ?? 0),
            lastModified: new Date(/<LastModified>([^<]+)<\/LastModified>/.exec(entry!)?.[1] ?? 0)
          })
        }
        token = /<IsTruncated>true<\/IsTruncated>/.test(body) ? /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(body)?.[1] : undefined
        if (/<IsTruncated>true<\/IsTruncated>/.test(body) && !token) throw new Error('S3 list was cut short without a continuation token')
        if (token) token = unescapeXml(token)
      } while (token)
      return found
    }
  }
}
