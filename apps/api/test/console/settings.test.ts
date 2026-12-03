import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { createVault, getEmailSettings, updateEmailSettings } from '@shadestack/core/services'
import { auditLog } from '@shadestack/core/testing'
import { parseSettingsArgs, runSettings, type SettingsDeps } from '../../src/console/settings.ts'
import { consoleContext } from '../../src/console/context.ts'

const SMTP = ['email', 'smtp', '--host', 'localhost', '--port', '1025', '--from-name', 'Voorbeeld', '--from-address', 'hello@example.org']

describe('parseSettingsArgs', () => {
  it('reads the SMTP settings', () => {
    expect(parseSettingsArgs([...SMTP, '--username', 'mailer', '--secure', '--password-stdin'])).toEqual({
      input: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'hello@example.org', smtp: { host: 'localhost', port: 1025, secure: true, username: 'mailer' } },
      passwordStdin: true
    })
  })

  it.each([
    [['plugins', 'enable', 'website'], /usage/],
    [['email', 'smtp', '--host', 'localhost'], /required/],
    [[...SMTP.slice(0, 4), '--port', 'abc', ...SMTP.slice(6)], /--port is a number/],
    [[...SMTP, '--password', 'visible-in-history'], /usage/]
  ])('refuses %j', (argv, message) => {
    expect(() => parseSettingsArgs(argv)).toThrow(message)
  })
})

describe('the settings command', () => {
  let test: TestDatabase
  const out: string[] = []
  const err: string[] = []
  const vault = createVault('a secret of at least thirty-two characters', 'shade:plugin-settings')
  const ctx = () => consoleContext(test.db, 'settings', undefined, { vault })
  beforeEach(async () => {
    test = await createTestDatabase()
    out.length = 0
    err.length = 0
  })
  afterEach(() => test.drop())
  const deps = (password = 'mail password'): SettingsDeps => ({
    password: async () => password,
    save: input => updateEmailSettings(ctx(), input),
    out: line => void out.push(line),
    err: line => void err.push(line)
  })

  it('saves SMTP with its password sealed, readable by the API, audited without the value', async () => {
    expect(await runSettings([...SMTP, '--username', 'mailer', '--password-stdin'], deps())).toBe(0)
    expect(out).toEqual(['Saved the email settings: SMTP through localhost:1025.'])
    const view = await getEmailSettings(ctx())
    expect(view).toMatchObject({ configured: true, secrets: { smtpPassword: true }, settings: { smtp: { host: 'localhost', port: 1025, secure: false, username: 'mailer' } } })
    const [audit] = await test.owner.select().from(auditLog).where(eq(auditLog.action, 'settings.update'))
    expect(audit).toMatchObject({ via: 'cli', summary: 'Updated the email settings (smtp)' })
    expect(JSON.stringify(audit)).not.toContain('mail password')

    // Saved again without --password-stdin: the stored password is kept.
    expect(await runSettings([...SMTP, '--port', '2525'], deps())).toBe(0)
    expect(await getEmailSettings(ctx())).toMatchObject({ configured: true, secrets: { smtpPassword: true }, settings: { smtp: { port: 2525 } } })
  })

  it('refuses what the API refuses', async () => {
    expect(await runSettings([...SMTP.slice(0, 8), '--from-address', 'not an address'], deps())).toBe(1)
    expect(err.join('\n')).toMatch(/VALIDATION/)
    expect(await runSettings([...SMTP, '--password-stdin'], deps(''))).toBe(1)
    expect(err.at(-1)).toBe('The password is empty')
  })
})
