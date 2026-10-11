/**
 * The address ranges of our own network: the proxies in front of the API (Coolify's Traefik, the site's Caddy) live
 * here. A visitor's IP is read from the right of `X-Forwarded-For`, past these (Better Auth's `trustedProxies`, and
 * `clientIp` in apps/admin/server/app/http/client-ip.ts, which keeps the same list).
 */
export const INTERNAL_NETWORKS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10'
] as const
