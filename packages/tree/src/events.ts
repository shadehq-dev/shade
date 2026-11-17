import * as z from 'zod'
import { Expression } from './expression.ts'
import { isObjectMember, Name } from './names.ts'
import { LINK_SCHEMES, urlProblem } from './urls.ts'
import { valueOf, type Value } from './values.ts'

/*
 * Events and actions (decision 0014, editor plan "Logic"): what a client island does when its visitor clicks, types or
 * submits. Never code and never an `on*` attribute: an element inside a client island lists the events it answers
 * and, for each, the actions to run in order, as data the islands' runtime (B4) runs.
 *
 * | Action            | Does                                                                   |
 * | ----------------- | ---------------------------------------------------------------------- |
 * | `setState`        | sets one of the island's state to what an expression gives             |
 * | `toggleState`     | turns one of the island's on/off state around                          |
 * | `navigate`        | goes to a URL, through the same scheme allow-list as links             |
 * | `submitForm`      | submits a form of the island, by its id                                |
 * | `sendForm`        | sends a form of the island to one of SHADE's forms, its outcome in state |
 * | `searchSite`      | searches the site's index (the build's), its results in state          |
 * | `callRoute`       | calls a plugin's public or user route (decision 0011, `callUserRoute`)     |
 * | `playInteraction` | plays one of the page's interactions (B5)                              |
 * | `copyText`        | copies what an expression gives to the clipboard, how it went in state |
 * | `listenSocket`    | opens a plugin's socket (decision 0011 point 21.6), its messages in a socket state |
 * | `sendSocket`      | sends a message on that socket, when the plugin's socket takes its type |
 *
 * Actions run one after the other; one that fails (a route that answers an error, a URL refused when it is known)
 * stops the rest and is reported, never skipped silently. `validateTree` checks that events stand only inside client
 * islands, on elements that can have them, and that actions name state the island declares, forms it holds, visitor
 * routes and interactions that exist. `load` runs without a visitor's gesture, so it only takes `LOAD_ACTIONS`.
 *
 * `sendForm` (editor plan C5c) sends the form it stands on or in (or the one it names) to a form of the form builder
 * (`to`, decision 0010): the values of its named controls by name, the hidden `website` field and a `consent` box's
 * label, as the Form block did. Its outcome goes in a text state (`status`): `sending`, then `sent`, `invalid` (the
 * form refused a value), `busy` (sent too often) or `failed`. `validateTree`'s `forms` says what each form takes: its
 * controls' names must be the form's fields, and it must hold every required one (and the consent box when it asks).
 * `searchSite` searches the site's search index for what `query` gives and puts the results (`SEARCH_RESULT_FIELDS`)
 * in a list state of `searchResult` items; an empty query empties it.
 *
 * `callRoute` sends `query`'s values in the address (`?offset=14`) and `body`'s as JSON. Its `result` names an
 * `answer` state of the same route, which keeps what the route answered (typed by what the route declares, so bindings
 * into it are checked when saved); its `status` a text state that says how the call went (`CALL_ROUTE_STATUSES`):
 * `sending`, then `done`, `refused` (the route refused it: a value, a sign-in or a role), `busy` (called too often) or
 * `failed`. With a `status`, a call that doesn't go well stops the actions after it without being reported: the
 * island shows its status instead. With `form` (`true` for the form it stands on or in, or a form's id), it sends that
 * form as `sendForm` does: the values of its named controls by name, the hidden `website` field, `elapsedMs` (how long
 * the island has been open, against bots) and a ticked `consent` box's label as `consent`; `body`'s fields come on top.
 * A form the browser finds invalid isn't sent: the status says `refused`. With `idempotent`, it sends an
 * `Idempotency-Key` the runtime keeps for that action until a call of it is done, so a visitor clicking twice, or
 * trying again after a failure, never pays twice (a route with `idempotent`, decision 0010). With `repeat`, a GET call
 * that went well is made again every `every` seconds (2 to 60) while `while` holds, for at most `MAX_REPEAT_MS` from
 * the first: a payment's status the page waits for. With `realtime` too, it is also made again as soon as SHADE says
 * the answer changed (a route with `realtime`, decision 0010 point 24): `every` is then only the safety net, for a page
 * whose connection dropped.
 *
 * `listenSocket` (decision 0011 point 21.6) opens a plugin's WebSocket route (`path`, its `:params` given by `params`'
 * expressions, read when the island starts) and keeps what it hears in a `socket` state: `{ status, count, type }`, `status`
 * being `connecting`, `open`, `closed` or `failed`, `count` the messages heard and `type` the last one's type (a plugin's
 * outbound data has no declared type, so it is not bound: a message means "look again"). `then` runs, as on `load`, after each message (so a message can mean "read the route again"); it
 * never opens or sends on a socket. The connection comes back on its own after it drops, waiting longer each time, and
 * ends when the island leaves the page. A `load` action: it starts without the visitor, and sends nothing. Without
 * JavaScript nothing listens, and the island shows what the server rendered (the state's first value). `sendSocket`
 * sends `{ type, data }` on the connection that fills the socket state `socket`, `data` being `data`'s expressions by
 * name; the plugin's socket takes only the types its `messages` declare (anything else closes the connection), and
 * `validateTree` checks them when the plugin's sockets are known (`visitorSockets`).
 *
 * A `navigate` target is a URL through the link allow-list: a literal when the tree is saved, a binding's known texts
 * then too (`knownUrlProblem`), and whatever it gives when it runs (the islands' runtime calls the expressions'
 * runtime `url` with `LINK_SCHEMES` before it goes anywhere).
 */

/** The events an element may answer. */
export const EVENT_NAMES = ['click', 'submit', 'change', 'input', 'keydown', 'load'] as const
export type EventName = typeof EVENT_NAMES[number]

/**
 * Which tags take which events. Only elements a keyboard and assistive technology can reach take `click`, `keydown`
 * and the form events, so an action never hangs on a `div` (editor plan rule 5); `load` (when the island starts in the
 * browser) may stand on any element.
 */
export const EVENT_TAGS: Readonly<Record<Exclude<EventName, 'load'>, readonly string[]>> = {
  click: ['button', 'a', 'summary', 'input'],
  submit: ['form'],
  change: ['input', 'select', 'textarea', 'details'],
  input: ['input', 'textarea'],
  keydown: ['input', 'textarea', 'select', 'button', 'a', 'summary']
}

/**
 * What `load` may run: actions that only change the island or read. Never `navigate` (a redirect no one asked for),
 * `submitForm` or a route call that changes something (`POST`, `PUT`, `PATCH`, `DELETE`: a request made in the
 * visitor's name, with their session, that they didn't start). A route call is named with its method.
 */
export const LOAD_ACTIONS: ReadonlySet<string> = new Set(['setState', 'toggleState', 'playInteraction', 'callRoute GET', 'searchSite', 'account session', 'listenSocket'])

/** What a socket state's `status` says, and the most messages it keeps. */
export const SOCKET_STATUSES = ['connecting', 'open', 'closed', 'failed'] as const
export type SocketStatus = typeof SOCKET_STATUSES[number]

/** How long a repeating route call keeps repeating, from its first call: two minutes. */
export const MAX_REPEAT_MS = 120_000

/**
 * What `callRoute` puts in its status state, in order: `sending`, then one of the others. `closed`: SHADE is in
 * maintenance mode (decision 0002 point 16), so the page can say "back soon" instead of "something went wrong".
 */
export const CALL_ROUTE_STATUSES = ['sending', 'done', 'refused', 'busy', 'closed', 'failed'] as const
export type CallRouteStatus = typeof CALL_ROUTE_STATUSES[number]

/** What `sendForm` puts in its status state, in order: `sending`, then one of the others (`closed` as for `callRoute`). */
export const SEND_FORM_STATUSES = ['sending', 'sent', 'invalid', 'busy', 'closed', 'failed'] as const
export type SendFormStatus = typeof SEND_FORM_STATUSES[number]

/**
 * The account action's steps (decision 0006, layout plan step 2): what an interactive part may ask SHADE's own account
 * routes, and nothing else. `session` reads who is signed in, and whether the page was opened from an account email's
 * link; the others change the account in the visitor's name, so only a visitor starts them (never `load`).
 */
export const ACCOUNT_STEPS = ['session', 'signIn', 'signUp', 'signOut', 'forgotPassword', 'resetPassword', 'confirm', 'deleteAccount', 'downloadData'] as const
export type AccountStep = typeof ACCOUNT_STEPS[number]

/** The controls a step's form sends, by name (`fullName`, as a control named `name` clobbers its form's DOM); a step not here sends no form. */
export const ACCOUNT_FIELDS: Readonly<Partial<Record<AccountStep, readonly string[]>>> = {
  signIn: ['email', 'password'],
  signUp: ['fullName', 'email', 'password'],
  forgotPassword: ['email'],
  resetPassword: ['password'],
  confirm: ['password'],
  deleteAccount: ['password']
}

/**
 * What the account action puts in its status, in order: `sending`, then one of the others.
 * - `session`: `signedIn`, `signedOut`, `unavailable` (accounts are off), or, opened from an email's link,
 *   `confirmLink` or `resetLink`;
 * - `signIn`: `signedIn`, `wrong`, `notConfirmed`; `signUp`: `checkEmail`, `exists`, `tooShort`;
 *   `forgotPassword`: `linkSent`; `resetPassword`: `passwordChanged`, `linkExpired`; `confirm`: `confirmed`, `wrong`,
 *   `linkExpired`; `signOut`: `signedOut`; `deleteAccount`: `deleted`, `wrong`; `downloadData`: `downloaded`;
 * - any of them: `tooMany` (too many tries), `unavailable`, `failed`.
 */
export const ACCOUNT_STATUSES = [
  'sending', 'signedIn', 'signedOut', 'unavailable', 'confirmLink', 'resetLink', 'linkExpired', 'checkEmail', 'linkSent',
  'confirmed', 'passwordChanged', 'deleted', 'downloaded', 'wrong', 'notConfirmed', 'exists', 'tooShort', 'tooMany', 'failed'
] as const
export type AccountStatus = typeof ACCOUNT_STATUSES[number]

/** What a form of the form builder takes, for `sendForm` (`validateTree`'s `forms`). */
export interface FormInfo {
  /** Its fields' names (`f0`, `f1`…) and whether each is required. */
  fields: readonly { name: string, required: boolean }[]
  /** Whether it asks for consent: a `consent` checkbox the visitor must tick. */
  consent: boolean
}

/** The names a form's controls may have besides its fields: the honeypot and the consent box. */
export const FORM_EXTRA_NAMES: readonly string[] = ['website', 'consent']

/** What each of `searchSite`'s results holds: the page's title and address, and the text around what matched. */
export const SEARCH_RESULT_FIELDS = ['title', 'url', 'excerpt'] as const

/**
 * How long the interactions one `load` plays may run in all, in milliseconds: motion no visitor started stops within
 * five seconds (WCAG 2.2.2). Its `playInteraction` actions run one after the other, so their times add up; when
 * `validateTree`'s `interactions` doesn't say how long one runs, a `load` plays one interaction at most.
 */
export const MAX_LOAD_INTERACTION_MS = 5000

/** What `validateTree`'s `interactions` may tell of an interaction that exists: how long it runs, in milliseconds. */
export interface InteractionInfo {
  duration: number
}

/** The keys a `keydown` may be narrowed to. */
export const EVENT_KEYS = ['Enter', 'Escape', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'] as const
export type EventKey = typeof EVENT_KEYS[number]

/** The methods a route call may use. */
export const ROUTE_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type RouteMethod = typeof ROUTE_METHODS[number]

export type Action
  = | { action: 'setState', state: Name, value: Expression }
    | { action: 'toggleState', state: Name }
    | { action: 'navigate', to: Value<string> }
    | { action: 'submitForm', form: string }
    | { action: 'sendForm', form?: string | undefined, to: string, status: Name }
    | { action: 'searchSite', query: Expression, results: Name }
    | { action: 'callRoute', plugin: string, route: string, method: RouteMethod, query?: Record<Name, Expression> | undefined, body?: Record<Name, Expression> | undefined, form?: true | string | undefined, result?: Name | undefined, status?: Name | undefined, idempotent?: true | undefined, repeat?: { every: number, while: Expression, realtime?: true | undefined } | undefined }
    | { action: 'playInteraction', interaction: string }
    | { action: 'copyText', text: Expression, status?: Name | undefined }
    | { action: 'account', step: AccountStep, status: Name, user?: Name | undefined, form?: string | undefined }
    | { action: 'listenSocket', plugin: string, path: string, socket: Name, params?: Record<Name, Expression> | undefined, then?: Action[] | undefined }
    | { action: 'sendSocket', socket: Name, type: string, data?: Record<Name, Expression> | undefined }

/** One event an element answers, and the actions it runs. `key` narrows a `keydown` to one key. */
export interface EventHandler {
  on: EventName
  key?: EventKey | undefined
  actions: Action[]
}

/** The most events one element answers, and actions one event runs. */
export const MAX_EVENTS = 8
export const MAX_ACTIONS = 16
/** The most fields one route call sends, in its body and in its address each. */
export const MAX_BODY_FIELDS = 16

/** A plugin's name, as `callUserRoute` takes it (`@shadestack/client`). */
export const PluginName = z.string().max(64).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'A plugin name such as wishlist or opening-hours')

/**
 * A route of a plugin, as `callUserRoute` takes it: from `/`, segments of letters, digits, `-` and `_`, never `.`
 * or `..`, no query, no backslash or escape, so the call can't leave the plugin's routes.
 */
export const RoutePath = z.string().max(200).regex(/^(\/[A-Za-z0-9_-]+)+$|^\/$/, 'A route such as /items or /items/featured')

/** A plugin socket's path, as `listenSocket` takes it: a route's, with `:params` (`/slots/live`, `/rooms/:room`). */
export const SocketPath = z.string().max(200).regex(/^(\/[A-Za-z0-9_-]+|\/:[A-Za-z][A-Za-z0-9]*)+$/, 'A socket path such as /live or /rooms/:room')

/** A socket message's type, as the realtime feature names them (`SOCKET_TYPE`). */
export const SocketType = z.string().regex(/^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/, 'A message type of letters, digits and _.:-')

/** The `:params` of a socket path. */
export function socketParams(path: string): string[] {
  return [...path.matchAll(/\/:([A-Za-z][A-Za-z0-9]*)/g)].map(match => match[1]!)
}

/** An interaction's id (B5): what `playInteraction` names. */
export const InteractionId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).refine(id => !isObjectMember(id), 'This name is reserved')

/** An element's id as a form's `id` attribute holds it: what `submitForm` names. */
const FormId = z.string().min(1).max(64).regex(/^[A-Za-z][\w-]{0,63}$/)

/** A form of the form builder: its entry's id. */
const FormEntryId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'The id of a form')

const NavigateTarget = valueOf(z.string().max(2000).superRefine((url, context) => {
  const problem = urlProblem(url, LINK_SCHEMES)
  if (problem) context.addIssue({ code: 'custom', message: problem })
}))

export const Action: z.ZodType<Action> = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('setState'), state: Name, value: Expression }),
  z.strictObject({ action: z.literal('toggleState'), state: Name }),
  z.strictObject({ action: z.literal('navigate'), to: NavigateTarget }),
  z.strictObject({ action: z.literal('submitForm'), form: FormId }),
  z.strictObject({ action: z.literal('sendForm'), form: FormId.optional(), to: FormEntryId, status: Name }),
  z.strictObject({ action: z.literal('searchSite'), query: Expression, results: Name }),
  z.strictObject({
    action: z.literal('callRoute'),
    plugin: PluginName,
    route: RoutePath,
    method: z.enum(ROUTE_METHODS),
    query: z.record(Name, Expression)
      .refine(query => Object.keys(query).length <= MAX_BODY_FIELDS, `A route call sends at most ${MAX_BODY_FIELDS} fields in its address`)
      .optional(),
    body: z.record(Name, Expression)
      .refine(body => Object.keys(body).length <= MAX_BODY_FIELDS, `A route call sends at most ${MAX_BODY_FIELDS} fields`)
      .optional(),
    form: z.union([z.literal(true), FormId]).optional(),
    result: Name.optional(),
    status: Name.optional(),
    idempotent: z.literal(true).optional(),
    repeat: z.strictObject({ every: z.number().int().min(2).max(60), while: Expression, realtime: z.literal(true).optional() }).optional()
  }),
  z.strictObject({ action: z.literal('playInteraction'), interaction: InteractionId }),
  // What `text` gives, on the visitor's clipboard: a code to share, an address. `status` (text) says `copied` or
  // `failed`. Only on a visitor's gesture: never on `load`.
  z.strictObject({ action: z.literal('copyText'), text: Expression, status: Name.optional() }),
  z.strictObject({ action: z.literal('account'), step: z.enum(ACCOUNT_STEPS), status: Name, user: Name.optional(), form: FormId.optional() }),
  z.strictObject({
    action: z.literal('listenSocket'),
    plugin: PluginName,
    path: SocketPath,
    socket: Name,
    params: z.record(Name, Expression).refine(params => Object.keys(params).length <= MAX_BODY_FIELDS, `A socket path has at most ${MAX_BODY_FIELDS} parameters`).optional(),
    then: z.lazy(() => z.array(Action).min(1).max(4)).optional()
  }),
  z.strictObject({
    action: z.literal('sendSocket'),
    socket: Name,
    type: SocketType,
    data: z.record(Name, Expression).refine(data => Object.keys(data).length <= MAX_BODY_FIELDS, `A socket message sends at most ${MAX_BODY_FIELDS} fields`).optional()
  })
]) as z.ZodType<Action>

export const EventHandler: z.ZodType<EventHandler> = z.strictObject({
  on: z.enum(EVENT_NAMES),
  key: z.enum(EVENT_KEYS).optional(),
  actions: z.array(Action).min(1).max(MAX_ACTIONS)
}).refine(handler => handler.key === undefined || handler.on === 'keydown', { message: 'Only a keydown is narrowed to a key', params: { key: 'tree.errors.keyOnlyOnKeydown' }, path: ['key'] })

export const EventHandlers = z.array(EventHandler).min(1).max(MAX_EVENTS)

/** Why `tag` can't answer `event`, or null. */
export function eventTagProblem(tag: string, event: EventName): string | null {
  if (event === 'load') return null
  const tags = EVENT_TAGS[event]
  return tags.includes(tag) ? null : `<${tag}> does not answer ${event}; only ${tags.map(name => `<${name}>`).join(', ')} do`
}
