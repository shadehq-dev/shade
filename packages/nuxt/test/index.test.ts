import { describe, expectTypeOf, it } from 'vitest'
import { findPage, shadeFromEnv } from '../src/index.ts'

/** The site client from the environment, with the collection types `shade-types` writes (KA17b). */
describe('shadeFromEnv', () => {
  interface ShadeCollections {
    'team-members': { name: string }
  }

  it('passes the collection types through to the site client, which still finds pages', () => {
    const shade = shadeFromEnv<ShadeCollections>({ SHADE_API_URL: 'https://admin.example.com', SHADE_API_TOKEN: 'token' })
    expectTypeOf(shade.collection('team-members').get).returns.resolves.toHaveProperty('data').toEqualTypeOf<{ name: string }>()
    expectTypeOf(findPage).toBeCallableWith(shade, ['about'])
  })
})
