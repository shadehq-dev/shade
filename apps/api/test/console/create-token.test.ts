import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadModules } from '@shadestack/core/installed'
import { defineModule, hashToken, apiTokens, auditLog } from '@shadestack/core/testing'
import { createTeamMember } from '@shadestack/core/services'
import { databaseDeps, parseCreateTokenArgs, runCreateToken } from '../../src/console/create-token.ts'
import { consoleContext } from '../../src/console/context.ts'

describe('parseCreateTokenArgs', () => {
  it('reads the token and where it goes', () => {
    expect(parseCreateTokenArgs(['--email', 'Ann@Example.org', '--kind', 'build', '--name', 'Site', '--stdout'])).toEqual({
      email: 'Ann@Example.org', kind: 'build', name: 'Site', expiresAt: null, grants: {}, actions: [], to: 'stdout'
    })
    const data = parseCreateTokenArgs(['--email', 'a@example.org', '--kind', 'data', '--name', 'App', '--grant', 'posts=read', '--grant', 'forms=write', '--expires', '2027-01-01', '--out', 'token.txt'])
    expect(data).toMatchObject({ grants: { posts: 'read', forms: 'write' }, expiresAt: '2027-01-01T00:00:00.000Z', to: { file: 'token.txt' } })
    expect(parseCreateTokenArgs(['--email', 'a@example.org', '--kind', 'build', '--name', 'Site', '--json']).to).toBe('json')
  })

  it.each([
    [['--kind', 'build', '--name', 'S', '--stdout'], /required/],
    [['--email', 'a@example.org', '--kind', 'program', '--name', 'S', '--stdout'], /--kind must be one of/],
    // Shown once: it must be said where it goes, and only one place.
    [['--email', 'a@example.org', '--kind', 'build', '--name', 'S'], /--out <file>, --stdout or --json/],
    [['--email', 'a@example.org', '--kind', 'build', '--name', 'S', '--stdout', '--out', 'f'], /--out <file>, --stdout or --json/],
    [['--email', 'a@example.org', '--kind', 'build', '--name', 'S', '--json', '--stdout'], /--out <file>, --stdout or --json/],
    [['--email', 'a@example.org', '--kind', 'data', '--name', 'S', '--stdout', '--grant', 'posts'], /--grant is/],
    [['--email', 'a@example.org', '--kind', 'build', '--name', 'S', '--stdout', '--expires', 'soon'], /not a date/],
    [['--email', 'a@example.org', '--kind', 'build', '--name', 'S', '--stdout', '--token', 'x'], /usage/]
  ])('refuses %j', (argv, message) => {
    expect(() => parseCreateTokenArgs(argv)).toThrow(message)
  })
})

describe('the create-token command', () => {
  let test: TestDatabase
  let dir: string
  const out: string[] = []
  const err: string[] = []
  let plugins = async () => ({ leftOut: [] as string[] })
  beforeEach(async () => {
    test = await createTestDatabase()
    dir = mkdtempSync(join(tmpdir(), 'create-token-'))
    out.length = 0
    err.length = 0
    plugins = async () => ({ leftOut: [] })
  })
  afterEach(async () => {
    await loadModules([], { db: test.db, migrate: false })
    rmSync(dir, { recursive: true, force: true })
    await test.drop()
  })
  const run = (argv: string[]) => runCreateToken(argv, databaseDeps(test.db, () => plugins(), { out: line => void out.push(line), err: line => void err.push(line) }))
  const member = (role: 'admin' | 'editor' | 'ai', email: string) =>
    createTeamMember(consoleContext(test.db, 'test'), { email, name: email, role, ...(role === 'ai' ? {} : { password: 'a long enough password' }) })

  it('prints a build token only when asked, and audits it as the console', async () => {
    const admin = await member('admin', 'admin@example.org')
    expect(await run(['--email', 'ADMIN@example.org', '--kind', 'build', '--name', 'Frontend', '--stdout'])).toBe(0)
    expect(out).toHaveLength(1)
    const [token] = await test.owner.select().from(apiTokens).where(eq(apiTokens.tokenHash, hashToken(out[0]!)))
    expect(token).toMatchObject({ teamMemberId: admin.id, kind: 'build', name: 'Frontend' })
    const [audit] = await test.owner.select().from(auditLog).where(eq(auditLog.action, 'tokens.manage'))
    expect(audit).toMatchObject({ via: 'cli', summary: 'Created build token Frontend for admin@example.org' })
  })

  it('prints one JSON object with --json, the token only there', async () => {
    const admin = await member('admin', 'admin@example.org')
    expect(await run(['--email', 'admin@example.org', '--kind', 'build', '--name', 'Frontend', '--expires', '2099-01-01', '--json'])).toBe(0)
    expect(out).toHaveLength(1)
    const printed = JSON.parse(out[0]!) as { id: string, token: string, prefix: string }
    const [token] = await test.owner.select().from(apiTokens).where(eq(apiTokens.tokenHash, hashToken(printed.token)))
    expect(printed).toEqual({
      id: token!.id, token: printed.token, prefix: token!.prefix, kind: 'build', name: 'Frontend',
      member: { id: admin.id, email: 'admin@example.org' }, expiresAt: '2099-01-01T00:00:00.000Z'
    })
    expect(printed.token.startsWith(printed.prefix)).toBe(true)
    expect(err.join('\n')).not.toContain(printed.token)
  })

  it('writes the token to a new file, never over one, and never prints it', async () => {
    await member('ai', 'assistant@example.org')
    const file = join(dir, 'mcp.token')
    expect(await run(['--email', 'assistant@example.org', '--kind', 'mcp', '--name', 'Desk', '--out', file])).toBe(0)
    const written = readFileSync(file, 'utf8').trim()
    expect(written).toMatch(/^shd_/)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(out).toEqual([])
    expect(err.join('\n')).not.toContain(written)

    // The second token is made, but the file is kept: the message names the token to revoke by its prefix only.
    expect(await run(['--email', 'assistant@example.org', '--kind', 'mcp', '--name', 'Again', '--out', file])).toBe(1)
    expect(readFileSync(file, 'utf8').trim()).toBe(written)
    expect(err.at(-1)).toMatch(/was made \(shd_.{6}…\) but could not be written/)
  })

  it('keeps core\'s rules: an MCP token only for an AI account, an automation token as its owner', async () => {
    await member('editor', 'editor@example.org')
    expect(await run(['--email', 'editor@example.org', '--kind', 'mcp', '--name', 'X', '--stdout'])).toBe(1)
    expect(err.join('\n')).toMatch(/MCP tokens must belong to an AI account/)

    const admin = await member('admin', 'admin@example.org')
    expect(await run(['--email', 'admin@example.org', '--kind', 'automation', '--name', 'Seed', '--expires', '2099-01-01', '--action', 'packages.manage', '--stdout'])).toBe(0)
    const [token] = await test.owner.select().from(apiTokens).where(eq(apiTokens.kind, 'automation'))
    expect(token).toMatchObject({ teamMemberId: admin.id, actions: ['packages.manage'] })
    // Never one that stays with people, whoever asks.
    expect(await run(['--email', 'admin@example.org', '--kind', 'automation', '--name', 'Bad', '--expires', '2099-01-01', '--action', 'tokens.manage', '--stdout'])).toBe(1)

    expect(await run(['--email', 'nobody@example.org', '--kind', 'build', '--name', 'X', '--stdout'])).toBe(1)
    expect(err.at(-1)).toBe('No team member has the email nobody@example.org')
  })

  it('loads the plugins first, so an automation token can hold a plugin\'s actions', async () => {
    await member('admin', 'admin@example.org')
    const shop = defineModule({ name: 'token-shop', version: '1.0.0', description: 'A shop for the token test', permissions: { actions: { 'token-shop.orders.read': [] } } })
    const seed = ['--email', 'admin@example.org', '--kind', 'automation', '--name', 'Seed', '--expires', '2099-01-01', '--action', 'token-shop.orders.read', '--stdout']
    expect(await run(seed)).toBe(1)
    expect(err.join('\n')).toMatch(/Not allowed for an automation token: token-shop\.orders\.read/)

    plugins = async () => {
      await loadModules([shop], { db: test.db, migrate: false })
      return { leftOut: [] }
    }
    expect(await run(seed)).toBe(0)
    const [token] = await test.owner.select().from(apiTokens).where(eq(apiTokens.kind, 'automation'))
    expect(token).toMatchObject({ actions: ['token-shop.orders.read'] })

    // A module that could not be loaded is named.
    plugins = async () => ({ leftOut: ['website'] })
    await run(['--email', 'admin@example.org', '--kind', 'build', '--name', 'Site', '--stdout'])
    expect(err.at(-1)).toMatch(/^Not loaded: website/)
  })
})
