import { describe, expect, it } from 'vitest'
import { attachmentHeaders } from '../../src/http/download.ts'

describe('attachmentHeaders (review API 18)', () => {
  it('names the file safely in the header, with its full name in filename*, and never caches it', () => {
    expect(attachmentHeaders('submissions.csv')).toEqual({ 'content-disposition': 'attachment; filename="submissions.csv"; filename*=UTF-8\'\'submissions.csv', 'cache-control': 'no-store' })
    const odd = attachmentHeaders('a"b;\r\nc é.json')['content-disposition']!
    expect(odd).toBe('attachment; filename="a_b___c__.json"; filename*=UTF-8\'\'a%22b%3B%0D%0Ac%20%C3%A9.json')
    expect(odd).not.toMatch(/[\r\n]/)
  })
})
