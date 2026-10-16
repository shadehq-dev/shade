/**
 * The site's environment (the `shade()` integration's `env.schema`, src/integration.ts), for the block components the site compiles
 * (personal blocks call the API from their server island). Declared here so the package type-checks on its own.
 */
declare module 'astro:env/server' {
  export const SHADE_API_URL: string
  export const SHADE_VISITOR_URL: string
  export const SHADE_API_TOKEN: string
}
