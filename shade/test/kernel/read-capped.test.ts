import { describe, expect, it } from 'vitest'
import { readCapped } from '../../kernel/read-capped.ts'

/** A body that never ends, like a host streaming for as long as it is allowed to. */
function endless(): ReadableStream<Uint8Array> {
  return new ReadableStream({ pull: controller => controller.enqueue(new Uint8Array(64 * 1024)) })
}

describe('readCapped', () => {
  it('reads a body within the cap', async () => {
    expect(new TextDecoder().decode((await readCapped(new Response('hello'), 10))!)).toBe('hello')
  })

  it('stops reading an endless body at the cap', async () => {
    expect(await readCapped(new Response(endless()), 1024 * 1024)).toBeNull()
  })

  it('refuses a declared length over the cap without reading', async () => {
    expect(await readCapped(new Response(endless(), { headers: { 'content-length': '999999999' } }), 1024)).toBeNull()
  })
})
