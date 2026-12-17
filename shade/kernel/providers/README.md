# Providers

Where this part of the kernel lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

A provider is what SHADE's own parts set up behind a capability (decisions 0002 point 13 and 0013 point 1): email, payments and user
accounts. Which providers are ready, and their settings, are the kernel's configuration (decision 0019 point 1.1); the
screens that set them up stay with the parts that own each provider (email's and the accounts' settings). A module that needs one in its capabilities can only be switched on once that provider is ready. A capability
itself is only what a module may do (`kernel/modules/capabilities/`); the registry never decides that.

## Code

- **The registry**: `registry.ts`, on the kernel's `createRegistry` (a name registered again replaces it). Each
  provider registers itself when its part loads (`registerProviderSetup`:
  its `name`, whether it is `configured` and `enabled`, the providers it `dependsOn`, and `importSettings`, its own
  update service for a content export's import, decision 0007 point 11.12): `email`
  (`modules/email/email/server/email.ts`) and `accounts`, which
  depends on email (`modules/accounts/accounts/server/accounts.ts`).
- **What others ask**: `providerStatus` (configured, on, ready; an unknown name is none of these), `readyProviders` (the
  module manager's check of a module's required capabilities, `modules/packages/packages/server/modules.ts`),
  `missingDependencies` (before a provider is switched on) and `neededBy` (before one stops working: providers that
  depend on it and are on, and whether a module that is on needs it: `isCapabilityNeeded` in `kernel/modules/switch.ts`,
  over the modules that are on as Postgres says, read through what the module manager registers with
  `readModulesOnWith`).
- **One check and switch at a time** (decision 0013: a provider cannot stop working while something that is on needs
  it): every switch of a provider, every save that can leave one unusable and every module switch takes
  `withProviderLock` in its transaction (a module switch after its own `plugins` lock), then checks and writes in that
  same transaction.
- **The settings store**: `providers.sql.ts` (`provider_settings`, one row per name; no row means not set up) and `settings.ts`. `readProviderSettings` gives the settings and
  which secrets are stored, never their values. `readProviderSecrets` opens the sealed secrets for the provider's own
  server code (missing or unreadable: null). `writeProviderSettings` saves in the caller's transaction, one save of a
  provider at a time (lock `provider:<name>`): a secret string replaces the stored one (trimmed), `null` removes it and
  an absent key keeps it, while a blank string throws (the caller's schema refuses it); it returns the names of the
  secrets that changed, for the audit entry. Secrets are sealed with the vault (decision 0011), and saving one without
  a vault throws.
- **Core's own rows**: the same table keeps one row of core's state beside the providers' settings, read through a
  schema with `readCoreSettings` and written with `writeCoreSettings` (no secrets): the module manager's
  `secrets-rotation` mark. The alert rules, the retention periods and the backups' settings are in their own parts' tables
  (`security_alert_rules` and `security_alert_checks` of errors, `retention_periods`, `backup_settings`). A caller that reads a provider's settings to write them back takes
  `lockProviderSettings` before it reads (email's webhook renewal); tested with two saves lined up at the lock
  (`test/testing/locks.ts`) in email's tests.

## Tests

- `shade/test/kernel/providers/registry.test.ts`: status of a known and an unknown provider, missing
  dependencies, what still needs a provider.
- `shade/test/kernel/providers/settings.test.ts` (Postgres): sealing, replacing, removing and keeping secrets,
  a blank secret and one without a vault refused, two saves at once keeping each other's secret, core's rows read
  through their schema.
- The settings store through its accounts: `shade/test/modules/email/email/server/email.test.ts`,
  `shade/test/modules/accounts/accounts/server/accounts.test.ts`,
  `shade/test/features/retention/server/retention.test.ts`.
