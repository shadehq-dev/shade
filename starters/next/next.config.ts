import type { NextConfig } from 'next'

const config: NextConfig = {
  // SHADE's packages ship their TypeScript source: Next compiles them.
  transpilePackages: ['@shadestack/next', '@shadestack/client', '@shadestack/core', '@shadestack/render', '@shadestack/tree', '@shadestack/interactions', '@shadestack/styles', '@shadestack/expressions', '@shadestack/a11y', '@shadestack/svg']
}

export default config
