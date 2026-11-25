import { readTarHeader, TAR_BLOCK } from '../../kernel/tar.ts'

/** Every file of a tar, by name. */
export function untar(tar: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  for (let at = 0; at + TAR_BLOCK <= tar.length;) {
    const header = readTarHeader(tar.subarray(at, at + TAR_BLOCK))
    if (!header) break
    at += TAR_BLOCK
    files.set(header.name, tar.subarray(at, at + header.size))
    at += Math.ceil(header.size / TAR_BLOCK) * TAR_BLOCK
  }
  return files
}

/** All the bytes of a streamed body. */
export async function read(body: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const chunk of body) parts.push(Buffer.from(chunk))
  return Buffer.concat(parts)
}
