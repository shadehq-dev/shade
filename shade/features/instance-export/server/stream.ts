import { createHash } from 'node:crypto'
import { tarSize, writeTar, type TarEntry } from '../../../kernel/tar.ts'
import type { InstanceExportFile } from '../shared/instance-export.ts'
import type { ExportSink } from './layout.ts'
import type { PluginExportBody } from './manifest.ts'

/*
 * The export as one `.tar` (decision 0003 point 11.1), streamed with SHADE's own tar writer (kernel/tar.ts, shared with
 * 0003 point 10). A tar header holds a file's size before its bytes, and the export holds no file whole (point 2) and has no
 * disk to spill to (the API's `/tmp` is a small tmpfs), so the files are written twice from one snapshot: `measure`
 * counts each file's bytes, rows and SHA-256 without keeping it, then `streamExport` writes them into the tar, each
 * checked against what was measured. A media original is the exception: its size is the library's, it is read once,
 * while it streams, and its hash taken then. So `manifest.json`, which lists every file's hash, comes last; its size is
 * known before (a hash is always 64 characters).
 */

/** A file as the first pass found it; `sha256` null for a media original, hashed only while it streams. */
export interface PlannedFile {
  path: string
  bytes: number
  rows: number | null
  sha256: string | null
}

export interface ExportPlan {
  files: PlannedFile[]
  /** Media originals not in storage: left out of the tar. */
  missing: Set<string>
}

const encoder = new TextEncoder()

async function* bytesOf(body: PluginExportBody): AsyncGenerator<Uint8Array> {
  if (typeof body === 'string') {
    yield encoder.encode(body)
    return
  }
  if (body instanceof Uint8Array) {
    yield body
    return
  }
  for await (const chunk of body) yield typeof chunk === 'string' ? encoder.encode(chunk) : chunk
}

/** Lines of an NDJSON file: one row each (JSON never holds a raw line break). */
const rowsCounted = (path: string) => path.endsWith('.ndjson')

/** The first pass: every file's size, rows and hash, kept nowhere. Throws for a path written twice. */
export async function measure(write: (sink: ExportSink) => Promise<void>): Promise<ExportPlan> {
  const files: PlannedFile[] = []
  const missing = new Set<string>()
  const seen = new Set<string>()
  const once = (path: string) => {
    if (seen.has(path)) throw new Error(`The export holds "${path}" twice`)
    seen.add(path)
  }
  await write({
    write: async (path, body) => {
      once(path)
      const hash = createHash('sha256')
      let bytes = 0
      let lines = 0
      for await (const chunk of bytesOf(body)) {
        hash.update(chunk)
        bytes += chunk.length
        if (rowsCounted(path)) for (const byte of chunk) if (byte === 0x0A) lines++
      }
      files.push({ path, bytes, rows: rowsCounted(path) ? lines : null, sha256: hash.digest('hex') })
    },
    stored: async (path, size, source) => {
      once(path)
      if (await source.exists()) files.push({ path, bytes: size, rows: null, sha256: null })
      else missing.add(path)
    }
  })
  return { files, missing }
}

/** The tar's size: the README, every planned file and the manifest. */
export const exportSize = (readme: Uint8Array, plan: ExportPlan, manifestBytes: number) => tarSize([readme.length, ...plan.files.map(file => file.bytes), manifestBytes])

const CHANGED = 'The instance changed while it was exported'

/** A file's bytes, hashed on the way and checked against the first pass (a media original's hash only kept). */
async function* checked(body: AsyncIterable<Uint8Array>, planned: PlannedFile, hashes: Map<string, string>): AsyncGenerator<Uint8Array> {
  const hash = createHash('sha256')
  for await (const chunk of body) {
    hash.update(chunk)
    yield chunk
  }
  const sha256 = hash.digest('hex')
  if (planned.sha256 !== null && planned.sha256 !== sha256) throw new Error(`${CHANGED}: ${planned.path} is not what was measured`)
  hashes.set(planned.path, sha256)
}

async function* stored(read: () => Promise<Uint8Array | null>, path: string): AsyncGenerator<Uint8Array> {
  const bytes = await read()
  if (!bytes) throw new Error(`${CHANGED}: ${path} is no longer in storage`)
  yield bytes
}

interface Waiting {
  entry: TarEntry
  /** Settled when the tar has taken the whole body (or the stream stopped): the writer may go on. */
  taken: () => void
  stopped: (error: Error) => void
}

/**
 * The second pass as tar entries: `write` pushes each file, the tar pulls them one at a time, and each push waits until
 * its body was taken. A file that is not the next one planned ends it with an error. When the tar stops pulling (the
 * browser went away), the writer's next push fails and its end is awaited, so the snapshot is never closed under it.
 */
async function* entriesOf(write: (sink: ExportSink) => Promise<void>, plan: ExportPlan, hashes: Map<string, string>): AsyncGenerator<TarEntry> {
  const queue: Waiting[] = []
  let current: Waiting | null = null
  let wake: (() => void) | null = null
  let finished = false
  let failure: unknown = null
  let stopped = false
  let index = 0
  const next = (path: string): PlannedFile => {
    const planned = plan.files[index++]
    if (!planned || planned.path !== path) throw new Error(`${CHANGED}: ${path} was not measured in that place`)
    return planned
  }
  const push = (entry: TarEntry) => new Promise<void>((taken, reject) => {
    if (stopped) {
      reject(new Error('The export was stopped'))
      return
    }
    queue.push({ entry, taken, stopped: reject })
    wake?.()
  })
  const running = write({
    write: async (path, body) => {
      const planned = next(path)
      await push({ name: path, size: planned.bytes, body: checked(bytesOf(body), planned, hashes) })
    },
    stored: async (path, _size, source) => {
      if (plan.missing.has(path)) return
      const planned = next(path)
      await push({ name: path, size: planned.bytes, body: checked(stored(source.read, path), planned, hashes) })
    }
  }).then(() => {
    finished = true
  }, (error: unknown) => {
    failure = error
    finished = true
  }).finally(() => wake?.())
  try {
    for (;;) {
      current?.taken()
      current = queue.shift() ?? null
      if (current) {
        yield current.entry
        continue
      }
      if (failure) throw failure
      if (finished) {
        if (index !== plan.files.length) throw new Error(`${CHANGED}: fewer files than were measured`)
        return
      }
      await new Promise<void>((resolve) => {
        wake = resolve
      })
      wake = null
    }
  } finally {
    stopped = true
    const error = new Error('The export was stopped')
    current?.stopped(error)
    for (const waiting of queue.splice(0)) waiting.stopped(error)
    await running
  }
}

/** The whole `.tar`: the README, every file as planned, then the manifest made from the hashes taken on the way. */
export function streamExport(write: (sink: ExportSink) => Promise<void>, plan: ExportPlan, readme: Uint8Array, manifest: (files: InstanceExportFile[]) => Uint8Array, manifestBytes: number): AsyncIterable<Uint8Array> {
  const hashes = new Map<string, string>()
  async function* entries(): AsyncIterable<TarEntry> {
    yield { name: 'README.md', size: readme.length, body: readme }
    yield* entriesOf(write, plan, hashes)
    const files = plan.files.map(file => ({ path: file.path, bytes: file.bytes, rows: file.rows, sha256: hashes.get(file.path) ?? '' }))
    const body = manifest(files)
    if (body.length !== manifestBytes) throw new Error('The export\'s manifest is not the size that was planned')
    yield { name: 'manifest.json', size: body.length, body }
  }
  return writeTar(entries())
}
