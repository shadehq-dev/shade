import { describe, expect, it } from 'vitest'
import { buildHookProblem, FrontendInput } from '../../../../../modules/delivery/content-delivery/shared/frontends.ts'

/*
 * The build hook's rule (decision 0016): strictly https. One function, `buildHookProblem` (`modules/delivery/content-delivery/shared/build-hooks.ts`),
 * for the admin's form, this input schema and `postWebhook`.
 */

const HTTPS = 'A build hook must start with https://'
const hook = (buildHookUrl: string | null) => FrontendInput.safeParse({ name: 'App', address: 'https://app.example.com', buildHookUrl })
const refusal = (buildHookUrl: string) => {
  const result = hook(buildHookUrl)
  return result.success ? null : result.error.issues.map(issue => issue.message)
}

describe('FrontendInput: the build hook', () => {
  it('refuses a public http:// address', () => {
    for (const url of ['http://deploy.example.com/hook', 'http://deploy.example.com/', 'http://203.0.113.10/api/v1/deploy?uuid=1']) {
      expect(refusal(url), url).toEqual([HTTPS])
      expect(buildHookProblem(url), url).toBe('https')
    }
  })

  it('accepts an https:// address with any path, and no build hook', () => {
    for (const url of ['https://deploy.example.com/hook', 'https://deploy.example.com/api/v1/deploy?uuid=1&token=abc', 'https://deploy.example.com:8443/rebuild']) {
      expect(hook(url).success, url).toBe(true)
      expect(buildHookProblem(url), url).toBeNull()
    }
    expect(hook(null).success).toBe(true)
  })

  it('refuses an internal http:// address, the site runner\'s http://…/rebuild included', () => {
    for (const url of ['http://shade-site:8081/rebuild?token=abc', 'http://10.0.0.5:8081/rebuild', 'http://shade-site:8081/', 'http://shade-site:8081/health', 'http://10.0.0.5/deploy', 'http://169.254.169.254/latest/meta-data']) {
      expect(refusal(url), url).toEqual([HTTPS])
      expect(buildHookProblem(url), url).toBe('https')
    }
  })

  it('refuses other schemes and user names in the address, and keeps the mask sent back for the stored address', () => {
    expect(refusal('ftp://deploy.example.com/hook')).not.toBeNull()
    expect(refusal('https://user:secret@deploy.example.com/hook')).toEqual(['Use an address such as https://www.example.com'])
    expect(hook('http://deploy.example.com/••••••••').success).toBe(true)
  })
})
