import { sql, type SQL } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { isModuleOn } from '../../../kernel/module-switch.ts'
import { assertCan, can } from '../../../kernel/permissions.ts'
import { parseInput, serviceUnavailable } from '../../../kernel/errors.ts'
import type { Action } from '../../../kernel/actions.ts'
import { listCollections } from '../../../modules/content/entries/shared/index.ts'
import { registerEntrySearch, type EntrySearchRequest } from '../../../modules/content/entries/server/index.ts'
import { publicLanguage, readLanguages } from '../../../modules/settings/settings/server/index.ts'
import { ENTRY_SEARCH_LIMIT, EntrySearchQuery, SEARCH_MAX_REACH, SearchInput, type EntrySearchResult, type SearchHighlight, type SearchHit, type SearchResult } from '../shared/index.ts'
import { configSql, normalizeSql } from './language.ts'
import { db, own } from './data.ts'

/*
 * Searching the index (decision 0008 points 12.5 to 12.7). Queries are parsed with `websearch_to_tsquery` (quotes, `or`,
 * `-word`; any text is safe) in the language's configuration, and run under a statement timeout. One word being typed
 * comes newest first; anything else in the order of `ts_rank_cd` over the weighted vector, among the newest
 * `RANKED_MATCHES`, newer first on a tie (`matches`).
 */

/** How long a search may run in the database. */
const SEARCH_TIMEOUT_MS = 3_000
/** The most matches a list takes from the index (the admin's lists and the collection list of the content API). */
const LIST_MATCHES = 500
/**
 * How many of a query's newest matches are ranked. Ranking reads every match's vector, so a common word on a large site
 * ranked thousands before the limit (the performance review of 14 November 2026: 150 to 290 ms at 4,500 posts).
 */
export const RANKED_MATCHES = 2_000

/** The table's name, for SQL written by hand. */
const documents = sql.identifier('search_documents')

/**
 * The matches of a query run under the timeout; a search that takes too long is refused as busy, never left running.
 * Inside a transaction (the content API's read-only request) it is a savepoint, and a setting made in one outlives its
 * release: the timeout is put back as it was afterwards, so the request's later statements run without it.
 */
async function underTimeout<T>(db: DbOrTx, run: (tx: DbOrTx) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      const [was] = await tx.execute<{ before: string }>(sql`select current_setting('statement_timeout') as before`)
      await tx.execute(sql`select set_config('statement_timeout', ${String(SEARCH_TIMEOUT_MS)}, true)`)
      const result = await run(tx)
      if (db instanceof PgTransaction) await tx.execute(sql`select set_config('statement_timeout', ${was!.before}, true)`)
      return result
    })
  } catch (error) {
    // 57014: query_canceled, which the timeout raises. The driver's error may sit under a drizzle wrapper.
    const code = (error as { code?: string, cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code
    if (code === '57014') throw serviceUnavailable()
    throw error
  }
}

/**
 * The query's last word and what comes before it, when the text ends in a word: that word is typed as you go, so it
 * matches as a prefix ("abo" finds "About"). Not when it follows a `-` (a word left out) or sits inside a quote that is still open.
 */
export function splitLastWord(text: string): { rest: string, last: string, or: boolean } | null {
  const found = /[\p{L}\p{N}]+$/u.exec(text)
  if (!found) return null
  let rest = text.slice(0, found.index)
  if (/-$/.test(rest) || (rest.match(/"/g)?.length ?? 0) % 2 === 1) return null
  const or = /(^|\s)or\s*$/i.test(rest)
  if (or) rest = rest.replace(/(^|\s)or\s*$/i, ' ')
  return { rest, last: found[0], or }
}

/**
 * The query as SQL, in the language's configuration: `websearch_to_tsquery` for the text (quotes, `or`, `-word`), and
 * the last word as a prefix through `to_tsquery`, which only ever gets that word, as letters and digits cut out of the text,
 * as a bound parameter, normalised like the index.
 */
export function queryOf(language: string, text: string): SQL {
  const config = configSql(language)
  const split = splitLastWord(text)
  if (!split) return sql`websearch_to_tsquery(${config}, ${normalizeSql(text)})`
  const prefix = sql`coalesce(to_tsquery(${config}, ${normalizeSql(split.last)} || ':*'), ''::tsquery)`
  return sql`(websearch_to_tsquery(${config}, ${normalizeSql(split.rest)}) ${split.or ? sql.raw('||') : sql.raw('&&')} ${prefix})`
}

/** Whether the text is one word being typed, matched as a prefix: every match of it ranks about alike. */
function isOneWord(text: string): boolean {
  const split = splitLastWord(text)
  return !!split && !split.rest.trim()
}

/**
 * The rows of the index that match the query `q.query` (a `q` the statement defines) and `where`, best first, with their
 * `rank`, as a subquery: one word being typed newest first (rank 0); anything else ranked among the newest
 * `RANKED_MATCHES` (decision 0008 point 12.6).
 */
function matches(text: string, where: SQL, limit: number, offset = 0): SQL {
  const matching = sql`select d.* from ${documents} d, q where ${where} and d.vector @@ q.query order by d.entry_at desc, d.entry_id`
  if (isOneWord(text)) return sql`select m.*, 0::real as rank from (${matching} limit ${limit} offset ${offset}) m`
  return sql`
    select m.*, ts_rank_cd(m.vector, q.query) as rank from (${matching} limit ${RANKED_MATCHES}) m, q
    order by rank desc, m.entry_at desc, m.entry_id
    limit ${limit} offset ${offset}`
}

/**
 * The ids of a collection's entries that match, best first. For the entries' lists (`registerEntrySearch`): null while
 * the feature is off, so a list uses its own text filter.
 */
async function matchingIds(db: DbOrTx, request: EntrySearchRequest): Promise<string[] | null> {
  if (!isModuleOn('search')) return null
  const language = request.language ?? (await readLanguages({ db })).default
  const where = sql`d.collection = ${request.collection} and d.kind = ${request.scope} and d.language = ${language}`
  const rows = await underTimeout(db, tx => tx.execute<{ entry_id: string }>(sql`
    with q as (select ${queryOf(language, request.text)} as query)
    select r.entry_id from (${matches(request.text, where, LIST_MATCHES)}) r
    order by r.rank desc, r.entry_at desc, r.entry_id`))
  return rows.map(row => row.entry_id)
}

registerEntrySearch(own(matchingIds))

// The highlights' markers: control characters, which the index never holds (`plain`, text.ts).
const START = '\u0001'
const STOP = '\u0002'

/** The marked text of `ts_headline` as plain text with the ranges of the marks. */
export function rangesOf(marked: string): { text: string, ranges: [number, number][] } {
  let text = ''
  const ranges: [number, number][] = []
  let start = -1
  for (const char of marked) {
    if (char === START) start = text.length
    else if (char === STOP) {
      if (start >= 0 && text.length > start) ranges.push([start, text.length])
      start = -1
    } else text += char
  }
  return { text, ranges }
}

/**
 * A highlight made on the accent-free text, given back in the field's own text: when the two are as long, the snippet is
 * the same stretch of the original, with its accents; else the accent-free snippet stands.
 */
export function highlightOf(field: string, original: string, normalized: string, marked: string): SearchHighlight {
  const { text, ranges } = rangesOf(marked)
  const at = normalized.indexOf(text)
  if (normalized.length === original.length && at >= 0) return { field, text: original.slice(at, at + text.length), ranges }
  return { field, text, ranges }
}

type HitRow = {
  collection: string
  entry_id: string
  slug: string | null
  title: string
  highlights: { field: string, text: string, normalized: string, marked: string }[]
}

/** The collections a search may reach: those with a public API the caller may read, among `asked` when it names some. */
function reachableCollections(ctx: ServiceContext, asked: readonly string[] | undefined): string[] {
  const plugin = ctx.actor?.role === 'package' && can(ctx.actor, 'content.read')
  return listCollections()
    .filter(collection => collection.publicApi && (!asked || asked.includes(collection.slug)))
    .filter(collection => plugin || can(ctx.actor, `collections.${collection.slug}.read` as Action))
    .map(collection => collection.slug)
}

/**
 * The site's search (`GET /api/v1/content/search`): published entries of collections with a public API, matched in their
 * public fields only, with highlights for the page returned. Permission: `content.read`, and each collection's read.
 */
export async function searchPublished(ctx: ServiceContext, input: SearchInput): Promise<SearchResult> {
  assertCan(ctx.actor, 'content.read')
  const query = parseInput(SearchInput, input)
  const language = (await publicLanguage(ctx, query.lang)) ?? (await readLanguages(ctx)).default
  const collections = reachableCollections(ctx, query.collections)
  const offset = Number(query.cursor ?? 0)
  if (!Number.isInteger(offset) || offset < 0 || offset >= SEARCH_MAX_REACH) return { items: [], next: null }
  if (!collections.length || !isModuleOn('search')) return { items: [], next: null }

  const config = configSql(language)
  const where = sql`d.kind = 'published' and d.language = ${language} and d.collection in (${sql.join(collections.map(slug => sql`${slug}`), sql`, `)})`
  const rows = await underTimeout(db(ctx), tx => tx.execute<HitRow>(sql`
    with q as (select ${queryOf(language, query.q)} as query),
    page as (${matches(query.q, where, query.limit + 1, offset)})
    select page.collection, page.entry_id, page.slug, page.title,
      coalesce((
        select jsonb_agg(jsonb_build_object('field', p.field, 'text', p.text, 'normalized', p.normalized,
          'marked', ts_headline(${config}, p.normalized, q.query, ${`StartSel=${START}, StopSel=${STOP}, MaxFragments=1, MaxWords=30, MinWords=12`})) order by p.n)
        from (
          select e.value->>'field' as field, e.value->>'text' as text, ${normalizeSql(sql`e.value->>'text'`)} as normalized, e.n
          from jsonb_array_elements(page.parts) with ordinality as e(value, n)
          where to_tsvector(${config}, ${normalizeSql(sql`e.value->>'text'`)}) @@ q.query
          order by e.n
          limit 2
        ) p
      ), '[]'::jsonb) as highlights
    from page, q
    order by page.rank desc, page.entry_at desc, page.entry_id`))

  const hits: SearchHit[] = rows.slice(0, query.limit).map(row => ({
    collection: row.collection,
    id: row.entry_id,
    slug: row.slug,
    title: row.title,
    highlights: row.highlights.map(found => highlightOf(found.field, found.text, found.normalized, found.marked))
  }))
  return { items: hits, next: rows.length > query.limit && offset + query.limit < SEARCH_MAX_REACH ? String(offset + query.limit) : null }
}

/**
 * The admin's search palette (decision 0012 point 12): the entries as they are being edited (drafts too) in the default
 * language, of every collection the team member may read, best first, at most `ENTRY_SEARCH_LIMIT`; each opens in its
 * editor, with its collection's singular label beside it. Nothing while the feature is off. Permission: `content.read`,
 * and each collection's read.
 */
export async function searchEntries(ctx: ServiceContext, input: EntrySearchQuery): Promise<EntrySearchResult> {
  assertCan(ctx.actor, 'content.read')
  const query = parseInput(EntrySearchQuery, input)
  const collections = listCollections().filter(collection => can(ctx.actor, `collections.${collection.slug}.read` as Action))
  if (!collections.length || !isModuleOn('search')) return { items: [] }

  const language = (await readLanguages(ctx)).default
  const where = sql`d.kind = 'working' and d.language = ${language} and d.collection in (${sql.join(collections.map(collection => sql`${collection.slug}`), sql`, `)})`
  const rows = await underTimeout(db(ctx), tx => tx.execute<{ collection: string, entry_id: string, title: string }>(sql`
    with q as (select ${queryOf(language, query.q)} as query)
    select r.collection, r.entry_id, r.title from (${matches(query.q, where, ENTRY_SEARCH_LIMIT)}) r
    order by r.rank desc, r.entry_at desc, r.entry_id`))
  const bySlug = new Map(collections.map(collection => [collection.slug, collection]))
  return {
    items: rows.flatMap((row) => {
      const collection = bySlug.get(row.collection)
      if (!collection) return []
      const to = collection.singleton ? `/collections/${collection.slug}` : `/collections/${collection.slug}/${encodeURIComponent(row.entry_id)}`
      return [{ id: `${row.collection}:${row.entry_id}`, title: row.title || collection.labels.singular, detail: collection.labels.singular, to }]
    })
  }
}
