import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { decryptStream, encryptStream, FRAME_BYTES, parseBackupKey } from '../../../../../modules/backups/backups/server/crypto.ts'

const key = randomBytes(32)
async function* of(...chunks: Uint8Array[]) {
  for (const chunk of chunks) yield chunk
}
async function chunksOf(source: AsyncIterable<Uint8Array>): Promise<Buffer[]> {
  const parts: Buffer[] = []
  for await (const part of source) parts.push(Buffer.from(part))
  return parts
}
const collect = async (source: AsyncIterable<Uint8Array>) => Buffer.concat(await chunksOf(source))
const bytesOf = (length: number) => Uint8Array.from({ length }, (_, index) => (index * 31) % 253)

describe('backup encryption (decision 0007 point 9.3)', () => {
  it('round-trips parts of every size, however the stream is cut', async () => {
    for (const length of [0, 1, 1000, FRAME_BYTES - 1, FRAME_BYTES, FRAME_BYTES + 1, 3 * FRAME_BYTES + 17]) {
      const plain = bytesOf(length)
      const pieces = [plain.subarray(0, Math.floor(length / 3)), plain.subarray(Math.floor(length / 3), Math.floor(length / 2)), plain.subarray(Math.floor(length / 2))]
      const sealed = await collect(encryptStream(of(...pieces), key))
      expect(sealed.length).toBe(21 + 20 * Math.max(1, Math.ceil(length / FRAME_BYTES)) + length)
      // (equals, not toEqual: comparing megabytes of numbers takes minutes)
      expect((await collect(decryptStream(of(sealed.subarray(0, 5), sealed.subarray(5, 700), sealed.subarray(700)), key))).equals(plain)).toBe(true)
    }
  })

  it('writes what it holds as ciphertext, with a salt of its own each time', async () => {
    const plain = new TextEncoder().encode('private files, kv and personal data '.repeat(20))
    const first = await collect(encryptStream(of(plain), key))
    const second = await collect(encryptStream(of(plain), key))
    expect(first.includes(Buffer.from('personal data'))).toBe(false)
    expect(first.equals(second)).toBe(false)
  })

  it('refuses another key, a changed byte, a cut part, frames out of order and what is not a part', async () => {
    const sealed = await collect(encryptStream(of(bytesOf(2 * FRAME_BYTES + 5)), key))
    const read = (data: Uint8Array, using = key) => collect(decryptStream(of(data), using))
    await expect(read(sealed, randomBytes(32))).rejects.toThrow('does not decrypt')
    const changed = Buffer.from(sealed)
    changed[sealed.length - 40] = changed[sealed.length - 40]! ^ 1
    await expect(read(changed)).rejects.toThrow('does not decrypt')
    // Cut at a frame's end: the frame before the cut is no longer the last, and was sealed as not-last, so the cut is found.
    const frame = 4 + FRAME_BYTES + 16
    await expect(read(sealed.subarray(0, 21 + frame))).rejects.toThrow('does not decrypt')
    await expect(read(sealed.subarray(0, sealed.length - 3))).rejects.toThrow(/cut short|does not decrypt/)
    // Two frames swapped.
    const swapped = Buffer.concat([sealed.subarray(0, 21), sealed.subarray(21 + frame, 21 + 2 * frame), sealed.subarray(21, 21 + frame), sealed.subarray(21 + 2 * frame)])
    await expect(read(swapped)).rejects.toThrow('does not decrypt')
    await expect(read(Buffer.from('not a backup at all, just text'))).rejects.toThrow('not an encrypted backup')
    await expect(read(Buffer.alloc(0))).rejects.toThrow('not an encrypted backup')
  })

  it('takes a key of 32 bytes in base64 and says so otherwise, never repeating it', () => {
    expect(parseBackupKey(key.toString('base64'))).toEqual(key)
    expect(parseBackupKey(`${key.toString('base64')}\n`)).toEqual(key)
    for (const bad of ['', 'short', randomBytes(16).toString('base64'), randomBytes(33).toString('base64'), `${key.toString('hex')}`]) {
      expect(() => parseBackupKey(bad), bad).toThrow('32 random bytes in base64')
      if (bad.length > 8) expect(() => parseBackupKey(bad)).not.toThrow(bad)
    }
  })
})
