import type * as z from 'zod'
import { inReadOnlyTransaction, moduleReaderContext, type ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { PUBLISHED_ONLY } from '../../../content/preview/server/index.ts'

/*
 * The read API's manifest part for modules (decision 0012): a module adds read models under its own prefix,
 * `/api/v1/content/<module>`, served like core's own (a read or build token, the same body limit, CORS and caching),
 * and parts of the site data (`GET /api/v1/content/site`). The prefix follows from the module's name, for every module
 * alike, so core knows no module's paths and two modules never meet (the website module's pages are at
 * `/api/v1/content/<its name>/pages`).
 *
 * A read model acts as the module's reader (`moduleReader`): the module's own actor, reading only, so it reads what the
 * manifest's `uses` lists and nothing else (no other module's collections, no writes), whoever's token called it. It
 * runs in a read-only transaction (`runAsReader`), so not even SQL of its own on `ctx.db` writes.
 */

/** What a read model gets of the request. Untrusted input: parse it with a schema. */
export interface ModuleReadRequest {
  params: Record<string, string>
  query: Record<string, string | string[]>
}

/** One read model: `GET /api/v1/content/<module><path>`. */
export interface ModuleReadRoute {
  /**
   * The path under the module's prefix, `/api/v1/content/<module>`: `/pages`, `/pages/by-slug`, `/theme.css`, with
   * `:name` segments. Core adds the prefix: a module never serves outside it.
   */
  path: string
  /** What it gives, for the OpenAPI document. */
  summary: string
  /** The query's fields, for the OpenAPI document; the handler still parses. */
  query?: z.ZodObject
  /**
   * Reads and answers: JSON, or a `Response` of its own (`text/css`, `text/plain`, `application/xml` or JSON), which is
   * sent with `cache-control: no-store` and `x-content-type-options: nosniff`. Runs as the module's reader.
   */
  handler: (ctx: ServiceContext, request: ModuleReadRequest) => Promise<unknown>
}

/** A module's part of the read API (the manifest's `read`). */
export interface ModuleRead {
  routes?: ModuleReadRoute[]
  /**
   * The keys it adds to the site data, and how it reads them in a language (`locale`: one of the site's public
   * languages, the default one included). Only the declared keys are taken; none may be one of core's
   * (`CORE_SITE_KEYS`) or another module's.
   */
  site?: {
    keys: readonly string[]
    read: (ctx: ServiceContext, locale: string) => Promise<Record<string, unknown>>
  }
}

/** Core's own read routes, by their first segment: a module with this name may add no read models. */
export const CORE_READ_SEGMENTS: ReadonlySet<string> = new Set(['site', 'media', 'data', 'collections', 'module-sites', 'openapi.json'])

/** The keys of the site data that are core's own. */
export const CORE_SITE_KEYS: ReadonlySet<string> = new Set(['locale', 'settings', 'modules', 'consent', 'contentSources', 'visitorAccounts'])

/** The content types a read model's own `Response` may have. */
export const READ_CONTENT_TYPES: readonly string[] = ['text/css', 'text/plain', 'application/json', 'application/xml']

const routes = new Map<string, { plugin: string, route: ModuleReadRoute }>()
const sites = new Map<string, NonNullable<ModuleRead['site']>>()

/** Where a module's read model is served, under `/api/v1/content`: its prefix and the route's path, `/<module>/pages`. */
export const moduleReadPath = (plugin: string, path: string): string => `/${plugin}${path}`

/** Adds a module's read models (under its prefix) and site parts (the `read` feature part). */
export function registerModuleRead(plugin: string, read: ModuleRead): void {
  for (const route of read.routes ?? []) routes.set(moduleReadPath(plugin, route.path), { plugin, route })
  if (read.site) sites.set(plugin, read.site)
}

/** Forgets every module's read models and site parts (the feature part's reset). */
export function clearModuleReads(): void {
  routes.clear()
  sites.clear()
}

/** Every registered read model with its module, for the OpenAPI document (whether on or off). */
export function moduleReadRoutes(): { plugin: string, route: ModuleReadRoute }[] {
  return [...routes.values()]
}

/**
 * The read model for a GET of `path` (under `/api/v1/content`), with its `:name` values: the first segment names the
 * module, the rest is matched against that module's routes only. Null when none matches or its module is off.
 */
export function matchModuleRead(path: string): { plugin: string, route: ModuleReadRoute, params: Record<string, string> } | null {
  const [prefix, ...wanted] = path.split('/').filter(Boolean)
  for (const entry of routes.values()) {
    const parts = entry.route.path.split('/').filter(Boolean)
    if (entry.plugin !== prefix || parts.length !== wanted.length || !isInstalledModuleOn(entry.plugin)) continue
    const params: Record<string, string> = {}
    const matches = parts.every((part, index) => {
      const segment = wanted[index]!
      if (!part.startsWith(':')) return part === segment
      let value: string
      try {
        value = decodeURIComponent(segment)
      } catch {
        return false
      }
      if (value === '.' || value === '..') return false
      params[part.slice(1)] = value
      return true
    })
    if (matches) return { ...entry, params }
  }
  return null
}

/**
 * The context a read model of `plugin` runs with: the caller's (a read or build token, which must hold `content.read`),
 * acting as the module's reader, recorded as made for the module.
 */
export function readContext(ctx: ServiceContext, plugin: string): ServiceContext {
  assertCan(ctx.actor, 'content.read')
  return moduleReaderContext(ctx, plugin)
}

/**
 * Runs `read` of `plugin` as its reader (`readContext`), in a read-only transaction (`BEGIN READ ONLY`, a read-only
 * savepoint inside the request's): `ctx.db` is that transaction, so a read model or site part writes nothing, through
 * the services or with SQL of its own made by mistake. The handle's settings go before the read model's first
 * statement: Postgres takes the read-write mode only before a transaction's first query, so a read model's own
 * `SET TRANSACTION READ WRITE` fails instead of turning writes back on. Being read-only, it takes the request's read of
 * the site settings. A `Response` it gives is read after the transaction ends: give its body as a string or bytes,
 * never a stream that still reads the database.
 */
export async function runAsReader<T>(ctx: ServiceContext, plugin: string, read: (reader: ServiceContext) => Promise<T>, options: { publishedOnly?: boolean } = {}): Promise<T> {
  const reader = readContext(ctx, plugin)
  return inReadOnlyTransaction(reader, inTx => read(options.publishedOnly ? Object.create(inTx, { [PUBLISHED_ONLY]: { value: true } }) as ServiceContext : inTx))
}

/**
 * The modules' parts of the site data in `locale`: each module that is on, its declared keys only, as its reader (in a
 * read-only transaction). A module's error reaches the caller: the site's build should fail rather than build without
 * its navigation.
 */
export async function moduleSiteParts(ctx: ServiceContext, locale: string): Promise<Record<string, unknown>> {
  const parts: Record<string, unknown> = {}
  for (const [plugin, site] of sites) {
    if (!isInstalledModuleOn(plugin)) continue
    const given = await runAsReader(ctx, plugin, reader => site.read(reader, locale))
    for (const key of site.keys) if (Object.hasOwn(given, key)) parts[key] = given[key]
  }
  return parts
}
