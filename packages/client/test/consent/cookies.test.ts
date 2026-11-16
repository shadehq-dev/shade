import { describe, expect, it } from 'vitest'
import { cookiesToExpire, expiringAssignments } from '../../src/consent/cookies.ts'

describe('the cookies withdrawn consent expires (decision 0018 point 6)', () => {
  const page = 'shade_vid=1; vid_a=2; vid_b=3; other=4; session=5'

  it('takes the site\'s own declared cookies by exact name or prefix, and never an outside party\'s', () => {
    expect(cookiesToExpire([{ name: 'shade_vid', firstParty: true }, { name: 'vid_*', firstParty: true }], page)).toEqual(['shade_vid', 'vid_a', 'vid_b'])
    expect(cookiesToExpire([{ name: 'vid_*', firstParty: false }], page)).toEqual([])
    expect(cookiesToExpire([{ name: 'missing', firstParty: true }], page)).toEqual([])
    expect(cookiesToExpire([{ name: 'vid', firstParty: true }], page)).toEqual([])
  })

  it('expires a cookie on the host and each of its parent domains, never on a bare top-level name', () => {
    expect(expiringAssignments('vid_a', 'shop.example.org')).toEqual([
      'vid_a=; Max-Age=0; path=/',
      'vid_a=; Max-Age=0; path=/; domain=shop.example.org',
      'vid_a=; Max-Age=0; path=/; domain=example.org'
    ])
    expect(expiringAssignments('vid_a', 'localhost')).toEqual(['vid_a=; Max-Age=0; path=/'])
  })
})
