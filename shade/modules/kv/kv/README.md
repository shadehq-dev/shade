# kv

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

How it works, and its rules: [kv](https://docs.shadehq.dev/developers/kv) in the developer docs; the decision is 0013
points 9 and 14.

## Code

- `shade/modules/kv/kv/server/kv.sql.ts`: `module_kv`, every module's keys, trusted and untrusted (one row per key; a
  counter's count in `counter`; an account's keys under `account_id`). Untrusted modules' keys moved here from
  `uploaded_plugin_data` in one migration.
- `shade/modules/kv/kv/server/kv.ts` (the `kv` module): `moduleKv(ctx)` (`get`, `set` with an optional `ttlMs`, `delete`,
  `list` by prefix with a cursor, `increment`, `forAccount(id)`). The module is the one core made the context for
  (`moduleOfContext`), never `ctx.plugin`. Every call checks the `kv` capability first through the kernel's
  `requireCapability`, which gives the quotas the admin agreed to: `maxKeys` (`KV_DEFAULT_MAX_KEYS` 10 000, at most
  `KV_MAX_MAX_KEYS` 100 000; an account's keys count too) and `maxValueBytes` (`KV_DEFAULT_MAX_VALUE_BYTES` 256 KB, at
  most `KV_MAX_MAX_VALUE_BYTES` 1 MB); a key is at most `KV_MAX_KEY_LENGTH` (200). A new key is added under a lock per
  module, in the write's transaction. `increment` is one atomic statement on the row. `kvOfAccounts` and
  `forgetKvOfAccounts` (a person's export and erasure, decision 0017), `kvRowsOf` (a module's backup before
  uninstalling, and its export) and `forgetKv`.
- `shade/modules/kv/kv/server/purge.ts`: `purgeKvKeys` and the core schedule `kv.purge` (`KV_PURGE_SCHEDULE`, every 15
  minutes on the worker container role): expired keys only. Keys not written within the module's declared retention
  kind (`capabilities.kv.data.retention`) go with retention's own purge (`features/retention/README.md`).
- `shade/modules/kv/kv/server/manifest.ts`: the `kv` capability and its parameters.
- `shade/modules/kv/kv/server/admin-values.ts`: `readAdminKvValue` and `writeAdminKvValue`, the values an untrusted
  module's admin page saves (`ADMIN_KV_PREFIX`, `admin:`).
- Untrusted modules: `kv.get|set|delete|list|increment` on the sandbox bridge, through the `shade` module's `kv`,
  answered by `moduleKv` as the module itself (`modules/packages/packages/README.md`, Untrusted modules).
- Uninstalling a trusted module backs its keys up with its data, then deletes them; removing an untrusted one deletes
  them (its export saves them first).
- Redis holds nothing of kv; it may only speed up counters and expiring keys later, rebuilt from `module_kv`. What a
  module can rebuild belongs in its cache (`modules/cache/cache/README.md`).

## Tests

- `shade/test/modules/kv/kv/server/kv.test.ts` (Postgres): one module kept from another's keys, the capability checked on
  every call for both kinds of module, the quotas, atomic increments under concurrency, an account's keys exported and
  erased with them.
- `shade/test/modules/kv/kv/server/admin-values.test.ts`: an untrusted module's admin page values.
- `apps/api/test/sandbox/host.test.ts`: "gives an untrusted module kv.increment only with the kv capability,
  atomically".
