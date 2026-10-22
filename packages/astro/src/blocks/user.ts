/**
 * Where a site's server asks who the visitor is. The user API is served by the API's public role
 * (`SHADE_USER_URL`); `SHADE_API_URL` may be the admin role, which doesn't serve it (split deployment, decision
 * 0006). Without SHADE_USER_URL both roles are one server.
 */
export function userSessionUrl(env: { SHADE_API_URL: string, SHADE_USER_URL?: string }): string {
  return `${(env.SHADE_USER_URL || env.SHADE_API_URL).replace(/\/+$/, '')}/api/v1/user/auth/get-session`
}
