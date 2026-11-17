import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { holdsPassword, parseCount } from '../../src/lib/stock.ts'

describe('parseCount', () => {
  it('takes a whole number from 0, and nothing else', () => {
    assert.equal(parseCount('0'), 0)
    assert.equal(parseCount(' 12 '), 12)
    assert.equal(parseCount('2147483647'), 2_147_483_647)
    for (const value of ['', '-1', '1.5', '1e3', 'ten', '2147483648', null]) assert.equal(parseCount(value), null, String(value))
  })
})

describe('holdsPassword', () => {
  const basic = (credentials: string) => `Basic ${Buffer.from(credentials).toString('base64')}`

  it('accepts the password with any user name', () => {
    assert.equal(holdsPassword(basic('anna:s3cret'), 's3cret'), true)
    assert.equal(holdsPassword(basic(':s3cret'), 's3cret'), true)
  })

  it('refuses a wrong or missing password, another scheme, and a tool without one', () => {
    assert.equal(holdsPassword(basic('anna:wrong'), 's3cret'), false)
    assert.equal(holdsPassword(basic('anna'), 's3cret'), false)
    assert.equal(holdsPassword(null, 's3cret'), false)
    assert.equal(holdsPassword('Bearer s3cret', 's3cret'), false)
    assert.equal(holdsPassword(basic('anna:'), ''), false)
  })
})
