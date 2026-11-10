import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'
import { createS3Files, type S3FilesOptions } from '../../../../../features/media/server/files/s3.ts'

interface SdkRequest {
  method: string
  protocol: string
  hostname: string
  path: string
  headers: Record<string, string>
  body?: Uint8Array | string
}

/** S3 in memory, answering the SDK's HTTP requests: checks each is signed for its key and region, stores objects by path. */
function fakeS3() {
  const objects = new Map<string, { body: Uint8Array, type: string | null, cache: string | null, disposition: string | null }>()
  const requests: { method: string, url: string }[] = []
  const answer = (statusCode: number, body = '', headers: Record<string, string> = {}) => ({
    response: { statusCode, headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) }, body: Readable.from([Buffer.from(body)]) }
  })
  const handle = async (request: SdkRequest) => {
    const url = `${request.protocol}//${request.hostname}${request.path}`
    requests.push({ method: request.method, url })
    const authorization = request.headers.authorization ?? request.headers.Authorization
    if (!authorization?.startsWith('AWS4-HMAC-SHA256 Credential=key-id/') || !authorization.includes('/nl-ams/s3/aws4_request')) {
      return answer(403, '<Error><Code>SignatureDoesNotMatch</Code><Message>no</Message></Error>')
    }
    const path = request.path
    if (request.method === 'PUT') {
      const body = typeof request.body === 'string' ? Buffer.from(request.body) : request.body ?? new Uint8Array()
      const signed = request.headers['x-amz-content-sha256']
      if (signed !== 'UNSIGNED-PAYLOAD' && signed !== createHash('sha256').update(body).digest('hex')) return answer(400, '<Error><Code>XAmzContentSHA256Mismatch</Code></Error>')
      objects.set(path, { body, type: request.headers['content-type'] ?? null, cache: request.headers['cache-control'] ?? null, disposition: request.headers['content-disposition'] ?? null })
      return answer(200)
    }
    const object = objects.get(path)
    if (request.method === 'DELETE') {
      objects.delete(path)
      return answer(204)
    }
    if (!object) return request.method === 'HEAD' ? answer(404) : answer(404, '<Error><Code>NoSuchKey</Code></Error>')
    if (request.method === 'HEAD') return answer(200)
    return { response: { statusCode: 200, headers: { 'content-length': String(object.body.byteLength) }, body: Readable.from([Buffer.from(object.body)]) } }
  }
  return { requestHandler: { handle } as unknown as S3FilesOptions['requestHandler'], objects, requests }
}

describe('S3 storage', () => {
  const options = { bucket: 'voorbeeld-media', region: 'nl-ams', endpoint: 'https://s3.nl-ams.scw.cloud', accessKeyId: 'key-id', secretAccessKey: 'secret', publicBaseUrl: 'https://media.example.org/', prefix: '/shade/' }

  it('puts, reads, checks and deletes objects, path-style under its prefix', async () => {
    const s3 = fakeS3()
    const storage = createS3Files({ ...options, forcePathStyle: true, requestHandler: s3.requestHandler })
    const body = new TextEncoder().encode('hallo')
    await storage.put('media/2026/10/a b.webp', body, { contentType: 'image/webp' })
    expect(s3.requests[0]).toMatchObject({ method: 'PUT', url: expect.stringMatching(/^https:\/\/s3\.nl-ams\.scw\.cloud\/voorbeeld-media\/shade\/media\/2026\/10\/a%20b\.webp/) })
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

  it('addresses the bucket in the host name unless path-style is asked for', async () => {
    const s3 = fakeS3()
    const storage = createS3Files({ ...options, prefix: '', requestHandler: s3.requestHandler })
    await storage.put('media/x.png', new Uint8Array([1]))
    expect(s3.requests[0]!.url).toMatch(/^https:\/\/voorbeeld-media\.s3\.nl-ams\.scw\.cloud\/media\/x\.png/)
  })

  it('refuses unsafe keys and reports S3 errors without credentials', async () => {
    const storage = createS3Files({ ...options, secretAccessKey: 'wrong', accessKeyId: 'other', requestHandler: fakeS3().requestHandler })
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
 * Creates a bucket of its own (path-style), so any empty test server will do.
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
    const admin = new S3Client({ region: real.region, endpoint: real.endpoint, forcePathStyle: true, credentials: real })
    await admin.send(new CreateBucketCommand({ Bucket: real.bucket }))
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
