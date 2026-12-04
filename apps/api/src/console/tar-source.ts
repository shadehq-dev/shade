import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { readTarHeader, TAR_BLOCK } from '@shadestack/core/installed'
import type { BackupTarget, ContentImportSource } from '@shadestack/core/services'

/*
 * A downloaded backup (`.tar`, decision 0007 point 10) as a read-only backup target, so the restore command reads it as it reads
 * the bucket (`restore --from <file>`): every part's hash and encrypted frame are checked by the same code. Only regular
 * files are indexed; nothing is written, and a file that is no tar is refused at its first header. A content export
 * (decision 0007 point 11.12) is read the same way for `import --content` (`tarFileSource`).
 */

interface Entry {
  offset: number
  size: number
}

/** Indexes the tar's files by name (`<backup>/<part>`). */
async function indexTar(path: string): Promise<Map<string, Entry>> {
  const file = await open(path, 'r')
  try {
    const entries = new Map<string, Entry>()
    const { size: total } = await file.stat()
    const block = new Uint8Array(TAR_BLOCK)
    let at = 0
    while (at + TAR_BLOCK <= total) {
      const { bytesRead } = await file.read(block, 0, TAR_BLOCK, at)
      if (bytesRead !== TAR_BLOCK) break
      const header = readTarHeader(block)
      if (!header) return entries
      at += TAR_BLOCK
      if (at + header.size > total) throw new Error(`${path} ends inside ${header.name}: the download is incomplete`)
      if (header.type === '0') entries.set(header.name, { offset: at, size: header.size })
      at += Math.ceil(header.size / TAR_BLOCK) * TAR_BLOCK
    }
    throw new Error(`${path} has no end: the download is incomplete`)
  } finally {
    await file.close()
  }
}

async function* rangeOf(path: string, entry: Entry): AsyncIterable<Uint8Array> {
  if (!entry.size) return
  for await (const chunk of createReadStream(path, { start: entry.offset, end: entry.offset + entry.size - 1 })) yield chunk as Uint8Array
}

async function readEntry(path: string, entry: Entry): Promise<Uint8Array> {
  const file = await open(path, 'r')
  try {
    const bytes = new Uint8Array(entry.size)
    await file.read(bytes, 0, entry.size, entry.offset)
    return bytes
  } finally {
    await file.close()
  }
}

/** The `.tar` at `path` as the files of a content export, in their order, read when asked for. */
export async function tarFileSource(path: string): Promise<ContentImportSource> {
  const entries = await indexTar(path)
  const entryOf = (name: string) => {
    const entry = entries.get(name)
    if (!entry) throw new Error(`${path} has no ${name}`)
    return entry
  }
  return {
    paths: [...entries.keys()],
    size: name => entryOf(name).size,
    read: name => readEntry(path, entryOf(name)),
    stream: name => rangeOf(path, entryOf(name))
  }
}

const readOnly = () => {
  throw new Error('A downloaded backup is read only')
}

/** The `.tar` at `path` as a backup target that only reads. */
export async function tarFileTarget(path: string): Promise<BackupTarget> {
  const entries = await indexTar(path)
  return {
    put: readOnly,
    delete: readOnly,
    async get(key) {
      const entry = entries.get(key)
      return entry ? readEntry(path, entry) : null
    },
    async getStream(key) {
      const entry = entries.get(key)
      return entry ? rangeOf(path, entry) : null
    },
    async list(prefix) {
      return [...entries].filter(([key]) => key.startsWith(prefix)).map(([key, entry]) => ({ key, size: entry.size, lastModified: new Date(0) }))
    }
  }
}
