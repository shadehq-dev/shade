# 0061 — Expressions are a typed tree, never code

**Status: Accepted, amended by [0063](0063-rendering-core.md), [0064](0064-interactions-runtime.md)** (October 2026). Step B2 of the website editor plan
(`docs/website-editor-plan-2026-10-18.md`), which named this decision. It builds on the node tree (0060) and replaces
its expression placeholder; island state and actions, which 0060 deferred, come with it.

**Amended by** [0063](0063-rendering-core.md) (the rendering core, October 2026): client islands are interpreted in the
browser by the shared islands' runtime with `evaluate`, not compiled with `compileTemplate` (compiling a tree that
arrives as data would need `eval`); `compileTemplate` stays for writing a tree out as code (C9). Also
[0064](0064-interactions-runtime.md) (`playInteraction` names an `action` interaction; what one `load` plays is held to
five seconds in all).

## Context
The new editor lets a page follow its data: a heading shows the entry's title, a section shows only for signed-in
members, a price is formatted in the visitor's language, a menu opens when its button is clicked. Every builder the
research looked at does this by running code from fields somewhere: Oxygen's code blocks still run for restricted
editors, Bricks had an actively exploited remote-code-execution flaw (CVE-2024-25600), and Retool, Builder.io and
Plasmic carry sandbox problems because they run JavaScript an editor wrote. The editor plan's first security rule
says editors never write code: logic is a typed expression tree that the renderers interpret or compile, with no
`eval` and no `new Function`.

0060 stored a binding's expression as an opaque placeholder (`{ expr: 'entry.title' }`), refused every binding without
a checker, and left what an expression is, and the actions a client island runs, to this step.

## Decision
1. **A new framework-free package, `@shadecms/expressions`** (`packages/expressions`), with no dependencies at all.
   The tree (`@shadecms/tree`) depends on it, as a workspace package; the renderers (B4), the editor's formula bar
   (C4) and core (platform step 6) use it too.
2. **An expression is a small typed tree, stored as JSON.** Seven node types: `literal` (text, number, true, false,
   null), `path` (a name in scope and the fields read from it: `entry.title`), `member` (fields read from what a call
   or a ternary gives), `unary` (`!`, `-`), `binary` (`==` `!=` `<` `<=` `>` `>=` `&&` `||` `??` `+` `-` `*` `/` `%`),
   `conditional` (a ternary) and `call` (an approved function). `readExpression` checks untrusted input against
   strict shapes and canonical forms (one tree per expression), refuses every name that would reach a prototype
   (`__proto__`, `constructor`, `prototype` and `Object.prototype`'s other members), and enforces limits: 256 parts,
   32 levels, 1,000 characters per text, 8 fields per path, 8 arguments per call. Iterative, so no input overflows
   the stack. Everything that reads an expression runs it first.
3. **Types and a type checker.** Values are text, number, on/off, date (ISO 8601), money (`{ amountCents, currency }`,
   SHADE's payments' shape), URL, rich text, link, image, nothing, a value that may be nothing, a list, a record and a
   data source. `checkExpression(expression, scope, expected)` types an expression against the names in scope and
   checks it fits its place: a text can't stand where a toggle is expected, `+` never joins a text and a number,
   `&&` takes on/off values only (no truthiness), a value that may be nothing needs `??` where something must be
   decided. Every issue points at the part of the expression it concerns (`args.0.left`), says what is wrong in plain
   English and, where it can, how to fix it ("format it with formatNumber(…)", "did you mean title?").
4. **The approved functions**, the only calls there are, each pure and checked twice (their number and types when
   saved; their number, `arity`, and values when run, so hand-written or stale compiled code can't call one wrongly): `formatDate` (short, medium, long, full, datetime, time), `formatNumber`, `formatMoney` and `translate`, per
   the page's locale and the site's time zone and texts; `lower`, `upper`, `trim`, `slice`, `includes`,
   `startsWith`, `replace` (plain text, never a pattern); `length`, `first`, `last`, `slice`, `join`, `includes`,
   `isEmpty`; `min`, `max`, `round`, `floor`, `ceil`, `abs`. The registry is a `Map`.
5. **One interpreter on one runtime.** `evaluate(expression, values, runtime)` walks the tree and calls the runtime
   (`createRuntime({ locale, timeZone, translations })`) for every field read, operator and function. Field reads
   take own properties of plain records only; a function, a class instance, a Date or an object with another
   prototype is refused when read. Errors are `ExpressionError`s with a code and the path of the part that failed:
   never a silent fallback (nothing where a value is needed, a division by zero, a missing translation, a text
   longer than 100,000 characters are all errors), and nothing but an `ExpressionError` comes out (no native
   `RangeError` from a long list). Dates are read strictly (`dates.ts`: no month 13, no 30 February, no 24:00), and two
   dates with a time compare by moment in every comparison, `==` and `!=` included, so `a == b` is exactly
   `a <= b && a >= b`; one that isn't a real moment is an error. The interpreter is `evaluate.ts` (about 100 lines) on
   the runtime (`runtime.ts`, about 220 lines with the URL check) and the functions (`functions.ts`, about 460 lines
   with both checks of each); the editor plan's "about 200 lines" counted the walk alone.
6. **URLs pass the scheme allow-list wherever an expression gives one.** The rules (`urls.ts`: links http, https,
   mailto and tel, media https, relative paths, no whitespace, control characters or backslashes, and never
   `javascript:`, `vbscript:`, `data:`, `file:`, `blob:` even when a list names them) live in this package, and the
   tree re-exports them, so one set of rules applies three times: to URLs written in a tree when it is saved; to the
   URL texts an expression gives that are known when it is saved (`knownUrlProblem`: a literal, a ternary's or a
   `??`'s literal branch, a literal start such as `'javascript:' + x`, joined literals such as `'java' + 'script:x'`;
   an expression with more than `MAX_KNOWN_URLS`, 64, such texts is refused, `TOO_MANY_URLS`, never checked only in
   part); and to whatever an expression gives when it runs, through the runtime's `url(value, schemes)`, which gives the URL,
   null for nothing, or throws (`url`). Escaping alone never makes a URL safe.
7. **Compilers to template code.** `compileExpression` writes one JavaScript expression that calls the same runtime
   (`fx_.path('entry', entry, 'title')`), so compiled and interpreted expressions mean the same (a test compares
   them on a thousand random expressions, and the fuzz run runs the compiled code under its traps). Text literals are
   escaped to `\uXXXX` for everything but letters, digits and spaces, so the code never holds a quote, a brace, `<`
   or a line break of the data's. `compileTemplate` places it where Astro and JSX, Vue or Svelte escape it (`{…}`,
   `{{ … }}`, `:attr="…"`, `attr={…}`), never as HTML; wraps every URL attribute (`URL_ATTRIBUTES`: `href` with the
   links' schemes, `cite` the web's, `src`, `action`, `poster` and the other fetched ones https only, or the place's
   own `schemes`) in `fx_.url(…)`, so a client island checks state set from `event.value` or an entry's text in the
   browser; and refuses `on*` attributes and `style`, `srcdoc`, `formaction`, `srcset`, `imagesrcset` and
   `http-equiv`. Roots that are JavaScript reserved words can't be compiled, so the tree refuses them as loop names.
8. **The formula bar's grammar.** `parseFormula` reads a small JavaScript-like syntax (no assignment, brackets,
   regular expressions or templates) into the AST, with the span of every part so the checker's issues can be
   underlined; `printFormula` writes the fewest parentheses that keep the tree. Printing and parsing round-trip.
   Syntax errors say where and why (`use == to compare`, `read list items with first(…)`), and nesting is limited so
   a formula of 2,000 parentheses is refused, not a stack overflow.
9. **The tree stores the AST: schema version 2.** A binding's `expression` and an Each's `key` are the AST.
   The migration from version 1 parses every `{ expr }` with the formula grammar; one that doesn't parse stops the
   migration with its reason instead of being guessed. `createExpressionChecker(environment)` is the checker
   `validateTree` takes: it types `entry`, `site`, `visitor` (in server islands), `props` (in a component's tree), a
   client island's `state` (from its declarations, a list's items from `items`), each loop's item (from the list it
   goes over or the data source's item type) and index, and maps each place to what it accepts (`EXPECTED`: a text
   shows nothing for an empty value, a condition must decide, a key is text or a number, a route call's field is
   plain data). What it isn't given types for, it can't read: deny by default. The checker is told the place
   (`ExpressionPlace`): besides the expected type and the scope, a URL's schemes (checked with `knownUrlProblem`) and,
   for `setState`, the state's exact type. Each loop's item is typed once, in the scope its Each stands in
   (`ScopeItem.scope`), and remembered, so checking costs each binding its own size and the number of loops around
   it: linear in the tree. On top, a tree's expressions may hold at most 50,000 parts together
   (`maxExpressionParts`), past which the tree is refused once and no more is checked. The migration stops for any
   version 1 expression that isn't exactly `{ expr: '<formula>' }`, saying which key or shape is wrong.
10. **Events and actions in client islands.** An element inside a client island may answer `events`
   (`click`, `submit`, `change`, `input`, `keydown` narrowed to a key, `load`), each with a list of actions run in
   order: `setState` (one of the island's state, to an expression of exactly its type: never nothing, a list's items
   of its type, never a data source; it may read `event.value` and `event.checked`), `toggleState` (on/off state
   only), `navigate` (a URL through the link scheme allow-list: a literal when saved; a binding that is never nothing,
   its known texts checked when saved and what it gives checked with the runtime's `url` before going), `submitForm`
   (a form of the island, by its id), `callRoute` (a plugin's visitor
   route through `callVisitorRoute`, decision 0053, with a route path that can't leave the plugin's routes and a body
   of checked expressions) and `playInteraction` (B5). An action that fails stops the rest and is reported. The
   nesting rules refuse events outside client islands and on elements that don't answer them (only buttons, links,
   summaries and form controls take clicks and keys, so an action never hangs on a `div`), in `validateTree` and the
   tree operations alike; `validateTree` refuses actions naming state, forms, routes (`visitorRoutes`) or
   interactions (`interactions`) that aren't there, and without those lookups refuses every route call and
   interaction. `load` runs when the island starts, without the visitor doing anything, so it takes only
   `LOAD_ACTIONS`: `setState`, `toggleState`, `playInteraction` and a `GET` route call. A redirect, a form sent or a
   `POST`, `PUT`, `PATCH` or `DELETE` in the visitor's name that they didn't start are refused (`action`).

## Earlier decisions and what changes
- **0060** (the node tree):
  - point 3, "the expression is a narrow, clearly marked placeholder (`{ expr }`) that B2 replaces with its AST":
    replaced. It is `@shadecms/expressions`' AST, in schema version 2, migrated from version 1 by parsing.
  - point 1, "zod as its only dependency": the tree now also depends on `@shadecms/expressions`, a workspace package
    with no dependencies of its own.
  - the scope a binding sees: `Scope.state` lists each state's type, not only its name; a new root `event`, in an
    event's actions only. `ExpressionChecker` may return problems that point into the expression (`at`).
  - the value types gain `key` (what an Each's key gives: text or a number; it was `text`) and `data` (a route call's
    field).
  - the names an Each's item or index may not take gain JavaScript's reserved words (`new`, `this`, `class`…),
    `event` and a few globals, so an item can be a variable in compiled template code.
  - "Consequences: Island actions and events are deferred … editor plan C4 adds them … with a new schema version.
    Its migration only raises the version": replaced. They are in schema version 2 with this step; the migration
    also parses the expressions. C4 builds their editor (the data and logic panel) on them.
  - island state: a list may say what its items are (`items`: text, number or on/off; default text).
  - the raw size check allows for one expression's depth and size on top of the nodes'; `TreeLimits` gains
    `maxExpressionParts` (default 50,000).
  - the URL rules (`urlProblem`, `safeUrl`, the scheme lists) move to `@shadecms/expressions`; `urls.ts` re-exports
    them unchanged, adding only that `javascript:`, `vbscript:`, `data:`, `file:`, `blob:`, `filesystem:` and `about:`
    never pass, even when a list names them.
  - `ExpressionChecker` takes an `ExpressionPlace` (`expected`, `scope`, and `type`, `required`, `schemes`), and a
    `ScopeItem` carries the scope its Each stands in (`scope`).
- **0053** (visitor routes): unchanged. `callRoute` reaches plugins only through `callVisitorRoute` and only routes
  the API says are visitor routes; the dispatcher's own checks (session, origin, rate limits) still decide.
- **0054** (the error log): unchanged. A renderer reports the `ExpressionError`s it meets to it (B4), with the
  expression's path and never the data's values.
- **0014** (server islands) and **0015** (multi-language): unchanged; `visitor` stays readable only in server
  islands, and `translate` and the formatters use the page's language.

## Consequences
- Expressions can now be saved: core (platform step 6) builds a `TypeEnvironment` from the collection's fields, the
  site's settings, the visitor projection and the data sources, and the website plugin (C5) a component's properties
  with `propertyTypes`.
- The rendering core (B4) evaluates bindings with `evaluate` on the server and compiles client islands with
  `compileTemplate`; its islands' runtime runs the actions. B4 must call the runtime's `url` on what the interpreter
  gives for every URL place and on a `navigate` target before going (compiled attributes do it themselves), and its
  conformance suite proves it. Until B4, nothing renders bindings, so the claims about URLs hold at save time for
  what is known then, and the runtime and compilers give B4 the check for the rest.
- The editor's `fx` bar (C4) parses with `parseFormula`, checks with `checkExpression` as it is typed, underlines with
  the spans, and offers `FUNCTIONS`' signatures and descriptions for autocomplete.
- Every stored tree is migrated to version 2 when read. No version 1 tree with a binding can exist (B1 refused every
  binding without a checker), so the migration only meets what tests and fixtures wrote.
- No dependency was added; the lockfile gains the new workspace package.

## Threat model
Attackers: an editor with fewer rights than the page needs, a compromised editor account, the AI tools writing what a
prompt injection asked for, anyone who can call the API with a crafted tree, and data (an entry, a plugin's answer, a
visitor's projection) shaped to trip the interpreter.

| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Running code from a field (`eval`, `new Function`, a script in a formula) | There is no code path from text to code: the grammar has no such syntax, the AST has no such node, the source never names `eval`, `Function`, `constructor`, `import()` or `Reflect` | `security.test.ts`: "never evaluates text as code…", and a fuzz run of 5,000 formulas and 5,000 trees with `eval` and `Function` replaced by traps that were never called, through the interpreter and through the compiled code run under the same traps (which must agree with it) |
| Reaching a prototype through a name (`entry.__proto__`, `constructor.constructor`, `toString`) | `readExpression` refuses every `Object.prototype` member and `prototype` as a root, a field and a function; the registry is a `Map`; lookups use `Object.hasOwn` | `ast.test.ts`: "refuses names that reach a prototype…"; the fuzz run's recording proxies saw no such key read |
| Data handing over a function, getter or prototype (`Object.create({ secret })`, a class instance, a Date) | Field reads accept own properties of plain records only; anything else is refused when read; the runtime is frozen without a prototype | `evaluate.test.ts`: "never reads the prototype, inherited fields, getters on classes…"; `createRuntime`: "is frozen and has no prototype…" |
| Polluting a prototype with a crafted tree (`"__proto__"` keys) | Refused before parsing, in the expression and in the tree's raw check | `ast.test.ts`, `migrations.test.ts`: "refuses … __proto__…" |
| Breaking out of template code (a quote, `}}`, `</script>`, a line separator in a text) | Text literals are escaped to `\uXXXX` except letters, digits and spaces; code goes only where the framework escapes it; `on*` attributes refused | `compile.test.ts`: "escapes every text literal…", "keeps a Vue attribute closed…", "refuses event handler attributes…"; the fuzz run checks every compiled code's characters |
| A name that is a JavaScript keyword or global as a loop item (`this`, `window`) | Reserved for Each items; `compileExpression` refuses it as a root | `bindings.test.ts`: "include JavaScript's reserved words…"; `compile.test.ts`: "refuses names that can't stand in template code…" |
| Showing the visitor's data where it reaches every visitor (a client island, a static part) | `visitor` is in scope only in server islands; the checker says why elsewhere | `bindings.test.ts`: "reads the visitor only inside a server island…" |
| Denial of service with a huge, deep or slow expression (2,000 parentheses, `join` of huge lists) | Limits on parts, depth, fields, arguments, text and results; iterative reading; a parser nesting guard | `ast.test.ts`: "refuses an input nested deeper than the stack…"; `formula.test.ts`: "refuses formulas past the limits…"; `evaluate.test.ts`: "limits the texts it builds" |
| A wrong value shown quietly (a number where a toggle is expected, nothing where a price is needed) | The checker refuses it when saved; the runtime throws when data differs from its type, never converts | `check.test.ts`, `bindings.test.ts`: "refuses a text where a toggle is expected…"; `evaluate.test.ts`: every operator's errors |
| An event handler in an attribute, or events outside a client island (a static page running script) | `on*` attributes stay refused; events only inside client islands, on elements that answer them, in `validateTree` and the operations | `events.test.ts`: "are refused outside an island…", "never allow an on* attribute…", "are refused by the tree operations…" |
| An action reaching what the island doesn't hold (another island's state, a form elsewhere) | Actions name only the island's declared state and its own forms | `events.test.ts`: "setState names declared state…", "submitForm names a form of the island…" |
| `navigate` to `javascript:` or another scheme, also obfuscated | The link scheme allow-list, with whitespace and backslashes refused; a bound target is never nothing, its known texts pass the allow-list when saved, and the islands' runtime checks what it gives with `url` before going (B4) | `events.test.ts`: "navigate goes through the link scheme allow-list…", "navigate refuses a bound target that may be nothing, and a known bound URL off the allow-list" |
| A bound `href` or `src` that is a `javascript:` or `data:` URL: written as a literal in the formula, in a ternary's branch, as a `??` fallback, as a literal start (`'javascript:' + x`) | `knownUrlProblem` through the checker, with the attribute's own schemes, when the tree is saved | `bindings.test.ts`: "refuses a bound URL whose text is known when saved…", "uses each attribute's own schemes…"; `urls.test.ts`: "knownUrlProblem…" |
| Hiding a `javascript:` branch behind more known texts than the check looks at (a ternary of 64 harmless URLs and one script URL) | Past `MAX_KNOWN_URLS` (64) known texts, `knownUrlProblem` refuses the expression (`TOO_MANY_URLS`) instead of checking the first 64 | `urls.test.ts`: "fails closed past the cap: a javascript: branch after 64 harmless ones is refused", "checks every text up to the cap…" |
| A text past the result limit from a function that lengthens it (`upper` of 60,000 `ß` is 120,000 characters) | `replace`, `join`, `upper` and `lower` check their result against `LIMITS.result` | `evaluate.test.ts`: "limits the texts it builds" |
| A `javascript:` URL from data or the visitor at run time: state set from `event.value`, an entry's text an editor controls, in a client island's compiled code | `compileTemplate` wraps URL attributes in the runtime's `url`, which refuses it in the browser too (escaping alone wouldn't); the interpreter's callers call `url` (B4) | `compile.test.ts`: "wraps a URL attribute in the runtime's url…"; `urls.test.ts`: "the runtime's url…"; the fuzz run checks every value it gives |
| Setting `style`, `srcdoc`, `formaction` or `srcset` through compiled template code | Refused by `compileTemplate`, as the tree refuses them | `compile.test.ts`: "refuses attributes no expression sets…" |
| Denial of service on save and read: loops nested in loops, each over a large expression, with thousands of bindings under them (29 seconds of CPU for an 870 KB tree within the node limits) | Each loop's item is typed once and remembered; a budget of 50,000 expression parts per tree | `bindings.test.ts`: "types each loop's item once: a tree at the node and depth limits…" (11 s before, 70 ms after), "refuses a tree whose expressions together pass the budget…" |
| A page that acts in the visitor's name without them: a `POST` route call, a form sent or a redirect on `load` | `load` takes only `LOAD_ACTIONS` (state, interactions, `GET` route calls) | `events.test.ts`: "load runs only what changes the island or reads…" |
| State of the wrong type quietly breaking the island (`setState name = null`, a list of records into a list of numbers, a data source into state) | `setState` is checked against the state's exact type | `events.test.ts`: "setState keeps exactly the state's type…" |
| A wrong comparison passing quietly (`'2026-13-45T99:99Z' >= …` true), or a native error escaping (`max` of 300,000 numbers) | Invalid moments are errors; `==` compares moments too; `min` and `max` loop | `evaluate.test.ts`: "refuses a date with a time that isn't a real one…", "takes the min and max of a list longer…" |
| `callRoute` leaving the plugin's routes (`/../auth/sign-out`, `%2e%2e`, `\`), or calling an admin or unknown route | Route paths are letters, digits, `-` and `_` segments only; plugin names as `callVisitorRoute` takes them; only routes `visitorRoutes` confirms, none without it | `events.test.ts`: "callRoute calls a plugin's visitor route that exists…" |
| A stored version 1 expression read as something it didn't say | The migration parses it with the same grammar and stops with the reason when it can't, and when it isn't exactly `{ expr: text }` | `migrations.test.ts`: "refuses a version 1 tree whose expression doesn't parse…", "refuses a version 1 expression that isn't exactly { expr: text }…" |

What this is not: it decides what an expression may compute and where, not who may change it (C6) or what a renderer
does with the value (B4's escaping and conformance suite; B4 must call the runtime's `url` for interpreted URL places
and `navigate`, which nothing renders before B4). A trusted plugin's visitor route still does
what its code does (0053, "What this is not").

## Choices made in review
The review of this step asked for fixes that needed a product choice; each took the safer side:
- **What `load` may run:** `setState`, `toggleState`, `playInteraction` and `GET` route calls only. A page that
  needs to send something when it opens asks the visitor first (a button).
- **The expression budget:** 50,000 parts per tree (about ten per node at the node limit), refused past it rather
  than checked slowly. `maxExpressionParts` raises it.
- **`==` on dates with a time compares moments**, like `<` and `>`, instead of characters: one rule for every
  comparison. Two texts that look like dates with a time but aren't real ones make `==` an error too.
- **An empty text where a URL is known is refused** when saved (`''` would link to the page itself), as an empty
  literal URL is.
- **Default schemes of a compiled URL attribute:** `href` the links', `cite` the web's, everything the browser
  fetches or submits to (`src`, `action`, `poster`, `data`…) https only; a renderer passes the attribute's own list
  when it is wider (the tree's).
- **Script and data schemes never pass**, even when an allow-list names them (`NEVER_SCHEMES`).
- **Too many known URLs are refused:** an expression whose texts known when saved are more than 64 (a long ternary
  of addresses, or ternaries joined with `+`, whose combinations multiply) is refused with "Too many possible URLs
  to check; simplify the expression" rather than checked in part, which let a `javascript:` branch after the 64th
  through. Every limit in the package refuses past it; none passes what it didn't check.
- **Dates are strict:** `24:00`, a 30 February and offsets past 23:59 are not dates (`Date.parse` rolled them over).
- **CLAUDE.md** still doesn't list `@shadecms/expressions` among the packages: that file is Dimitri's to change.

## Revisit when
- A function is needed that the registry lacks: add it to `functions.ts` with its checks on both types and values,
  pure and without a pattern language, never a way to call something by name.
- Editors need list literals, dates computed from now, or arithmetic on money: each is a new node or function with a
  schema version if stored trees change.
