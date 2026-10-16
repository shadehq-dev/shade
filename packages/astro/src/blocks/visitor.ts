/**
 * Where a site's server asks who the visitor is. The visitor routes are served by the API's public role
 * (`SHADE_VISITOR_URL`); `SHADE_API_URL` may be the admin role, which doesn't serve them (split deployment, decision
 * 0016). Without a visitor address both roles are one server.
 */
export function visitorSessionUrl(env: { SHADE_API_URL: string, SHADE_VISITOR_URL?: string }): string {
  return `${(env.SHADE_VISITOR_URL || env.SHADE_API_URL).replace(/\/+$/, '')}/api/v1/visitor/auth/get-session`
}
