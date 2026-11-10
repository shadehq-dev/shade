import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../kernel/context.ts'
import { emitCoreEvent, onCoreEvent } from '../../kernel/events.ts'

declare module '../../kernel/events' {
  interface CoreEvents {
    'test.happened': { what: string }
    'test.failed': { what: string }
  }
}

const ctx = {} as ServiceContext

describe('core events (decision 0004)', () => {
  it('runs every listener in the order they registered, one after another, and waits for them', async () => {
    const heard: string[] = []
    onCoreEvent('test.happened', 'first', async (_ctx, { what }) => {
      await new Promise(resolve => setTimeout(resolve, 10))
      heard.push(`first ${what}`)
    })
    onCoreEvent('test.happened', 'second', (_ctx, { what }) => void heard.push(`second ${what}`))
    // The same key again (a module evaluated again) replaces its listener: it runs once.
    onCoreEvent('test.happened', 'second', (_ctx, { what }) => void heard.push(`second ${what}`))
    await emitCoreEvent(ctx, 'test.happened', { what: 'publish' })
    expect(heard).toEqual(['first publish', 'second publish'])
  })

  it('passes a listener’s error to the caller, as a direct call would', async () => {
    onCoreEvent('test.failed', 'failing', () => {
      throw new Error('could not follow')
    })
    await expect(emitCoreEvent(ctx, 'test.failed', { what: 'publish' })).rejects.toThrow('could not follow')
  })
})
