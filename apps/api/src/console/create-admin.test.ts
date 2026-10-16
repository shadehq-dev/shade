import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { readDatabaseUrl } from '../config'
import { parseCreateAdminArgs, readFirstLine } from './create-admin'

describe('the database address', () => {
  it('is read through the API config, as the API reads it', () => {
    expect(readDatabaseUrl({ DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade' })).toBe('postgres://shade:shade@localhost:5432/shade')
    expect(readDatabaseUrl({})).toBeNull()
    expect(readDatabaseUrl({ DATABASE_URL: '' })).toBeNull()
  })
})

describe('parseCreateAdminArgs', () => {
  it('parses email, name and --password-stdin', () => {
    expect(parseCreateAdminArgs(['--email', ' Ann@Example.com ', '--name', 'Ann', '--password-stdin']))
      .toEqual({ email: 'Ann@Example.com', name: 'Ann', passwordStdin: true })
    expect(parseCreateAdminArgs(['--email', 'a@example.org', '--name', 'A']).passwordStdin).toBe(false)
  })

  it.each([
    [['--name', 'A']],
    [['--email', 'a@example.org']],
    [['--email', 'a@example.org', '--name', 'A', '--password', 'visible-in-history']],
    [['--email', 'a@example.org', '--name', 'A', 'extra']]
  ])('rejects %j', (argv) => {
    expect(() => parseCreateAdminArgs(argv)).toThrow(/usage|required/)
  })
})

describe('readFirstLine', () => {
  it('returns the first line without its line ending', async () => {
    expect(await readFirstLine(Readable.from(['a long password\r\nsecond line\n']))).toBe('a long password')
    expect(await readFirstLine(Readable.from(['no newline']))).toBe('no newline')
    expect(await readFirstLine(Readable.from([]))).toBe('')
  })
})
