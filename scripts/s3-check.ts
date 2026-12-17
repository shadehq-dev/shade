// Checks SHADE's own S3 client against a real bucket (decision 0008 point 13): put, read, check, delete, and a refused
// signature, with the settings the API reads (STORAGE_S3_*). Run by hand before merging a change to the client, against
// AWS S3 and Cloudflare R2:
//
//   STORAGE_S3_BUCKET=… STORAGE_S3_REGION=… [STORAGE_S3_ENDPOINT=…] [STORAGE_S3_FORCE_PATH_STYLE=true] \
//   STORAGE_S3_ACCESS_KEY_ID=… STORAGE_S3_SECRET_ACCESS_KEY=… pnpm s3:check
//
// It also streams 11 MiB as a multipart upload (3 parts of 5 MiB, decision 0008 point 13), lists it and reads it back.
// It writes and deletes its objects under `shade-s3-check/`, and prints only what it did: never the keys.
import { createHash, randomUUID } from 'node:crypto'
import { createS3Files } from '../shade/modules/media/media/server/files/s3.ts'
import { createS3Objects } from '../shade/modules/media/media/server/files/s3-objects.ts'

const env = (name: string) => process.env[name] ?? ''
const required = ['STORAGE_S3_BUCKET', 'STORAGE_S3_ACCESS_KEY_ID', 'STORAGE_S3_SECRET_ACCESS_KEY']
const missing = required.filter(name => !env(name))
if (missing.length) {
  console.error(`Set ${missing.join(', ')} (and STORAGE_S3_REGION, STORAGE_S3_ENDPOINT for a service other than AWS).`)
  process.exit(1)
}

const options = {
  bucket: env('STORAGE_S3_BUCKET'),
  region: env('STORAGE_S3_REGION') || 'auto',
  ...(env('STORAGE_S3_ENDPOINT') ? { endpoint: env('STORAGE_S3_ENDPOINT') } : {}),
  accessKeyId: env('STORAGE_S3_ACCESS_KEY_ID'),
  secretAccessKey: env('STORAGE_S3_SECRET_ACCESS_KEY'),
  forcePathStyle: env('STORAGE_S3_FORCE_PATH_STYLE') === 'true',
  publicBaseUrl: 'https://example.invalid',
  prefix: 'shade-s3-check'
}
const storage = createS3Files(options)
const key = `${randomUUID()}/één bestand.bin`
const body = new Uint8Array(256 * 1024).map((_, index) => index % 251)
const step = async (name: string, run: () => Promise<boolean>) => {
  const ok = await run().catch((error: unknown) => {
    console.error(`✗ ${name}: ${error instanceof Error ? error.message : String(error)}`)
    return false
  })
  if (!ok) process.exit(1)
  console.log(`✓ ${name}`)
}

await step('put 256 KB (a name with spaces and accents)', async () => {
  await storage.put(key, body, { contentType: 'application/octet-stream' })
  return true
})
await step('exists', () => storage.exists(key))
await step('get gives the same bytes', async () => {
  const read = await storage.get(key)
  return !!read && read.length === body.length && read.every((byte, index) => byte === body[index])
})
await step('a missing key: null from get, false from exists', async () => (await storage.get(`${key}.missing`)) === null && !(await storage.exists(`${key}.missing`)))
await step('delete, twice (a missing key is fine)', async () => {
  await storage.delete(key)
  await storage.delete(key)
  return !(await storage.exists(key))
})
await step('a stream of 11 MiB goes up as a multipart upload (parts of 5 MiB), is listed and reads back the same', async () => {
  const objects = createS3Objects({ ...options, partSize: 5 * 1024 * 1024 })
  const source = Uint8Array.from({ length: 11 * 1024 * 1024 }, (_, index) => (index * 7) % 251)
  async function* stream() {
    for (let offset = 0; offset < source.length; offset += 1_000_000) yield source.subarray(offset, offset + 1_000_000)
  }
  const multipartKey = `${randomUUID()}/multipart.bin`
  const result = await objects.put(multipartKey, stream())
  try {
    const listed = await objects.list(multipartKey)
    const read = await objects.get(multipartKey)
    const sameHash = !!read && createHash('sha256').update(read).digest('hex') === createHash('sha256').update(source).digest('hex')
    return result.parts === 3 && listed.length === 1 && listed[0]!.size === source.length && sameHash
  } finally {
    await objects.delete(multipartKey)
  }
})
await step('a wrong secret is refused with S3\'s code, without the secret', async () => {
  const error = await createS3Files({ ...options, secretAccessKey: 'not-the-secret' }).put(key, new Uint8Array([1])).then(() => null, (caught: unknown) => caught)
  return error instanceof Error && /failed: 403/.test(error.message) && !error.message.includes('not-the-secret')
})
console.log(`All steps passed against ${options.endpoint ?? `AWS (${options.region})`}.`)
