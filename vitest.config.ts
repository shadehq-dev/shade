import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'modules/*/src/**/*.test.ts', 'apps/api/src/**/*.test.ts', 'apps/api/scripts/**/*.test.ts'],
    environment: 'node'
  }
})
