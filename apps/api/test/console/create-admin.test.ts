import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { readDatabaseUrl } from '../../src/config.ts'
import { CreateTeamMemberInput, Password } from '@shadestack/core/schema'
import { parseCreateAdminArgs } from '../../src/console/create-admin.ts'
import { describeDatabase, problemWith, readFirstLine } from '../../src/console/terminal.ts'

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
      .toEqual({ email: 'Ann@Example.com', name: 'Ann', passwordStdin: true, json: false })
    expect(parseCreateAdminArgs(['--email', 'a@example.org', '--name', 'A']).passwordStdin).toBe(false)
  })

  it('takes --json, for a script that reads the admin made', () => {
    expect(parseCreateAdminArgs(['--email', 'a@example.org', '--name', 'A', '--password-stdin', '--json']).json).toBe(true)
  })

  it.each([
    [['--name', 'A']],
    [['--email', 'a@example.org']],
    [['--email', 'a@example.org', '--name', 'A', '--password', 'visible-in-history']],
    [['--email', 'a@example.org', '--name', 'A', 'extra']]
  ])('rejects %j', (argv) => {
    expect(() => parseCreateAdminArgs(argv)).toThrow(/usage|required/)
  })

  it('leaves a missing email or name to be asked for on a terminal', () => {
    expect(parseCreateAdminArgs([], { interactive: true })).toEqual({ passwordStdin: false, json: false })
    expect(parseCreateAdminArgs(['--name', 'Ann'], { interactive: true })).toEqual({ name: 'Ann', passwordStdin: false, json: false })
    // A piped password means no terminal to ask on.
    expect(() => parseCreateAdminArgs(['--password-stdin'], { interactive: true })).toThrow(/required/)
  })
})

describe('the answers', () => {
  it('are checked with the rules the API uses', () => {
    expect(problemWith(CreateTeamMemberInput.shape.email, 'ann@example.com')).toBeNull()
    expect(problemWith(CreateTeamMemberInput.shape.email, 'ann')).not.toBeNull()
    expect(problemWith(CreateTeamMemberInput.shape.name, '')).not.toBeNull()
    expect(problemWith(Password, 'short')).toBe('At least 12 characters')
    expect(problemWith(Password, 'twelve chars')).toBeNull()
  })
})

describe('describeDatabase', () => {
  it('names the database without its credentials', () => {
    expect(describeDatabase('postgres://shade:secret@localhost:5432/shade')).toBe('localhost:5432/shade')
    expect(describeDatabase('not a url')).toBe('the database in DATABASE_URL')
  })
})

describe('readFirstLine', () => {
  it('returns the first line without its line ending', async () => {
    expect(await readFirstLine(Readable.from(['a long password\r\nsecond line\n']))).toBe('a long password')
    expect(await readFirstLine(Readable.from(['no newline']))).toBe('no newline')
    expect(await readFirstLine(Readable.from([]))).toBe('')
  })
})
