import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readMigrationsDir } from '../config'
import { parseRollBackArgs } from './roll-back'

describe('roll-back', () => {
  it('takes exactly one migration tag', () => {
    expect(parseRollBackArgs(['0006_pages_content_node_trees'])).toBe('0006_pages_content_node_trees')
    for (const argv of [[], ['0006_pages_content_node_trees', 'extra'], ['../../etc/passwd'], ['0006_x.sql']]) {
      expect(() => parseRollBackArgs(argv), JSON.stringify(argv)).toThrow(/usage: roll-back/)
    }
  })

  it('finds the migrations where the API does', () => {
    expect(readMigrationsDir({ MIGRATIONS_DIR: '/app/migrations' })).toBe(resolve('/app/migrations'))
    expect(readMigrationsDir({})).toBe(resolve('../../shade/platform/db/migrations'))
  })
})
