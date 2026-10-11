import { validateModule } from '@shadecms/shade/modules'
import { describe, expect, it } from 'vitest'
import contactForm from './index'

describe('contact-form manifest', () => {
  it('passes the loader checks (the reference module)', () => {
    expect(() => validateModule(contactForm)).not.toThrow()
  })
})
