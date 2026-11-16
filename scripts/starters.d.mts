/** The stand-in values a starter's build reads. */
export const BUILD_ENV: { SHADE_API_URL: string, SHADE_API_TOKEN: string, SITE_URL: string }
/** A starter's package.json, as far as the check reads it. */
export interface StarterManifest { name: string, scripts?: Record<string, string> }
/** Each starter's folder name and package.json, by folder name. */
export function starters(repo?: string): { name: string, manifest: StarterManifest }[]
/** pnpm's commands for a starter: its typecheck and its tests when it has them, then its build. */
export function commandsOf(manifest: StarterManifest): string[][]
