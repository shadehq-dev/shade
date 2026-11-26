import { describe, expect, it } from 'vitest'
import { readTarHeader, TAR_BLOCK, tarHeader, tarSize, writeTar, type TarEntry } from '../../kernel/tar.ts'

/* SHADE's own tar writer (decision 0007 points 10 and 11): ustar, streamed, each body exactly its size. */

async function collect(entries: TarEntry[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const chunk of writeTar(entries)) parts.push(chunk)
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

async function* chunks(...texts: string[]): AsyncIterable<Uint8Array> {
  for (const text of texts) yield new TextEncoder().encode(text)
}

/** Reads every file back with the header reader, as `restore --from` does. */
function readBack(archive: Uint8Array): Record<string, string> {
  const files: Record<string, string> = {}
  let at = 0
  for (;;) {
    const header = readTarHeader(archive.subarray(at, at + TAR_BLOCK))
    if (!header) break
    at += TAR_BLOCK
    files[header.name] = new TextDecoder().decode(archive.subarray(at, at + header.size))
    at += Math.ceil(header.size / TAR_BLOCK) * TAR_BLOCK
  }
  return files
}

describe('writeTar', () => {
  const long = `backup-20261111T030000Z/${'deep/'.repeat(20)}part.enc`

  it('writes regular files that read back, with the size tarSize says, streamed bodies and long names included', async () => {
    const archive = await collect([
      { name: 'README.md', size: 5, body: new TextEncoder().encode('hello'), mtime: new Date('2026-11-11T03:00:00Z') },
      { name: 'backup-1/database.dump.enc', size: 600, body: chunks('a'.repeat(300), 'b'.repeat(300)) },
      { name: long, size: 0, body: new Uint8Array(0) }
    ])
    expect(archive.length).toBe(tarSize([5, 600, 0]))
    expect(archive.length % TAR_BLOCK).toBe(0)
    expect(readBack(archive)).toEqual({ 'README.md': 'hello', 'backup-1/database.dump.enc': 'a'.repeat(300) + 'b'.repeat(300), [long]: '' })
  })

  it('ends with an error, before the end blocks, when a body is shorter or longer than declared', async () => {
    await expect(collect([{ name: 'a', size: 10, body: chunks('short') }])).rejects.toThrow('a ended after 5 of its 10 bytes')
    await expect(collect([{ name: 'a', size: 2, body: chunks('long') }])).rejects.toThrow('a is longer than its 2 bytes')
  })

  it('refuses unsafe or too long names', () => {
    for (const name of ['/etc/passwd', 'a/../b', 'a//b', '', 'x'.repeat(101), `${'x'.repeat(160)}/${'y'.repeat(10)}`]) {
      expect(() => tarHeader(name, 1), name).toThrow()
    }
  })
})

describe('readTarHeader', () => {
  it('reads a header, returns null for the end block, and refuses a block that is no header', () => {
    expect(readTarHeader(tarHeader('a/b.enc', 1234))).toEqual({ name: 'a/b.enc', size: 1234, type: '0' })
    expect(readTarHeader(new Uint8Array(TAR_BLOCK))).toBeNull()
    const damaged = tarHeader('a', 1)
    damaged[0] = 0x62
    expect(() => readTarHeader(damaged)).toThrow('checksum does not match')
    expect(() => readTarHeader(new TextEncoder().encode('x'.repeat(TAR_BLOCK)))).toThrow('not a tar file')
  })

  it('gives an entry of 8 GiB or more the GNU base-256 size, read back exactly, instead of failing mid-download', () => {
    const largest = 8 * 1024 ** 3 - 1
    expect(readTarHeader(tarHeader('media/part.enc', largest))).toMatchObject({ size: largest })
    const large = 12 * 1024 ** 3 + 7
    const header = tarHeader('media/part.enc', large)
    // The size field's first byte has its high bit set; the rest is the size, big-endian.
    expect(header[124]).toBe(0x80)
    expect(readTarHeader(header)).toEqual({ name: 'media/part.enc', size: large, type: '0' })
    expect(tarSize([large])).toBe(TAR_BLOCK + Math.ceil(large / TAR_BLOCK) * TAR_BLOCK + 2 * TAR_BLOCK)
  })
})
