import { defineEnvVars } from '@sveltejs/kit/env'

/** Optional: unset is fine. */
const optional = (value: string | undefined) => value || undefined

/**
 * The site's environment, read when the server starts (`$app/env/private`, on the server only): SHADE's address and a
 * read token; for pages made in SHADE also the preview's policy (README: "Pages made in SHADE").
 */
export const variables = defineEnvVars({
  SHADE_API_URL: {},
  SHADE_API_TOKEN: {},
  SHADE_ACCOUNT_URL: { schema: optional },
  SHADE_MEDIA_BASE_URL: { schema: optional }
})
