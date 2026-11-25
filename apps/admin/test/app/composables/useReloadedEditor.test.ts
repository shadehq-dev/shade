import { describe, expect, it, vi } from 'vitest'
import { useReloadedEditor } from '../../../app/composables/useReloadedEditor.ts'

describe('useReloadedEditor', () => {
  const rows = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]

  it('loads again first, then opens the row as it is now', async () => {
    const order: string[] = []
    const current = [{ id: 'a', name: 'A changed' }]
    const reload = useReloadedEditor(
      async () => {
        order.push('refresh')
      },
      (id: string | undefined) => current.find(row => row.id === id),
      (row) => {
        order.push(`open ${row.name}`)
      },
      () => order.push('close')
    )
    await reload('a')
    expect(order).toEqual(['refresh', 'open A changed'])
  })

  it('closes the editor when the row was removed meanwhile, or none was open', async () => {
    const open = vi.fn()
    const close = vi.fn()
    const reload = useReloadedEditor(async () => {}, (id: string | undefined) => rows.find(row => row.id === id), open, close)
    await reload('gone')
    await reload(undefined)
    expect(open).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(2)
  })
})
