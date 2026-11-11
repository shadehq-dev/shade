import { createHash, randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createS3Files } from '../../../../../features/media/server/files/s3.ts'
import { signS3Request } from '../../../../../features/media/server/files/s3-signing.ts'

/**
 * S3 in memory, answering the driver's `fetch` (decision 0037): checks each request's signature with the signer's own
 * maths for its key and region (the time from its `x-amz-date`), and the body's hash; stores objects by path. `fail`
 * gives answers to send first (a 503, a 429), to see the driver try again.
 */
function fakeS3(credentials = { accessKeyId: 'key-id', secretAccessKey: 'secret' }, region = 'nl-ams') {
  const objects = new Map<string, { body: Uint8Array, type: string | null, cache: string | null, disposition: string | null }>()
  const requests: { method: string, url: string }[] = []
  const fail: number[] = []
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
  return { fetch, objects, requests, fail }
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
  const options = { bucket: 'voorbeeld-media', region: 'nl-ams', endpoint: 'https://s3.nl-ams.scw.cloud', accessKeyId: 'key-id', secretAccessKey: 'secret', publicBaseUrl: 'https://media.example.org/', prefix: '/shade/' }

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

  it('refuses unsafe keys and reports S3 errors without credentials', async () => {
    const storage = createS3Files({ ...options, secretAccessKey: 'wrong', fetch: fakeS3().fetch })
    await expect(storage.get('../etc/passwd')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(storage.get('/absolute')).rejects.toMatchObject({ code: 'VALIDATION' })
    const error = await storage.put('media/x.png', new Uint8Array([1])).catch((caught: Error) => caught)
    expect((error as Error).message).toBe('S3 put of "media/x.png" failed: 403 SignatureDoesNotMatch')
    expect((error as Error).message).not.toContain('wrong')
  })
})

/**
 * Against a real S3-compatible server, when one is given:
 *   SHADE_TEST_S3_ENDPOINT=http://localhost:9000 SHADE_TEST_S3_ACCESS_KEY_ID=… SHADE_TEST_S3_SECRET_ACCESS_KEY=… pnpm test
 * Creates a bucket of its own (path-style, a signed PUT), so any empty test server will do.
 */
const endpoint = process.env.SHADE_TEST_S3_ENDPOINT
describe.skipIf(!endpoint)('S3 storage (real server)', () => {
  const real = {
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
