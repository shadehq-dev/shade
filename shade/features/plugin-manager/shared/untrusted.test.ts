import { describe, expect, it } from 'vitest'
import { SandboxPackageFile } from './untrusted'

const file = (hosts: string[]) => ({ format: 1, name: 'weather', version: '1.0.0', description: 'Weather', capabilities: ['network:request'], network: { hosts }, code: 'export default {}' })

describe('a plugin\'s network hosts', () => {
  it('may be public host names', () => {
    expect(SandboxPackageFile.safeParse(file(['api.open-meteo.com'])).error?.issues.filter(issue => issue.path[0] === 'network')).toBeUndefined()
  })

  it('may not be IP addresses or names of the local network', () => {
    for (const host of ['169.254.169.254', '10.0.0.5', 'printer.local', 'db.internal', 'router.home.arpa']) {
      const issues = SandboxPackageFile.safeParse(file([host])).error?.issues ?? []
      expect(issues.some(issue => issue.path[0] === 'network'), host).toBe(true)
    }
  })
})
