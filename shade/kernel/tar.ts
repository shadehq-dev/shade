/*
 * A small tar (POSIX ustar) writer and header reader, SHADE's own so nothing is added for it (decisions 0003 point 10 and
 * 0003 point 11): a downloaded backup is one `.tar` of its encrypted parts, and an instance's export will be one too. An entry
 * of 8 GiB or more gets GNU's base-256 size, which ustar's octal field cannot hold. Only regular files, as a stream: each entry's body is streamed through and must be exactly its declared size, so nothing
 * incomplete looks finished. No compression (what goes in is encrypted or compressed already). Browser-safe: no Node
 * imports, so it can sit in the kernel.
 */

/** Every header and every body's padding is counted in blocks of 512 bytes. */
export const TAR_BLOCK = 512

export interface TarEntry {
  /** The path inside the archive, `/`-separated, without `..`; at most 255 bytes (100 when it has no `/` to split at). */
  name: string
  /** Its size in bytes: the body must be exactly this long. */
  size: number
  body: Uint8Array | AsyncIterable<Uint8Array>
  /** Default: now. */
  mtime?: Date
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** The bytes a tar of files of these sizes takes: a header and the padded body each, and the two empty blocks at the end. */
export function tarSize(sizes: readonly number[]): number {
  return sizes.reduce((total, size) => total + TAR_BLOCK + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK, 0) + 2 * TAR_BLOCK
}

/** Splits a name into ustar's `prefix` (155) and `name` (100) fields; throws for one that does not fit or is unsafe. */
function splitName(name: string): { prefix: Uint8Array, name: Uint8Array } {
  if (!name || name.startsWith('/') || name.split('/').some(part => part === '..' || part === '')) throw new Error(`"${name}" is not a safe path inside a tar`)
  const bytes = encoder.encode(name)
  if (bytes.length <= 100) return { prefix: new Uint8Array(0), name: bytes }
  // The last `/` that leaves at most 100 bytes after it and at most 155 before it.
  for (let at = bytes.length - 1; at >= 0; at--) {
    if (bytes[at] !== 0x2F) continue
    if (bytes.length - at - 1 > 100) break
    if (at <= 155) return { prefix: bytes.subarray(0, at), name: bytes.subarray(at + 1) }
  }
  throw new Error(`"${name}" is too long for a tar's name (255 bytes, split at a /)`)
}

/** An octal field of `width` bytes: digits, then NUL. */
function octal(value: number, width: number): Uint8Array {
  const digits = Math.floor(value).toString(8)
  if (digits.length > width - 1) throw new Error(`${value} does not fit a tar field of ${width} bytes`)
  return encoder.encode(digits.padStart(width - 1, '0') + '\0')
}

/** The largest size ustar's 11 octal digits hold: 8 GiB less one byte. */
const OCTAL_SIZE_MAX = 0o77777777777

/**
 * The size field: 11 octal digits, or for an entry of 8 GiB or more (a large media part of a backup) the GNU base-256
 * form that GNU tar, bsdtar, 7-Zip and `readTarHeader` read: a first byte with its high bit set, then the size big-endian.
 */
function sizeField(size: number): Uint8Array {
  if (size <= OCTAL_SIZE_MAX) return octal(size, 12)
  const field = new Uint8Array(12)
  field[0] = 0x80
  let rest = size
  for (let at = 11; at > 0; at--) {
    field[at] = rest % 256
    rest = Math.floor(rest / 256)
  }
  return field
}

/** Reads the size field, in either form (`sizeField`). */
function readSize(block: Uint8Array): number {
  if (!(block[124]! & 0x80)) return Number.parseInt(text(block, 124, 12).trim() || '0', 8)
  if (block[124] !== 0x80) return Number.NaN
  let size = 0
  for (let at = 125; at < 136; at++) size = size * 256 + block[at]!
  return size
}

/** The 512-byte ustar header of a regular file. */
export function tarHeader(name: string, size: number, mtime: Date = new Date()): Uint8Array {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error(`${size} is not a file size`)
  const header = new Uint8Array(TAR_BLOCK)
  const split = splitName(name)
  header.set(split.name, 0)
  header.set(octal(0o644, 8), 100)
  header.set(octal(0, 8), 108)
  header.set(octal(0, 8), 116)
  header.set(sizeField(size), 124)
  header.set(octal(Math.floor(mtime.getTime() / 1000), 12), 136)
  // The checksum is counted with its own field as spaces.
  header.set(encoder.encode('        '), 148)
  header[156] = 0x30 // '0': a regular file
  header.set(encoder.encode('ustar\0'), 257)
  header.set(encoder.encode('00'), 263)
  header.set(split.prefix, 345)
  let sum = 0
  for (const byte of header) sum += byte
  header.set(encoder.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148)
  return header
}

async function* chunksOf(body: Uint8Array | AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  if (body instanceof Uint8Array) yield body
  else yield* body
}

/**
 * Writes the entries as a tar, streaming each body through. Throws (ending the stream) when a body is longer or
 * shorter than its declared size, before the end blocks: what was written so far is no complete archive.
 */
export async function* writeTar(entries: Iterable<TarEntry> | AsyncIterable<TarEntry>): AsyncGenerator<Uint8Array> {
  for await (const entry of entries) {
    yield tarHeader(entry.name, entry.size, entry.mtime)
    let written = 0
    for await (const chunk of chunksOf(entry.body)) {
      written += chunk.length
      if (written > entry.size) throw new Error(`${entry.name} is longer than its ${entry.size} bytes`)
      if (chunk.length) yield chunk
    }
    if (written !== entry.size) throw new Error(`${entry.name} ended after ${written} of its ${entry.size} bytes`)
    const padding = (TAR_BLOCK - (entry.size % TAR_BLOCK)) % TAR_BLOCK
    if (padding) yield new Uint8Array(padding)
  }
  yield new Uint8Array(2 * TAR_BLOCK)
}

/** What a tar header says; `type` `'0'` (or NUL) is a regular file. */
export interface TarHeader {
  name: string
  size: number
  type: string
}

/** Reads a field up to its first NUL. */
const text = (block: Uint8Array, from: number, length: number): string => {
  const field = block.subarray(from, from + length)
  const end = field.indexOf(0)
  return decoder.decode(end < 0 ? field : field.subarray(0, end))
}

/**
 * Reads one 512-byte header: null for an empty block (the end of the archive). Throws for a block whose checksum does
 * not match, so a file that is no tar is refused rather than read wrongly.
 */
export function readTarHeader(block: Uint8Array): TarHeader | null {
  if (block.length !== TAR_BLOCK) throw new Error('A tar header is 512 bytes')
  if (block.every(byte => byte === 0)) return null
  let sum = 0
  for (let i = 0; i < TAR_BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : block[i]!
  const stored = Number.parseInt(text(block, 148, 8).trim(), 8)
  if (stored !== sum) throw new Error('This is not a tar file, or it is damaged: a header\'s checksum does not match')
  const size = readSize(block)
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('A tar header holds no valid size')
  const prefix = text(block, 345, 155)
  const name = text(block, 0, 100)
  return { name: prefix ? `${prefix}/${name}` : name, size, type: String.fromCharCode(block[156] || 0x30) }
}
