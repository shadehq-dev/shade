import { pgTable, text } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { markSecret } from '@shadestack/core/db'
import { runSchema, secretColumnsOf, type SchemaDeps } from '../../src/console/schema.ts'

const shopCarts = pgTable('shop_carts', { id: text('id'), payToken: text('pay_token'), note: text('note') })
markSecret(shopCarts, ['payToken'])
const shopNotes = pgTable('shop_notes', { id: text('id') })
const shop = { name: 'shop', db: { tables: { shopCarts, shopNotes }, migrationsFolder: 'migrations' } }

describe('the secret columns', () => {
  it('are core\'s and those the plugins\' tables mark, sorted, each plugin\'s named', () => {
    expect(secretColumnsOf([shop, { name: 'plain', db: undefined }], [{ table: 'team_sessions', column: 'token' }, { table: 'api_tokens', column: 'token_hash' }])).toEqual([
      { table: 'api_tokens', column: 'token_hash' },
      { table: 'shop_carts', column: 'pay_token', plugin: 'shop' },
      { table: 'team_sessions', column: 'token' }
    ])
  })

  it('hold core\'s own by default', () => {
    expect(secretColumnsOf([])).toContainEqual({ table: 'team_credentials', column: 'password' })
  })
})

describe('the schema command', () => {
  const run = async (argv: string[], plugins: Awaited<ReturnType<SchemaDeps['plugins']>> = { loaded: [shop], leftOut: [] }) => {
    const out: string[] = []
    const err: string[] = []
    let loaded = false
    const code = await runSchema(argv, {
      plugins: async () => {
        loaded = true
        return plugins
      },
      out: line => void out.push(line),
      err: line => void err.push(line)
    })
    return { code, out, err, loaded }
  }

  it('prints one JSON object with --json', async () => {
    const { code, out } = await run(['--secrets', '--json'])
    expect(code).toBe(0)
    expect(out).toHaveLength(1)
    const { secrets } = JSON.parse(out[0]!) as { secrets: { table: string, column: string, plugin?: string }[] }
    expect(secrets).toContainEqual({ table: 'shop_carts', column: 'pay_token', plugin: 'shop' })
    expect(secrets).toContainEqual({ table: 'api_tokens', column: 'token_hash' })
  })

  it('prints table.column lines without --json', async () => {
    expect((await run(['--secrets'])).out).toContain('shop_carts.pay_token')
  })

  it('fails while a plugin could not be loaded: its columns are not known', async () => {
    const { code, out, err } = await run(['--secrets', '--json'], { loaded: [], leftOut: ['shop'] })
    expect(code).toBe(1)
    expect(out).toEqual([])
    expect(err[0]).toMatch(/^Not loaded: shop/)
  })

  it('asks what to list, before loading anything', async () => {
    for (const argv of [[], ['--json'], ['--secrets', '--tables']]) {
      const { code, err, loaded } = await run(argv)
      expect(code).toBe(1)
      expect(loaded).toBe(false)
      expect(err[0]).toMatch(/usage: schema --secrets/)
    }
  })
})
