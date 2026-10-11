import { validatePlugin } from '../../platform/plugins'
import { describe, expect, it } from 'vitest'
import contactForm from './plugin'

describe('contact-form manifest', () => {
  it('passes the loader checks (the reference plugin)', () => {
    expect(() => validatePlugin(contactForm)).not.toThrow()
  })
})
