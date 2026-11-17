import type { PurgeDriverName } from '../../shared/purge-targets.ts'
import { cloudflare } from './cloudflare.ts'
import { fastly } from './fastly.ts'
import { netlify } from './netlify.ts'
import type { PurgeDriver } from './send.ts'
import { webhook } from './webhook.ts'

/*
 * The purge drivers in core (decision 0017 point 11.5), as email and payments have theirs: Cloudflare and the purge
 * webhook first (Dimitri, 14 November 2026), Fastly and Netlify before the first release (Dimitri, 15 November 2026).
 */
export const PURGE_DRIVERS: Readonly<Record<PurgeDriverName, PurgeDriver>> = { cloudflare, fastly, netlify, webhook }

export type { PurgeCredentials, PurgeDriver, PurgeRequest, PurgeResult } from './send.ts'
