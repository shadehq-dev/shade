# The modules' cache

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

How it works, and its rules: [Cache](https://docs.shadehq.dev/developers/modules/background-and-services#cache) in the developer
docs; the decision is 0007 point 3.

## Code

- `shade/modules/cache/cache/server/cache.ts` (the `cache` module): `moduleCache(ctx)` (`get`, `set` with `ttlMs` and `tags`,
  `delete`, `clearTag`, `wrap`), and for core `clearContentTags(ctx, tags)` and `entryTags(collection, id)`. Values,
  tag versions and the module's group live on the kernel's cache port (`ctx.cache`): `cache:plugin:<plugin>:<key>`,
  `cache:plugin-tag:<plugin>:<tag>`, `cache:content-tag:<tag>` and `cache-group:plugin:<plugin>`. No tables.
- `shade/modules/cache/cache/server/manifest.ts`: the `cache` capability, trusted modules only, may be optional;
  `maxKeys` (default 1000, at most 10 000) and `maxValueBytes` (default 64 KB, at most 1 MB).
- The cache port's groups (`CacheGroup`, `shade/kernel/ports.ts`): `set(key, value, ttlMs, { group })` keeps at most
  the group's limit, dropping the oldest written; in memory `kernel/coordination/memory.ts`, on Redis the script
  `CACHE_SET` (`apps/api/src/redis/scripts.ts`, `cache.ts`).
- A tag is a version, not a list of keys: clearing it writes a new random version (one write, seen by every container
  at once), and a value kept with an older version reads as a miss. A version lives a day, as long as the
  longest-lived value, so one that expired never makes an older value valid again; `wrap` reads the versions before
  it reads the content, so a change while it reads is never served afterwards. While Redis does not answer, a read is
  a miss (`wrap` runs its function), a write or clear does nothing, and it is logged (a module's at most every 10
  seconds).
- A content clear that fails (Redis down) is owed by that container's cache port: `settleContentClears` moves the
  content epoch (`cache:content-epoch`, kept by every value) on before its next cache call and every 5 seconds (a
  follower in `apps/api/src/bootstrap/follow.ts`), so every value misses once Redis answers again. A container that
  stops while it owes one leaves it to the values' expiry.
- After a restore or a content import (`apps/api/src/console/restore.ts`, `import.ts`), the console clears every module's
  values at once: `clearEveryModuleCache` moves the content epoch on (`apps/api/src/console/caches.ts`), and the command
  says plainly when Redis could not be reached.
- Who clears the content tags, after the change committed: entries, as an immediate subscriber of their events
  (`modules/content/entries/server/events.ts`, decision 0014: `collection:<slug>` and `entry:<slug>:<id>` on every entry event:
  saved, published, unpublished, trashed, restored),
  media (`media.ts`, `trash.ts`: `media` on upload, update, replace, crop, trash and restore) and the site settings
  (`settings.ts`: `site` on a change).
- The module SDK's server entry exports `moduleCache` and the types `ModuleCache`, `CacheOptions`, `CacheTag` and
  `CacheValue`.

## Tests

- `shade/test/modules/cache/cache/server/cache.test.ts` (Postgres, memory ports shared by two contexts as two containers
  share Redis): scoping between modules, the capability, expiry, size and quota, `wrap`, content tags cleared on each
  entry, media and settings change, Redis down read as a miss, and a content clear lost while it was down made good
  after it answers again.
- `apps/api/test/bootstrap/follow.test.ts`: the follower that retries an owed clear every 5 seconds.
- `shade/kernel/coordination/contract.ts`: "keeps at most a group's limit of values, dropping the oldest written", on
  the memory ports (`shade/test/kernel/coordination/leases.test.ts`) and on Redis (`apps/api/test/redis/driver.test.ts`).
- `shade/test/kernel/modules/capabilities.test.ts`: "gives the cache to trusted modules only, with its quotas".
