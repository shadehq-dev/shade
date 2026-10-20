import { sql } from 'drizzle-orm'
import type * as z from 'zod'
import { pluginReader } from '../../../platform/actor'
import { asPlugin, type ServiceContext } from '../../../platform/context'
import { assertCan } from '../../../platform/permissions'
import { isPluginOn } from '../../../platform/plugins/switch'

/*
 * The read API's slot for plugins (decision 0059): a plugin adds read models under `/api/v1/content`, served like
 * core's own (a read or build token, the same body limit, CORS and caching), and parts of the site data
 * (`GET /api/v1/content/site`). The website plugin serves its pages, layout, theme and redirects this way, at the
 * addresses SHADE's site and the framework packages read.
 *
 * A read model acts as the plugin's reader (`pluginReader`): the plugin's own actor, reading only, so it reads what the
 * manifest's `uses` lists and nothing else (no other plugin's collections, no writes), whoever's token called it. It
 * runs in a read-only transaction (`runAsReader`), so not even SQL of its own on `ctx.db` writes.
 */

/** What a read model gets of the request. Untrusted input: parse it with a schema. */
export interface PluginReadRequest {
  params: Record<string, string>
  query: Record<string, string | string[]>
}

/** One read model: `GET /api/v1/content<path>`. */
export interface PluginReadRoute {
  /**
   * The path under `/api/v1/content`: `/pages`, `/pages/by-slug`, `/theme.css`, with `:name` segments. Its first
   * segment is the plugin's own: neither one of core's read routes (`site`, `blocks`, `media`, `data`, `collections`,
   * `plugin-sites`) nor another plugin's.
   */
  path: string
  /** What it gives, for the OpenAPI document. */
  summary: string
  /** The query's fields, for the OpenAPI document; the handler still parses. */
  query?: z.ZodObject
  /**
   * Reads and answers: JSON, or a `Response` of its own (`text/css`, `text/plain`, `application/xml` or JSON), which is
   * sent with `cache-control: no-store` and `x-content-type-options: nosniff`. Runs as the plugin's reader.
   */
  handler: (ctx: ServiceContext, request: PluginReadRequest) => Promise<unknown>
}

/** A plugin's part of the read API (the manifest's `read`). */
export interface PluginRead {
  routes?: PluginReadRoute[]
  /**
   * The keys it adds to the site data, and how it reads them in a language (`locale`: one of the site's public
   * languages, the default one included). Only the declared keys are taken; none may be one of core's
   * (`CORE_SITE_KEYS`) or another plugin's.
   */
  site?: {
    keys: readonly string[]
    read: (ctx: ServiceContext, locale: string) => Promise<Record<string, unknown>>
  }
}

/** Core's own read routes, by their first segment: no plugin may take one. */
export const CORE_READ_SEGMENTS: ReadonlySet<string> = new Set(['site', 'blocks', 'media', 'data', 'collections', 'plugin-sites', 'openapi.json'])

/** The keys of the site data that are core's own. */
export const CORE_SITE_KEYS: ReadonlySet<string> = new Set(['locale', 'settings', 'plugins', 'consent', 'contentSources', 'visitorAccounts', 'blockTemplates'])

/** The content types a read model's own `Response` may have. */
export const READ_CONTENT_TYPES: readonly string[] = ['text/css', 'text/plain', 'application/json', 'application/xml']

const routes = new Map<string, { plugin: string, route: PluginReadRoute }>()
const sites = new Map<string, NonNullable<PluginRead['site']>>()

/** The first segment of a read path: `/pages/by-slug` → `pages`. */
export const readSegment = (path: string): string => path.split('/').filter(Boolean)[0] ?? ''

/** Adds a plugin's read models and site parts (the `read` slot). */
export function registerPluginRead(plugin: string, read: PluginRead): void {
  for (const route of read.routes ?? []) routes.set(route.path, { plugin, route })
  if (read.site) sites.set(plugin, read.site)
}

/** Forgets every plugin's read models and site parts (the slot's reset). */
export function clearPluginReads(): void {
  routes.clear()
  sites.clear()
}

/** The plugin that claimed a first segment, if any. */
export function readSegmentOwner(segment: string): string | undefined {
  for (const { plugin, route } of routes.values()) if (readSegment(route.path) === segment) return plugin
  return undefined
}

/** Every registered read model with its plugin, for the OpenAPI document (whether on or off). */
export function pluginReadRoutes(): { plugin: string, route: PluginReadRoute }[] {
  return [...routes.values()]
}

/** The read model for a GET of `path` (under `/api/v1/content`), with its `:name` values; null when none matches or its plugin is off. */
export function matchPluginRead(path: string): { plugin: string, route: PluginReadRoute, params: Record<string, string> } | null {
  const wanted = path.split('/').filter(Boolean)
  for (const entry of routes.values()) {
    const parts = entry.route.path.split('/').filter(Boolean)
    if (parts.length !== wanted.length || !isPluginOn(entry.plugin)) continue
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
 * The context a read model of `plugin` runs with: the caller's (a read or build token, which must hold `site.read`),
 * acting as the plugin's reader, recorded as made for the plugin.
 */
export function readContext(ctx: ServiceContext, plugin: string): ServiceContext {
  assertCan(ctx.actor, 'site.read')
  return asPlugin(Object.create(ctx, { actor: { value: pluginReader(plugin), enumerable: true } }) as ServiceContext, plugin)
}

/**
 * Runs `read` of `plugin` as its reader (`readContext`), in a read-only transaction (`SET TRANSACTION READ ONLY`):
 * `ctx.db` is that transaction, so a read model or site part writes nothing, through the services or with SQL of its
 * own made by mistake. A statement runs right after (`select 1`): Postgres takes the read-write mode only before a
 * transaction's first query, so a read model's own `SET TRANSACTION READ WRITE` fails instead of turning writes back
 * on. A `Response` it gives is read after the transaction ends: give its body as a string or bytes, never a stream
 * that still reads the database.
 */
export async function runAsReader<T>(ctx: ServiceContext, plugin: string, read: (reader: ServiceContext) => Promise<T>): Promise<T> {
  const reader = readContext(ctx, plugin)
  return reader.db.transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`)
    await tx.execute(sql`select 1`)
    return read(Object.create(reader, { db: { value: tx, enumerable: true } }) as ServiceContext)
  })
}

/**
 * The plugins' parts of the site data in `locale`: each plugin that is on, its declared keys only, as its reader (in a
 * read-only transaction). A plugin's error reaches the caller: the site's build should fail rather than build without
 * its navigation.
 */
export async function pluginSiteParts(ctx: ServiceContext, locale: string): Promise<Record<string, unknown>> {
  const parts: Record<string, unknown> = {}
  for (const [plugin, site] of sites) {
    if (!isPluginOn(plugin)) continue
    const given = await runAsReader(ctx, plugin, reader => site.read(reader, locale))
    for (const key of site.keys) if (Object.hasOwn(given, key)) parts[key] = given[key]
  }
  return parts
}
