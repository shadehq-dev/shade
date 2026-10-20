import { createDb } from '@shadestack/core/db'
import { describe, expect, it } from 'vitest'
import { checkDatabase } from './start'

describe('checkDatabase', () => {
  it('says what to check, without the password, when the database cannot be reached', async () => {
    // Port 1: nothing listens, the connection is refused at once.
    const url = 'postgres://shade:secret@127.0.0.1:1/shade'
    const db = createDb(url, { max: 1 })
    try {
      const error = await checkDatabase(db, url).then(() => null, (cause: unknown) => cause as Error)
      expect(error?.message).toContain('Cannot reach the database at postgres://shade:***@127.0.0.1:1/shade')
      expect(error?.message).toContain('Check DATABASE_URL')
      expect(error?.message).not.toContain('secret')
    } finally {
      await db.$client.end()
    }
  })
})
