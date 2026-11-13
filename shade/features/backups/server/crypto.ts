import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/*
 * What a backup part is encrypted with before it leaves (decision 0003 point 9.3): AES-256-GCM from Node's `crypto`, in
 * frames, so a dump of any size is encrypted and decrypted as a stream and every frame is checked before its bytes are
 * used (one GCM tag over a whole dump would only be checked at the end).
 *
 *   header   "SHBK" · format 1 · 16 random bytes (the salt)                       21 bytes
 *   frame    length of the data (4 bytes, big-endian) · the encrypted data · its tag (16 bytes)
 *
 * - The key of a part is HKDF-SHA-256 of `SHADE_BACKUP_KEY` with the part's salt: a key of its own for each part, so a
 *   nonce is never used twice with one key.
 * - A frame's nonce is its number (12 bytes, counting from 0), and its additional data one byte: 1 for the last frame,
 *   else 0. A frame taken out, moved or repeated, and a part cut short, fail the check; so does any changed byte.
 * - Frames hold up to 1 MiB of data. The last frame may be empty (an empty part is the header and one empty frame).
 */

const MAGIC = Buffer.from('SHBK')
const FORMAT = 1
const SALT_BYTES = 16
const TAG_BYTES = 16
const HEADER_BYTES = MAGIC.length + 1 + SALT_BYTES
export const FRAME_BYTES = 1024 * 1024
/** A frame longer than this is not one of ours (a damaged or foreign file): refused before any memory is spent on it. */
const MAX_FRAME_BYTES = 4 * FRAME_BYTES

/** The key: 32 random bytes as base64 (`openssl rand -base64 32`). */
export function parseBackupKey(text: string): Buffer {
  const key = Buffer.from(text.trim(), 'base64')
  if (key.length !== 32 || key.toString('base64') !== text.trim()) throw new Error('The backup key is 32 random bytes in base64 (openssl rand -base64 32)')
  return key
}

const partKey = (key: Uint8Array, salt: Uint8Array) => Buffer.from(hkdfSync('sha256', key, salt, 'shade-backup part', 32))

function nonceOf(counter: number): Buffer {
  const nonce = Buffer.alloc(12)
  nonce.writeBigUInt64BE(BigInt(counter), 4)
  return nonce
}

/** Re-cuts a stream into pieces of exactly `size` bytes (the last may be shorter, or none for an empty stream). */
async function* cut(source: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Buffer> {
  let pending: Buffer[] = []
  let length = 0
  for await (const chunk of source) {
    pending.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
    length += chunk.length
    while (length >= size) {
      const all = Buffer.concat(pending)
      yield all.subarray(0, size)
      pending = length > size ? [all.subarray(size)] : []
      length -= size
    }
  }
  if (length) yield Buffer.concat(pending)
}

/** Encrypts a stream: the header, then a frame per megabyte. Memory: two frames. */
export async function* encryptStream(source: AsyncIterable<Uint8Array>, key: Uint8Array): AsyncGenerator<Buffer> {
  const salt = randomBytes(SALT_BYTES)
  const derived = partKey(key, salt)
  yield Buffer.concat([MAGIC, Buffer.from([FORMAT]), salt])
  const seal = (data: Buffer, counter: number, last: boolean): Buffer => {
    const cipher = createCipheriv('aes-256-gcm', derived, nonceOf(counter), { authTagLength: TAG_BYTES })
    cipher.setAAD(Buffer.from([last ? 1 : 0]))
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    return Buffer.concat([length, cipher.update(data), cipher.final(), cipher.getAuthTag()])
  }
  // One frame is held back until the next one (or the end) shows whether it is the last.
  let held: Buffer | undefined
  let counter = 0
  for await (const data of cut(source, FRAME_BYTES)) {
    if (held) yield seal(held, counter++, false)
    held = data
  }
  yield seal(held ?? Buffer.alloc(0), counter, true)
}

/** Reads exactly `count` bytes from a stream, or fewer at its end. */
class Reader {
  readonly #iterator: AsyncIterator<Uint8Array>
  #buffer: Buffer = Buffer.alloc(0)
  constructor(source: AsyncIterable<Uint8Array>) {
    this.#iterator = source[Symbol.asyncIterator]()
  }

  async read(count: number): Promise<Buffer> {
    const parts = [this.#buffer]
    let have = this.#buffer.length
    while (have < count) {
      const next = await this.#iterator.next()
      if (next.done) break
      parts.push(Buffer.from(next.value.buffer, next.value.byteOffset, next.value.byteLength))
      have += next.value.length
    }
    const all = Buffer.concat(parts)
    this.#buffer = all.subarray(Math.min(count, all.length))
    return all.subarray(0, count)
  }

  /** Whether nothing more follows. */
  async atEnd(): Promise<boolean> {
    while (!this.#buffer.length) {
      const next = await this.#iterator.next()
      if (next.done) return true
      this.#buffer = Buffer.from(next.value.buffer, next.value.byteOffset, next.value.byteLength)
    }
    return false
  }
}

/**
 * Decrypts a stream made by `encryptStream`: each frame is checked before its data is passed on. Throws for another
 * key, a changed or reordered frame, a part cut short and anything that is not a backup part.
 */
export async function* decryptStream(source: AsyncIterable<Uint8Array>, key: Uint8Array): AsyncGenerator<Buffer> {
  const reader = new Reader(source)
  const header = await reader.read(HEADER_BYTES)
  if (header.length !== HEADER_BYTES || !header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not an encrypted backup part')
  if (header[MAGIC.length] !== FORMAT) throw new Error(`This backup part has format ${header[MAGIC.length]}, which this SHADE cannot read`)
  const derived = partKey(key, header.subarray(MAGIC.length + 1))
  let counter = 0
  for (;;) {
    const lengthBytes = await reader.read(4)
    if (lengthBytes.length !== 4) throw new Error('The backup part is cut short')
    const length = lengthBytes.readUInt32BE()
    if (length > MAX_FRAME_BYTES) throw new Error('The backup part is damaged')
    const body = await reader.read(length + TAG_BYTES)
    if (body.length !== length + TAG_BYTES) throw new Error('The backup part is cut short')
    // The frame is the last when nothing follows it.
    const last = await reader.atEnd()
    const decipher = createDecipheriv('aes-256-gcm', derived, nonceOf(counter++), { authTagLength: TAG_BYTES })
    decipher.setAAD(Buffer.from([last ? 1 : 0]))
    decipher.setAuthTag(body.subarray(length))
    let data: Buffer
    try {
      data = Buffer.concat([decipher.update(body.subarray(0, length)), decipher.final()])
    } catch {
      throw new Error('The backup part does not decrypt: wrong key, or it was changed or cut short')
    }
    if (data.length) yield data
    if (last) return
  }
}
