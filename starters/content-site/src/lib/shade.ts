import { SHADE_API_TOKEN, SHADE_API_URL } from 'astro:env/server'
import { createShadeClient } from '@shadestack/client'
import { readCache } from './cache.ts'

/** SHADE's read client (`/api/v1/content`) with the site's read token, on the server only. */
export const shade = createShadeClient({ baseUrl: SHADE_API_URL, token: SHADE_API_TOKEN })

/** The site's kept reads: five minutes, or until a publish (`/shade-rebuild`); none under `astro dev`. */
const reads = readCache(import.meta.env.DEV ? 0 : 5 * 60_000)

/** A read of SHADE, kept per key. */
export const cached = <T>(key: string, load: () => Promise<T>): Promise<T> => reads.read(key, load)

/** Forgets every kept read: SHADE's build hook calls this after a publish (`/shade-rebuild`). */
export const forgetReads = (): void => reads.forget()
