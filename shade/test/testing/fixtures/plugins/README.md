# Fixture plugins

Core's tests use these plugins; no instance ever has them. Each follows a flow a planned plugin has, written against
the public plugin SDK only (`@shadestack/plugin-sdk/server`), so every primitive core offers plugins has a user and a
test (decision 0002 point 2). A primitive that loses its fixture loses its test: give the next one a fixture of its
own, with a test beside the feature it uses.

One fixture per capability:

| Capability | Fixture | Its test |
| --- | --- | --- |
| `http` | `package-probe` (and most others) | `shade/test/features/plugin-manager/server/packages.test.ts` |
| `schedule` | `content-probe` | `apps/api/test/http/controllers/plugins.actor.test.ts` |
| `kv` | `process-probe` | `apps/api/test/threads/process-thread.test.ts` |
| `cache` | `cache-probe` | `shade/test/features/cache/server/cache-probe.test.ts` |
| `queue` | `queue-probe` | `shade/test/features/queue/server/queue-probe.test.ts` |
| `process` | `process-probe` | `apps/api/test/bootstrap/processes.test.ts` |
| `network` | `oauth-probe` | `apps/api/test/http/controllers/plugin-oauth.test.ts` |
| `files` | `files-probe` | `shade/test/features/files/server/files-probe.test.ts` |
| `webhooks` | `webhook-probe`, `event-probe` | `apps/api/test/http/controllers/plugins.webhooks.test.ts`, the browser tests |
| `channels` | `event-probe` | the browser tests (`e2e/server.ts`) |
| `subscribe` | `subscribe-probe` | `shade/test/features/events/server/subscribe-probe.test.ts` |
| `realtime` | `realtime-probe` | `shade/test/features/realtime/server/realtime-probe.test.ts` |
| `notify` | `notify-probe` | `shade/test/features/notify/server/notify-probe.test.ts` |
| `email` | `newsletter-probe` | `shade/test/business/mailing-lists/server/newsletter-probe.test.ts` |
| `accounts`, `personalData` | `account-probe`, `organisation-probe` | `shade/test/features/accounts/server/roles.test.ts`, `organisation-roles.test.ts` |
| `content` | `read-probe` | `shade/test/features/content-delivery/server/read-probe.test.ts` |
| `rebuild` | `rebuild-probe` | `shade/test/features/content-delivery/server/rebuild-probe.test.ts` |
| `allowedSources`, `consent` | `test-consent` | the site's browser tests (`e2e/site-server.ts`) |
| `sharedCollections` | `entry-probe` | `shade/test/contract/service-access.test.ts` and the content tests |
| `teamRoles`, `adminPlaces` | `slot-probe` | `shade/test/features/plugin-manager/server/admin-parts.test.ts` |
| `programs` | `program-probe` | `shade/test/features/programs/server/program-probe.test.ts` |
| `adminPages` | `pages-probe` (a sandbox package: untrusted only) | `shade/test/features/plugin-manager/server/pages-probe.test.ts` |

The manifest parts without a capability have theirs too: thread tasks (`task-probe`), background data migrations
(`backfill-probe`), OAuth2 connections (`oauth-probe`), `requires` (`content-probe`) and `shares` (`entry-probe`,
`account-probe`). `dev-probe` is the development loader's (`shade/test/kernel/plugins/dev.test.ts`), `loader-test` the migrations'.
