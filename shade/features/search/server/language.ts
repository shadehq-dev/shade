import { sql, type SQL } from 'drizzle-orm'

/*
 * The text search configuration of a site language (decision 0005 point 12.2): the document's language and the query's
 * language pick the same one. A language Postgres ships no configuration for is `simple` (no stemming).
 */
const CONFIGS: Readonly<Record<string, string>> = {
  ar: 'arabic', hy: 'armenian', eu: 'basque', ca: 'catalan', da: 'danish', nl: 'dutch', en: 'english', fi: 'finnish',
  fr: 'french', de: 'german', el: 'greek', hi: 'hindi', hu: 'hungarian', id: 'indonesian', ga: 'irish', it: 'italian',
  lt: 'lithuanian', ne: 'nepali', no: 'norwegian', nb: 'norwegian', nn: 'norwegian', pt: 'portuguese', ro: 'romanian',
  ru: 'russian', sr: 'serbian', es: 'spanish', sv: 'swedish', ta: 'tamil', tr: 'turkish', yi: 'yiddish'
}

/** The configuration's name for a language code (`nl`, `en-GB`); `simple` for one without. */
export function configName(language: string): string {
  return CONFIGS[language.toLowerCase().split(/[-_]/)[0]!] ?? 'simple'
}

/**
 * The configuration as SQL: by name, from the database's own list, so one an older Postgres lacks is `simple`. The name
 * is one of ours, never the visitor's, and is bound as a parameter anyway.
 */
export function configSql(language: string): SQL {
  return sql`coalesce((select c.oid::regconfig from pg_ts_config c where c.cfgname = ${configName(language)}), 'simple'::regconfig)`
}

/** Text as the index and the query both see it: accents removed where the database has `unaccent` (migration `search_normalize`). */
export const normalizeSql = (text: SQL | string): SQL => sql`search_normalize(${text})`
