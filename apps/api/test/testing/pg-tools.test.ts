import { describe, expect, it } from 'vitest'
import { chooseTools, clientMajor, serverMajor } from './pg-tools.ts'

describe('reading versions', () => {
  it.each([
    ['pg_dump (PostgreSQL) 18.6', 18],
    ['pg_dump (PostgreSQL) 16.4 (Ubuntu 16.4-1.pgdg22.04+1)', 16],
    ['pg_dump (PostgreSQL) 18beta1', 18],
    ['pg_dump (PostgreSQL) 9.6.24', 9],
    ['pg_restore (PostgreSQL) 17.2 (Debian 17.2-1.pgdg120+1)\n', 17]
  ])('takes the major of %s', (output, major) => {
    expect(clientMajor(output)).toBe(major)
  })

  it('reads nothing from output without a version', () => {
    expect(clientMajor('')).toBeNull()
    expect(clientMajor('command not found')).toBeNull()
  })

  it('takes the major of a server_version_num', () => {
    expect(serverMajor('180006')).toBe(18)
    expect(serverMajor(160004)).toBe(16)
    expect(serverMajor('90624')).toBe(9)
  })
})

describe('choosing the tools', () => {
  it('uses the local ones when their major is the server\'s or newer', () => {
    expect(chooseTools({ local: 18, container: 18, server: 18 })).toBe('local')
    expect(chooseTools({ local: 19, container: null, server: 18 })).toBe('local')
  })

  it('uses the container\'s when the local ones are older, or missing', () => {
    expect(chooseTools({ local: 16, container: 18, server: 18 })).toBe('container')
    expect(chooseTools({ local: null, container: 18, server: 18 })).toBe('container')
  })

  it('uses neither when there is no tool as new as the server', () => {
    expect(chooseTools({ local: 16, container: null, server: 18 })).toBeNull()
    expect(chooseTools({ local: 16, container: 17, server: 18 })).toBeNull()
    expect(chooseTools({ local: null, container: null, server: 18 })).toBeNull()
  })
})
