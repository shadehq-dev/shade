import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { createTeamMember } from '@shadestack/core/services'
import { teamMembers } from '@shadestack/core/tables'
import { auditLog } from '@shadestack/core/testing'
import { parseCreateMemberArgs, runCreateMember, type CreateMemberDeps } from '../../src/console/create-member.ts'
import { consoleContext } from '../../src/console/context.ts'

describe('parseCreateMemberArgs', () => {
  it('reads the member', () => {
    expect(parseCreateMemberArgs(['--email', 'a@example.org', '--name', 'Ann', '--role', 'editor', '--custom-role', 'writer', '--password-stdin']))
      .toEqual({ email: 'a@example.org', name: 'Ann', role: 'editor', customRole: 'writer', passwordStdin: true })
    expect(parseCreateMemberArgs(['--email', 'ai@example.org', '--name', 'Assistant', '--role', 'ai']))
      .toEqual({ email: 'ai@example.org', name: 'Assistant', role: 'ai', passwordStdin: false })
  })

  it.each([
    [['--email', 'a@example.org', '--name', 'A'], /required/],
    [['--email', 'a@example.org', '--name', 'A', '--role', 'owner'], /--role must be one of admin, editor, ai/],
    [['--email', 'a@example.org', '--name', 'A', '--role', 'admin', '--custom-role', 'writer'], /editors only/],
    [['--email', 'a@example.org', '--name', 'A', '--role', 'ai', '--password-stdin'], /has no password/],
    [['--email', 'a@example.org', '--name', 'A', '--role', 'admin', '--password', 'visible-in-history'], /usage/]
  ])('refuses %j', (argv, message) => {
    expect(() => parseCreateMemberArgs(argv)).toThrow(message)
  })
})

describe('the create-member command', () => {
  let test: TestDatabase
  const out: string[] = []
  const err: string[] = []
  const asked: boolean[] = []
  beforeEach(async () => {
    test = await createTestDatabase()
    out.length = 0
    err.length = 0
    asked.length = 0
  })
  afterEach(() => test.drop())
  const deps = (password = 'a long enough password'): CreateMemberDeps => ({
    password: async (fromStdin) => {
      asked.push(fromStdin)
      return password
    },
    create: input => createTeamMember(consoleContext(test.db, 'create-member'), input),
    out: line => void out.push(line),
    err: line => void err.push(line)
  })

  it('makes an AI account without asking for a password, audited as the console', async () => {
    expect(await runCreateMember(['--email', 'Assistant@Example.org', '--name', 'Assistant', '--role', 'ai'], deps())).toBe(0)
    expect(asked).toEqual([])
    const [member] = await test.db.select().from(teamMembers).where(eq(teamMembers.email, 'assistant@example.org'))
    expect(member).toMatchObject({ role: 'ai', active: true })
    expect(out[0]).toMatch(/^Created AI account assistant@example\.org .*create-token --email assistant@example\.org --kind mcp/)
    const [audit] = await test.db.select().from(auditLog).where(eq(auditLog.targetId, member!.id))
    expect(audit).toMatchObject({ via: 'cli' })
  })

  it('asks an editor\'s password once, from stdin when told, and keeps the API\'s rules', async () => {
    expect(await runCreateMember(['--email', 'ed@example.org', '--name', 'Ed', '--role', 'editor', '--password-stdin'], deps())).toBe(0)
    expect(asked).toEqual([true])
    expect(out[0]).toMatch(/^Created editor ed@example\.org/)

    expect(await runCreateMember(['--email', 'short@example.org', '--name', 'S', '--role', 'admin', '--password-stdin'], deps('short'))).toBe(1)
    expect(err.join('\n')).toMatch(/password/i)
    expect(await runCreateMember(['--email', 'empty@example.org', '--name', 'E', '--role', 'admin', '--password-stdin'], deps(''))).toBe(1)
    expect(err.at(-1)).toBe('The password is empty')
    // The same email twice is refused by the service.
    expect(await runCreateMember(['--email', 'ed@example.org', '--name', 'Ed', '--role', 'editor', '--password-stdin'], deps())).toBe(1)
  })
})
