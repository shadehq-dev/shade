import { createHash, randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { useBreakers } from '../../../../../../kernel/breaker.ts'
import { createS3Files, putTimeoutMs } from '../../../../../../modules/media/media/server/files/s3.ts'
import { createS3Objects } from '../../../../../../modules/media/media/server/files/s3-objects.ts'
import { signS3Request } from '../../../../../../modules/media/media/server/files/s3-signing.ts'

/**
 * S3 in memory, answering the driver's `fetch` (decision 0008 point 13): checks each request's signature with the signer's own
 * maths for its key and region (the time from its `x-amz-date`), and the body's hash; stores objects by path. `fail`
 * gives answers to send first (a 503, a 429), to see the driver try again.
 */
function fakeS3(credentials = { accessKeyId: 'key-id', secretAccessKey: 'secret' }, region = 'nl-ams') {
  const objects = new Map<string, { body: Uint8Array, type: string | null, cache: string | null, disposition: string | null }>()
  const requests: { method: string, url: string }[] = []
  const fail: number[] = []
  /** Multipart uploads under way: their parts by number; the ones aborted; part numbers to answer 500 to. */
  const uploads = new Map<string, { path: string, parts: Map<number, Uint8Array> }>()
  const aborted: string[] = []
  const failParts: number[] = []
  const answer = (status: number, body: string | null = null) => new Response(body, { status })
  const fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const headers = init?.headers as Record<string, string>
    const body = init?.body ? new Uint8Array(init.body as Uint8Array) : undefined
    requests.push({ method, url: url.href })
    if (fail.length) return answer(fail.shift()!, '<Error><Code>SlowDown</Code></Error>')
    const amzDate = headers['x-amz-date']!
    const now = new Date(`${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`)
    const given = Object.fromEntries(Object.entries(headers).filter(([name]) => !['host', 'x-amz-date', 'x-amz-content-sha256', 'authorization'].includes(name)))
    const expected = signS3Request({ method, url, headers: given, ...(body ? { body } : {}), region, credentials, now })
    if (headers.authorization !== expected.authorization) return answer(403, '<Error><Code>SignatureDoesNotMatch</Code><Message>no</Message></Error>')
    if (headers['x-amz-content-sha256'] !== createHash('sha256').update(body ?? new Uint8Array()).digest('hex')) return answer(400, '<Error><Code>XAmzContentSHA256Mismatch</Code></Error>')
    const path = url.pathname
    const uploadId = url.searchParams.get('uploadId')
    if (method === 'GET' && url.searchParams.get('list-type') === '2') {
      // Two keys a page, so paging is exercised.
      const bucketPath = path.replace(/\/$/, '')
      const prefix = url.searchParams.get('prefix') ?? ''
      const keys = [...objects.keys()].filter(stored => stored.startsWith(`${bucketPath}/`)).map(stored => decodeURIComponent(stored.slice(bucketPath.length + 1))).filter(key => key.startsWith(prefix)).sort()
      const from = Number(url.searchParams.get('continuation-token') ?? 0)
      const more = from + 2 < keys.length
      const contents = keys.slice(from, from + 2).map(key => `<Contents><Key>${key.replace(/&/g, '&amp;')}</Key><LastModified>2026-11-11T03:00:00.000Z</LastModified><Size>${objects.get(`${bucketPath}/${key.split('/').map(encodeURIComponent).join('/')}`)?.body.length ?? 0}</Size></Contents>`).join('')
      return answer(200, `<ListBucketResult>${contents}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : ''}</ListBucketResult>`)
    }
    if (method === 'POST' && url.searchParams.has('uploads')) {
      const id = `upload-${uploads.size + aborted.length + 1}`
      uploads.set(id, { path, parts: new Map() })
      return answer(200, `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`)
    }
    if (uploadId) {
      const upload = uploads.get(uploadId)
      if (!upload) return answer(404, '<Error><Code>NoSuchUpload</Code></Error>')
      if (method === 'PUT') {
        const number = Number(url.searchParams.get('partNumber'))
        if (failParts.includes(number)) {
          failParts.splice(failParts.indexOf(number), 1)
          return answer(500, '<Error><Code>InternalError</Code></Error>')
        }
        upload.parts.set(number, body!)
        const response = answer(200)
        response.headers.set('etag', `"${createHash('md5').update(body!).digest('hex')}"`)
        return response
      }
      if (method === 'DELETE') {
        uploads.delete(uploadId)
        aborted.push(uploadId)
        return answer(204)
      }
      if (method === 'POST') {
        const listed = [...new TextDecoder().decode(body).matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>"([0-9a-f]+)"<\/ETag>/g)].map(match => [Number(match[1]), match[2]] as const)
        const numbers = [...upload.parts.keys()].sort((a, b) => a - b)
        // Every part but the last is at least 5 MiB, as S3 insists.
        if (numbers.slice(0, -1).some(number => upload.parts.get(number)!.length < 5 * 1024 * 1024)) return answer(400, '<Error><Code>EntityTooSmall</Code></Error>')
        const matches = listed.length === numbers.length && listed.every(([number, etag], index) => number === numbers[index] && etag === createHash('md5').update(upload.parts.get(number)!).digest('hex'))
        // S3 can answer 200 and say in the body that it failed.
        if (!matches) return answer(200, '<Error><Code>InvalidPart</Code></Error>')
        objects.set(upload.path, { body: Buffer.concat(numbers.map(number => upload.parts.get(number)!)), type: headers['content-type'] ?? null, cache: null, disposition: null })
        uploads.delete(uploadId)
        return answer(200, '<CompleteMultipartUploadResult><ETag>"x-2"</ETag></CompleteMultipartUploadResult>')
      }
    }
    if (method === 'PUT') {
      objects.set(path, { body: body ?? new Uint8Array(), type: headers['content-type'] ?? null, cache: headers['cache-control'] ?? null, disposition: headers['content-disposition'] ?? null })
      return answer(200)
    }
    const object = objects.get(path)
    if (method === 'DELETE') {
      objects.delete(path)
      return answer(204)
    }
    if (!object) return method === 'HEAD' ? answer(404) : answer(404, '<Error><Code>NoSuchKey</Code></Error>')
    if (method === 'HEAD') return answer(200)
    return new Response(object.body as BodyInit, { status: 200 })
  }) as typeof globalThis.fetch
  return { fetch, objects, requests, fail, uploads, aborted, failParts }
}

describe('S3 request signing (Signature Version 4)', () => {
  it('signs as AWS\'s published example for S3 does (GET Object with a range)', () => {
    const headers = signS3Request({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { range: 'bytes=0-9' },
      region: 'us-east-1',
      credentials: { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
      now: new Date('2013-05-24T00:00:00Z')
    })
    expect(headers.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
    expect(headers['x-amz-content-sha256']).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
})

describe('S3 storage', () => {
  // Fresh breakers per case: the failing answers one case asks for do not stop the next one's calls (decision 0018 point 13).
  beforeEach(() => useBreakers(null))
  const options = { owner: 'media' as const, bucket: 'voorbeeld-media', region: 'nl-ams', endpoint: 'https://s3.nl-ams.scw.cloud', accessKeyId: 'key-id', secretAccessKey: 'secret', publicBaseUrl: 'https://media.example.org/', prefix: '/shade/' }

  it('puts, reads, checks and deletes objects, path-style under its prefix', async () => {
    const s3 = fakeS3()
    const storage = createS3Files({ ...options, forcePathStyle: true, fetch: s3.fetch })
    const body = new TextEncoder().encode('hallo')
    await storage.put('media/2026/10/a b.webp', body, { contentType: 'image/webp' })
    expect(s3.requests[0]).toMatchObject({ method: 'PUT', url: 'https://s3.nl-ams.scw.cloud/voorbeeld-media/shade/media/2026/10/a%20b.webp' })
    expect(s3.objects.get('/voorbeeld-media/shade/media/2026/10/a%20b.webp')).toMatchObject({ type: 'image/webp', cache: 'public, max-age=31536000, immutable', disposition: null })
    // An SVG is downloaded when opened at the bucket's own address: a bucket sends no Content-Security-Policy.
    await storage.put('media/2026/10/logo.svg', new TextEncoder().encode('<svg/>'), { contentType: 'image/svg+xml' })
    expect(s3.objects.get('/voorbeeld-media/shade/media/2026/10/logo.svg')).toMatchObject({ type: 'image/svg+xml', disposition: 'attachment' })

    expect(new TextDecoder().decode((await storage.get('media/2026/10/a b.webp'))!)).toBe('hallo')
    expect(await storage.exists('media/2026/10/a b.webp')).toBe(true)
    await storage.delete('media/2026/10/a b.webp')
    await storage.delete('media/2026/10/a b.webp')
    expect(await storage.get('media/2026/10/a b.webp')).toBeNull()
    expect(await storage.exists('media/2026/10/a b.webp')).toBe(false)
    expect(storage.url('media/2026/10/a b.webp')).toBe('https://media.example.org/shade/media/2026/10/a%20b.webp')
  })

  it('addresses the bucket in the host name unless path-style is asked for, and AWS by its region', async () => {
    const s3 = fakeS3()
    await createS3Files({ ...options, prefix: '', fetch: s3.fetch }).put('media/x.png', new Uint8Array([1]))
    expect(s3.requests[0]!.url).toBe('https://voorbeeld-media.s3.nl-ams.scw.cloud/media/x.png')
    const aws = fakeS3(undefined, 'eu-west-1')
    await createS3Files({ ...options, endpoint: undefined, region: 'eu-west-1', prefix: '', fetch: aws.fetch } as never).put('media/x.png', new Uint8Array([1]))
    expect(aws.requests[0]!.url).toBe('https://voorbeeld-media.s3.eu-west-1.amazonaws.com/media/x.png')
  })

  it('tries again after a busy or failing answer, at most three times, and never after a refusal', async () => {
    const s3 = fakeS3()
    const storage = createS3Files({ ...options, forcePathStyle: true, fetch: s3.fetch })
    s3.fail.push(503, 429)
    await storage.put('media/x.png', new Uint8Array([1]))
    expect(s3.requests.map(request => request.method)).toEqual(['PUT', 'PUT', 'PUT'])
    expect(s3.objects.size).toBe(1)
    s3.fail.push(503, 503, 503)
    await expect(storage.get('media/x.png')).rejects.toThrow('S3 get of "media/x.png" failed: 503')
    const refused = fakeS3({ accessKeyId: 'key-id', secretAccessKey: 'other' })
    await expect(createS3Files({ ...options, fetch: refused.fetch }).exists('media/x.png')).rejects.toThrow('S3 exists check of "media/x.png" failed: 403')
    expect(refused.requests).toHaveLength(1)
  })

  it('counts a request\'s three attempts as one failure for its breaker, and stops once it opens (decision 0018 point 13)', async () => {
    const s3 = fakeS3()
    const storage = createS3Files({ ...options, forcePathStyle: true, fetch: s3.fetch })
    for (let i = 0; i < 5; i++) {
      s3.fail.push(503, 503, 503)
      await expect(storage.get('media/x.png')).rejects.toThrow('failed: 503')
    }
    expect(s3.requests).toHaveLength(15)
    await expect(storage.get('media/x.png')).rejects.toMatchObject({ name: 'OutboundFailure', reason: 'open', target: 's3.nl-ams.scw.cloud' })
    expect(s3.requests).toHaveLength(15)
    // Backups keep a breaker of their own on the same host.
    await expect(createS3Files({ ...options, owner: 'backups', forcePathStyle: true, fetch: s3.fetch }).exists('media/x.png')).resolves.toBe(false)
  })

  it('gives an upload time that grows with its size, so a 100 MB video fits on a slow line (codebase review F7)', () => {
    expect(putTimeoutMs(1024)).toBe(30_000)
    expect(putTimeoutMs(100 * 1024 * 1024)).toBeGreaterThanOrEqual(120_000)
    expect(putTimeoutMs(10 * 1024 * 1024 * 1024)).toBe(5 * 60_000)
  })

  it('refuses unsafe keys and reports S3 errors without credentials', async () => {
    const storage = createS3Files({ ...options, secretAccessKey: 'wrong', fetch: fakeS3().fetch })
    await expect(storage.get('../etc/passwd')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(storage.get('/absolute')).rejects.toMatchObject({ code: 'VALIDATION' })
    const error = await storage.put('media/x.png', new Uint8Array([1])).catch((caught: Error) => caught)
    expect((error as Error).message).toBe('S3 put of "media/x.png" failed: 403 SignatureDoesNotMatch')
    expect((error as Error).message).not.toContain('wrong')
  })
})

describe('S3 objects: streamed upload, multipart and listing (decisions 0007 point 9, 0008 point 13)', () => {
  beforeEach(() => useBreakers(null))
  const MIB = 1024 * 1024
  const options = { owner: 'backups' as const, bucket: 'voorbeeld-backups', region: 'nl-ams', endpoint: 'https://s3.nl-ams.scw.cloud', accessKeyId: 'key-id', secretAccessKey: 'secret', publicBaseUrl: 'https://example.invalid', prefix: 'backups', forcePathStyle: true, partSize: 5 * MIB }
  /** A known pattern of bytes, filled in a plain loop: `Uint8Array.from` with a callback took a second for the 46 MiB one test sends. */
  const bytesOf = (length: number) => {
    const bytes = new Uint8Array(length)
    for (let index = 0; index < length; index++) bytes[index] = (index * 7) % 251
    return bytes
  }
  /** A stream of chunks of `size` bytes, never one buffer of the whole. */
  async function* chunks(total: number, size = 1_000_000) {
    const all = bytesOf(total)
    for (let offset = 0; offset < total; offset += size) yield all.subarray(offset, Math.min(total, offset + size))
  }

  it('sends a stream that fits one part as one PUT, and an empty one as an empty object', async () => {
    const s3 = fakeS3()
    const objects = createS3Objects({ ...options, fetch: s3.fetch })
    expect(await objects.put('a/small.bin', chunks(300_000))).toEqual({ bytes: 300_000, parts: 0 })
    expect(await objects.put('a/empty.bin', chunks(0))).toEqual({ bytes: 0, parts: 0 })
    expect(s3.requests.map(request => request.method)).toEqual(['PUT', 'PUT'])
    expect(await objects.get('a/small.bin')).toEqual(bytesOf(300_000))
  })

  it('uploads a longer stream in parts and completes it, the object being the stream', async () => {
    const s3 = fakeS3()
    const objects = createS3Objects({ ...options, fetch: s3.fetch })
    const total = 12 * MIB + 345
    expect(await objects.put('a/big.bin', chunks(total, 3 * MIB + 17), { contentType: 'application/octet-stream' })).toEqual({ bytes: total, parts: 3 })
    expect(s3.requests.map(request => `${request.method} ${new URL(request.url).search}`)).toEqual([
      'POST ?uploads=', 'PUT ?partNumber=1&uploadId=upload-1', 'PUT ?partNumber=2&uploadId=upload-1', 'PUT ?partNumber=3&uploadId=upload-1', 'POST ?uploadId=upload-1'
    ])
    expect(Buffer.from(s3.objects.get('/voorbeeld-backups/backups/a/big.bin')!.body).equals(Buffer.from(bytesOf(total)))).toBe(true)
    expect(s3.aborted).toEqual([])
  })

  it('tries a failing part again, and aborts the upload when a part or the stream fails for good', async () => {
    const s3 = fakeS3()
    const objects = createS3Objects({ ...options, fetch: s3.fetch })
    s3.failParts.push(2)
    await objects.put('a/retried.bin', chunks(11 * MIB))
    expect(s3.requests.filter(request => request.url.includes('partNumber=2'))).toHaveLength(2)
    expect(s3.objects.has('/voorbeeld-backups/backups/a/retried.bin')).toBe(true)

    s3.failParts.push(2, 2, 2)
    await expect(objects.put('a/failed.bin', chunks(11 * MIB))).rejects.toThrow('S3 upload of part 2 of "a/failed.bin" failed: 500')
    expect(s3.aborted).toHaveLength(1)
    expect(s3.objects.has('/voorbeeld-backups/backups/a/failed.bin')).toBe(false)

    // The stream itself breaks (pg_dump died): aborted too, with the stream's own error.
    async function* broken() {
      yield bytesOf(6 * MIB)
      yield bytesOf(6 * MIB)
      yield bytesOf(1 * MIB)
      throw new Error('pg_dump failed')
    }
    await expect(objects.put('a/broken.bin', broken())).rejects.toThrow('pg_dump failed')
    expect(s3.aborted).toHaveLength(2)
    expect(s3.objects.has('/voorbeeld-backups/backups/a/broken.bin')).toBe(false)
  })

  it('stops when its signal aborts, and aborts the upload', async () => {
    const s3 = fakeS3()
    const objects = createS3Objects({ ...options, fetch: s3.fetch })
    const stop = new AbortController()
    async function* slow() {
      yield bytesOf(6 * MIB)
      yield bytesOf(6 * MIB)
      stop.abort(new Error('lease lost'))
      yield bytesOf(6 * MIB)
    }
    await expect(objects.put('a/stopped.bin', slow(), { signal: stop.signal })).rejects.toThrow('lease lost')
    expect(s3.aborted).toHaveLength(1)
  })

  it('refuses a part size below what S3 takes', () => {
    expect(() => createS3Objects({ ...options, partSize: 1024 })).toThrow('at least 5242880')
  })

  it('lists the keys under a prefix, across pages, without the configured prefix', async () => {
    const s3 = fakeS3()
    const objects = createS3Objects({ ...options, fetch: s3.fetch })
    for (const key of ['b-1/manifest', 'b-1/database', 'b-2/manifest', 'b-2/database', 'b-2/media', 'other/x & y']) await objects.put(key, chunks(10))
    const listed = await objects.list('b-')
    expect(listed.map(object => object.key)).toEqual(['b-1/database', 'b-1/manifest', 'b-2/database', 'b-2/manifest', 'b-2/media'])
    expect(listed[0]).toMatchObject({ size: 10, lastModified: new Date('2026-11-11T03:00:00.000Z') })
    expect((await objects.list('other/')).map(object => object.key)).toEqual(['other/x & y'])
    await objects.delete('b-1/manifest')
    expect((await objects.list('b-1/')).map(object => object.key)).toEqual(['b-1/database'])
  })
})

/**
 * Against a real S3-compatible server, when one is given:
 *   SHADE_TEST_S3_ENDPOINT=http://localhost:9000 SHADE_TEST_S3_ACCESS_KEY_ID=… SHADE_TEST_S3_SECRET_ACCESS_KEY=… pnpm test
 * Creates a bucket of its own (path-style, a signed PUT), so any empty test server will do.
 */
const endpoint = process.env.SHADE_TEST_S3_ENDPOINT
// Skippable on a developer machine, but never quietly: the skip says why, and where SHADE_TEST_REQUIRE_S3 is set a missing server fails the run.
const NO_SERVER = 'set SHADE_TEST_S3_ENDPOINT (with SHADE_TEST_S3_ACCESS_KEY_ID and SHADE_TEST_S3_SECRET_ACCESS_KEY) to run it'
if (!endpoint) console.warn(`[S3 storage] real server tests skipped: ${NO_SERVER}`)
it.runIf(!endpoint && !!process.env.SHADE_TEST_REQUIRE_S3)('S3 storage has a real server to test against where it is required', () => {
  throw new Error(`The S3 tests against a real server cannot run: ${NO_SERVER}`)
})
describe.skipIf(!endpoint)(`S3 storage (real server)${endpoint ? '' : ` (skipped: ${NO_SERVER})`}`, () => {
  const real = {
    owner: 'media' as const,
    bucket: `shade-test-${randomUUID().slice(0, 8)}`,
    region: process.env.SHADE_TEST_S3_REGION ?? 'us-east-1',
    endpoint,
    accessKeyId: process.env.SHADE_TEST_S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: process.env.SHADE_TEST_S3_SECRET_ACCESS_KEY ?? '',
    forcePathStyle: true,
    publicBaseUrl: `${endpoint}/media`,
    prefix: 'shade'
  }

  it('stores, reads and deletes a file', async () => {
    const bucketUrl = new URL(`${endpoint!.replace(/\/+$/, '')}/${real.bucket}`)
    const made = await fetch(bucketUrl, { method: 'PUT', headers: signS3Request({ method: 'PUT', url: bucketUrl, region: real.region, credentials: real }) })
    expect(made.ok).toBe(true)
    const storage = createS3Files(real)
    const body = new Uint8Array(256 * 1024).map((_, index) => index % 251)
    await storage.put('media/2026/10/één bestand.pdf', body, { contentType: 'application/pdf' })
    expect(await storage.exists('media/2026/10/één bestand.pdf')).toBe(true)
    expect(await storage.get('media/2026/10/één bestand.pdf')).toEqual(body)
    expect(await storage.get('media/missing.png')).toBeNull()
    expect(await storage.exists('media/missing.png')).toBe(false)
    await storage.delete('media/2026/10/één bestand.pdf')
    await storage.delete('media/2026/10/één bestand.pdf')
    expect(await storage.exists('media/2026/10/één bestand.pdf')).toBe(false)

    const wrong = createS3Files({ ...real, secretAccessKey: 'not-the-secret' })
    await expect(wrong.put('media/x.png', new Uint8Array([1]))).rejects.toThrow(/^S3 put of "media\/x\.png" failed: 403 SignatureDoesNotMatch$/)
  })
})
