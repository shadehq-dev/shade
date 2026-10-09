import { validateModule } from '@shadecms/shade/modules'
import { describe, expect, it } from 'vitest'
import commerce from './index'

describe('commerce manifest', () => {
  it('passes the loader checks ', () => {
    expect(() => validateModule(commerce)).not.toThrow()
  })
})
