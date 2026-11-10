import * as z from 'zod'
import { Expression } from './expression.ts'
import { isObjectMember, LanguageCode } from './names.ts'
import { LINK_SCHEMES, urlProblem } from './urls.ts'

/*
 * Values: everything in a node that an editor sets (an attribute, a text, a condition, a component's property) is
 * either a literal, written in the tree, or a binding, an expression the renderer resolves on the server (B4). Both
 * are tagged with `kind`, so a literal that happens to look like a binding can never be read as one.
 */

/**
 * The types of value a place in the tree expects, and an expression must produce there. `createExpressionChecker`
 * maps them onto the expressions' types (`EXPECTED` in expression.ts).
 * - `text`: plain text (escaped when rendered); `richtext`: a rich text document (sanitised from its schema);
 * - `content`: what a text node shows: text, or a rich text document (B4 renders its nodes and marks);
 * - `number`, `boolean`;
 * - `url`: a URL that passes the scheme allow-list (`urls.ts`) when rendered too, not only when saved; a link or a
 *   media library image there is its address, resolved and checked the same way;
 * - `link`: a `LinkLiteral`; `image`: an `ImageLiteral` (a media library image, resolved by the renderer);
 * - `list`: what an Each loops over: a list of items;
 * - `source`: a data source with its parameters (`SourceLiteral`, decision 0005), what a component property of type
 *   `source` holds. A source counts as a list (`acceptsValue`): an Each over it loops over the items the renderer
 *   fetches from it;
 * - `key`: what tells an Each's items apart (text or a number);
 * - `data`: plain data a route call sends (text, a number, on/off, a date or a list).
 * What each accepts from an expression: `EXPECTED` (expression.ts).
 */
export const VALUE_TYPES = ['text', 'content', 'richtext', 'number', 'boolean', 'url', 'link', 'image', 'list', 'source', 'key', 'data'] as const
export type ValueType = typeof VALUE_TYPES[number]

/**
 * Whether a value of type `actual` may stand where `expected` is needed: the same type, or a `source` where a `list`
 * is expected (an Each reads a source's items). The expressions' checker applies the same rule (`EXPECTED`).
 */
export function acceptsValue(expected: ValueType, actual: ValueType): boolean {
  return expected === actual || (expected === 'list' && actual === 'source')
}

/** A value written in the tree. */
export interface Literal<T> {
  kind: 'literal'
  value: T
}

/** A value an expression gives when the page is rendered. Where it may stand and what it reads: `validateTree`. */
export interface Binding {
  kind: 'binding'
  expression: Expression
}

/** A literal or a binding. */
export type Value<T> = Literal<T> | Binding

const BindingObject = z.strictObject({
  kind: z.literal('binding'),
  expression: Expression
})
export const Binding: z.ZodType<Binding> = BindingObject

/** The schema of `Value<T>` for a literal schema. */
export function valueOf<T>(literal: z.ZodType<T>): z.ZodType<Value<T>> {
  return z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('literal'), value: literal }),
    BindingObject
  ]) as z.ZodType<Value<T>>
}

export const isBinding = (value: Value<unknown>): value is Binding => value.kind === 'binding'
export const literal = <T>(value: T): Literal<T> => ({ kind: 'literal', value })
export const binding = (expression: Expression): Binding => ({ kind: 'binding', expression })

/** The most characters one text holds in one language. */
export const MAX_TEXT = 10_000

/**
 * Text per language (decision 0005): `{ nl: 'Welkom', en: 'Welcome' }`. One structure, text per language: the tree
 * is shared by every language and only its texts differ. A language without its text falls back to the site's default
 * language, which `validateTree` requires when it is told the site's languages.
 */
export type Translated = Record<LanguageCode, string>

export const Translated: z.ZodType<Translated> = z.record(LanguageCode, z.string().max(MAX_TEXT))
  .refine(text => Object.keys(text).length > 0, 'A text needs at least one language')

/** The text in `language`, falling back to `fallback` (the site's default language), else ''. */
export function textIn(text: Translated, language: LanguageCode, fallback?: LanguageCode): string {
  const own = (code: LanguageCode | undefined) => code !== undefined && Object.hasOwn(text, code) ? text[code] : undefined
  return own(language) ?? own(fallback) ?? ''
}

/** Plain JSON, as a component property's literal holds it before its type is known. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * A link a component property or a binding gives (the shape of SHADE's link fields, core's `LinkValue`):
 * - `entry`: an entry with an address, by collection and id, resolved when rendered (it survives slug changes);
 * - `url`: a URL that passes the `href` scheme allow-list.
 */
export type LinkLiteral
  = | { kind: 'entry', collection: string, id: string, anchor?: string | undefined, newTab?: boolean | undefined }
    | { kind: 'url', url: string, newTab?: boolean | undefined }

/**
 * An image from the media library, by id (core's `ImageValue`). The renderer (B4) resolves it to the file's address
 * (and its sizes), so a tree never holds a path to a file that may move, nor an image from another host.
 */
export interface ImageLiteral {
  mediaId: string
}

/**
 * A link to an entry with an address, by collection and id (a page: the website's `pages`), with an optional anchor:
 * what a link's `href` holds when it points to a page (`html.ts`, a `url` attribute with `entries`). The renderer
 * resolves it to the entry's address in the page's language; one without an address there (deleted, unpublished) is
 * left out and reported, as navigation leaves such a link out.
 */
export interface EntryLink {
  kind: 'entry'
  collection: string
  id: string
  anchor?: string | undefined
}

const EntryLinkObject = z.strictObject({
  kind: z.literal('entry'),
  collection: z.string().max(64).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
  id: z.uuid(),
  anchor: z.string().max(64).regex(/^[A-Za-z][\w-]*$/).optional()
})
export const EntryLink: z.ZodType<EntryLink> = EntryLinkObject

export const LinkLiteral: z.ZodType<LinkLiteral> = z.discriminatedUnion('kind', [
  EntryLinkObject.extend({ newTab: z.boolean().optional() }),
  z.strictObject({
    kind: z.literal('url'),
    url: z.string().superRefine((url, context) => {
      const problem = urlProblem(url, LINK_SCHEMES)
      if (problem) context.addIssue({ code: 'custom', message: problem })
    }),
    newTab: z.boolean().optional()
  })
])

export const ImageLiteral: z.ZodType<ImageLiteral> = z.strictObject({ mediaId: z.uuid() })

/** A data source's name, as core's data sources name them (decision 0005): `collection:posts`, `commerce.products`. */
export const SourceName = z.string().max(100).regex(/^(collection:[a-z][a-z0-9-]*|[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)$/)

/** The most parameters one source takes. */
export const MAX_SOURCE_PARAMETERS = 32

/**
 * A data source with its parameters (decision 0005): `{ source: 'collection:posts', parameters: { order: 'newest',
 * limit: 6 } }`. What an Each loops over when it names a source itself, and what a component property of type
 * `source` holds. The parameters are the source's to define and check (core's data sources, when the tree is saved
 * through core); the tree checks their shape only. The renderer (B4) resolves a source on the server as core resolves
 * a List block's: published content and public fields only, at most 100 items, each item the source's item shape;
 * a source that is gone gives no items, so an Each over it shows its `empty` branch.
 */
export interface SourceLiteral {
  source: string
  parameters?: Record<string, JsonValue> | undefined
}

const ParameterName = z.string().min(1).max(64).regex(/^[A-Za-z][\w-]*$/).refine(name => !isObjectMember(name), 'This name is reserved')

export const SourceLiteral: z.ZodType<SourceLiteral> = z.strictObject({
  source: SourceName,
  parameters: z.record(ParameterName, z.json() as z.ZodType<JsonValue>)
    .refine(parameters => Object.keys(parameters).length <= MAX_SOURCE_PARAMETERS, `A source takes at most ${MAX_SOURCE_PARAMETERS} parameters`)
    .optional()
})
