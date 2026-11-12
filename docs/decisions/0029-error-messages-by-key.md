# 0029 — Error messages by key

**Status: Accepted** (4 November 2026), **built** the same day (points 1 to 3; point 4 started), point 4 finished on 5 November 2026. Written for the refinement review's finding "server errors translated by
English sentence" (API 8). It amends [0009](0009-the-sdk-contract-and-where-plugins-appear.md) and
[0018](0018-privacy-and-the-european-market.md) in the pull request that builds it.

## Context
Services refuse with a `ShadeError` that carries an English sentence (`validation('Choose a time in the future')`).
The admin shows it in the editor's language by looking the sentence up:
- core's sentences in `apps/admin/i18n/labels/errors.nl.json` (236 of them), a plugin's in its own `errors.nl.json`;
- a sentence with a value in it (a name, a number, an address) matches nothing, so it stays English, unless the admin
  has a regular expression for it (`MESSAGE_PATTERNS`, one so far);
- `plugin-sdk/tools/texts.ts` collects the sentences from the code so a test can say which have no Dutch, which is why
  a message must be a literal `forbidden('…')` call: a templated one is never collected, and never translated.
Changing a sentence's wording silently breaks its translation until the test runs. Messages with a value are the
ones an editor most needs to understand ("At least 30 days", "Type "weather" to confirm"), and they are the ones left
in English.

## Decision
1. **A `ShadeError` may carry a key and parameters**: `validation({ key: 'retention.atLeastDays', params: { days: 30 } },
   'At least 30 days')`. The English sentence stays: the log, the API's other clients and the OpenAPI document keep
   reading it. The API sends `{ code, message, key?, params? }`, and each VALIDATION issue may carry the same.
2. **The admin translates by key** when there is one (`t(key, params)`, from the feature's own `admin/locales`, a
   plugin's from its texts), and falls back to the sentence otherwise, as now.
3. **Plugins** may use keys under their own name (`<plugin>.errors.…`), from their admin texts; `errors.nl.json` by
   sentence keeps working for them until 1.0 and is then deprecated
   ([0009](0009-the-sdk-contract-and-where-plugins-appear.md): the SDK's names change only with a deprecation).
4. Core moves its messages to keys feature by feature, those with a value first; `errors.nl.json` shrinks as they
   move and goes when it is empty. The texts test checks every key a service uses exists in both languages, as the
   admin's keys are checked today.

## As built (4 November 2026)
- `ShadeError` has `key` and `params`; each helper takes `{ key, params }` first (`MessageKey`, kernel `errors.ts`),
  `validation` with its issues after the sentence; `ValidationIssue` and `ApiErrorBody` gained optional `key` and
  `params`, and the API sends them.
- The admin (`apiErrorMessage`, `apiFormErrors`) says a keyed message by its key when it has the text
  (`t(key, params)`), else by its sentence as before. The two stored outcomes with a value (a build hook's and a
  webhook's redirect) keep their patterns: they are stored sentences, not errors thrown.
- Point 4, first step: the messages with a value that admins and editors meet moved to keys, in their features'
  `admin/locales` under `<feature>.errors`: entries (not found, changed by someone else, still used…), media (too
  large, unsupported type, still used), the team's roles, switching and removing plugins, releases, refunds and
  starting a payment, the test email, the site's languages and users' roles. The messages for developers (kv, files,
  the sandbox bridge, MCP, a plugin's manifest) stay sentences; moving the fixed sentences of `errors.nl.json` follows,
  feature by feature (roadmap).
- Point 4, finished (5 November 2026): every fixed sentence of core, the API and the packages the website plugin
  passes on (tree, styles, interactions, expressions) has a key, and `apps/admin/i18n/labels/errors.nl.json` is gone.
  The keys are the features' `<feature>.errors`, and the shell's `common.errors` (what several parts say: "Invalid
  input", "Not found", "Required"…), `api.errors`, `tree.errors`, `styles.errors`, `interactions.errors` and
  `expressions.errors`. A helper called with nothing (`notFound()`, `rateLimited()`) says its own sentence by its
  `common.errors` key; "Invalid input" is `validation(INVALID_INPUT, 'Invalid input', issues)`, and `fromZodError`
  keys it too. An issue gives its key right after its message (`message: '…', key: '…'`), a zod refinement in its
  params (`message: '…', params: { key: '…' }`), which `fromZodError` carries onto the issue; zod's own checks with a
  message (`.regex`, `z.url`, `z.literal`, `.min`) became refinements so they can. The developers' messages (kv,
  files, live, notify) have keys like the rest; the sandbox bridge's answers to a plugin's code stay sentences. `messages.test.ts` now refuses a fixed sentence
  without its key; plugins keep `errors.nl.json` until 1.0 (point 3).
- `apps/admin/scripts/messages.test.ts` checks that every key a service uses is in English and Dutch; for a plugin,
  `checkPluginTexts` checks its keys are its own (`<plugin>.`, camel-cased) and in its admin texts.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A key the admin has no text for | The admin falls back to the sentence; the test fails on a missing key | `apps/admin/scripts/messages.test.ts`: "has every error key the API sends in English and Dutch (decision 0029)" |
| A plugin's key landing in another's or core's texts | `checkPluginTexts` refuses a key not under the plugin's name | `shade/plugin-sdk/test/tools/texts.test.ts`: "says what is missing or left over" |
| Clients that read only the message losing it | The English sentence stays beside the key | `apps/api/test/http/errors.test.ts`: "sends an error's key and values beside its message (decision 0029)" |

## Rejected alternatives
- **Keeping sentences, with more patterns**: each pattern is a regular expression over English wording in the admin,
  far from the code that writes the sentence, and breaks unnoticed when the wording changes.
- **Keys only, no sentence**: the API's other clients (scripts, the MCP server, frontends) would get a key they cannot
  read, and the log would too.
- **Translating on the server**: the server would need the editor's language for every message, and a frontend's own
  language for its users; the admin already has the texts and the language.

## Consequences
- Messages with values are shown in Dutch, and a message's wording can change without breaking its translation.
- `ShadeError`, `ApiErrorBody` and the issue type gain optional fields: additive for plugins and clients.
- A one-time move of core's messages; the SDK gains the keyed form of each error helper (`validation`, `forbidden`,
  `notFound`, `conflict`, `unauthorized`, `rateLimited`) in its contract, with a release note.
