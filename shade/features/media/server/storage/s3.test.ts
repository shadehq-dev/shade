import { describe, expect, it } from 'vitest'
import { createS3Storage } from './s3'
import { sha256Hex, signRequest } from './sigv4'

describe('SigV4', () => {
  // The worked example "GET Object" in AWS's S3 documentation (sig-v4-header-based-auth.html).
  it('matches the signature of AWS’s published example', () => {
    const headers = signRequest({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { Range: 'bytes=0-9' },
      region: 'us-east-1',
      credentials: { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
      now: new Date('2013-05-24T00:00:00Z')
    })
    expect(headers.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '
      + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, '
      + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
  })
})

/** S3 in memory: checks every request is signed for its bucket and region, stores objects by path. */
function fakeS3() {
  const objects = new Map<string, { body: Uint8Array, type: string | null, cache: string | null }>()
  const requests: { method: string, url: string }[] = []
  const fetch = (async (input: URL, init: RequestInit) => {
    const url = new URL(input)
    const method = init.method ?? 'GET'
    requests.push({ method, url: url.toString() })
    const headers = init.headers as Record<string, string>
    if (!headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=key-id/') || !headers.authorization.includes('/nl-ams/s3/aws4_request')) {
      return new Response('<Error><Code>SignatureDoesNotMatch</Code></Error>', { status: 403 })
    }
    const path = url.pathname
    if (method === 'PUT') {
      const body = init.body as Uint8Array
      if (sha256Hex(body) !== headers['x-amz-content-sha256']) return new Response('<Error><Code>XAmzContentSHA256Mismatch</Code></Error>', { status: 400 })
      objects.set(path, { body, type: headers['content-type'] ?? null, cache: headers['cache-control'] ?? null })
      return new Response(null, { status: 200 })
    }
    const object = objects.get(path)
    if (method === 'DELETE') {
      objects.delete(path)
      return new Response(null, { status: 204 })
    }
    if (!object) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 })
    return new Response(method === 'HEAD' ? null : object.body as BodyInit, { status: 200 })
  }) as unknown as typeof globalThis.fetch
  return { fetch, objects, requests }
}

describe('S3 storage', () => {
  const options = { bucket: 'voorbeeld-media', region: 'nl-ams', endpoint: 'https://s3.nl-ams.scw.cloud', accessKeyId: 'key-id', secretAccessKey: 'secret', publicBaseUrl: 'https://media.example.org/', prefix: '/shade/' }

  it('puts, reads, checks and deletes objects, path-style under its prefix', async () => {
    const s3 = fakeS3()
    const storage = createS3Storage({ ...options, forcePathStyle: true, fetch: s3.fetch })
    const body = new TextEncoder().encode('hallo')
    await storage.put('media/2026/10/a b.webp', body, { contentType: 'image/webp' })
    expect(s3.requests[0]).toEqual({ method: 'PUT', url: 'https://s3.nl-ams.scw.cloud/voorbeeld-media/shade/media/2026/10/a%20b.webp' })
    expect(s3.objects.get('/voorbeeld-media/shade/media/2026/10/a%20b.webp')).toMatchObject({ type: 'image/webp', cache: 'public, max-age=31536000, immutable' })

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
    const storage = createS3Storage({ ...options, prefix: '', fetch: s3.fetch })
    await storage.put('media/x.png', new Uint8Array([1]))
    expect(s3.requests[0]!.url).toBe('https://voorbeeld-media.s3.nl-ams.scw.cloud/media/x.png')
  })

  it('refuses unsafe keys and reports S3 errors without credentials', async () => {
    const storage = createS3Storage({ ...options, secretAccessKey: 'wrong', accessKeyId: 'other', fetch: fakeS3().fetch })
    await expect(storage.get('../etc/passwd')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(storage.get('/absolute')).rejects.toMatchObject({ code: 'VALIDATION' })
    const error = await storage.put('media/x.png', new Uint8Array([1])).catch((caught: Error) => caught)
    expect((error as Error).message).toBe('S3 put of "media/x.png" failed: 403 SignatureDoesNotMatch')
    expect((error as Error).message).not.toContain('wrong')
  })
})
