# 0050 — What the plugin SDK gives a plugin

**Status: Accepted, amended by [0053](0053-plugin-routes-for-signed-in-visitors.md), [0055](0055-plugins-act-as-themselves.md), [0057](0057-the-sdks-promise-to-plugin-authors.md)** (October 2026). Step 6 of the second architecture review
(`docs/architecture-review-2026-10-17.md`); Dimitri chose to trim the SDK and fix the official plugins in the same
step.

**Amended by** [0053](0053-plugin-routes-for-signed-in-visitors.md) (point 1: the SDK's list gains `visitorReference` and `ownedBy`). Also [0055](0055-plugins-act-as-themselves.md) (point 1: content services in the SDK, actAsPlugin and the plugin actor's grants; its 'What this is not' stays). Also [0057](0057-the-sdks-promise-to-plugin-authors.md) (the SDK's surface is the contract's list, `contract.json`; point 1's list gains the `@shadecms/plugin-sdk/contract` entry; its 'What this is not' stays).

## Context
The plugin SDK (`@shadecms/plugin-sdk`, decision 0031) is a promise to plugin authors. The second review found it
promised more than a plugin should have:
- `tables` from `@shadecms/plugin-sdk/server`: every core table, users and API tokens included. The official plugins
  used it for three things only: a foreign key to the editor who created something, analytics checking whether a path
  is one of the site's, and commerce reading a payment's provider id. The rest were tests seeding an instance.
- `getPluginSettings(ctx, name)` decrypts the settings of any plugin by name, so one plugin's code could read
  another's secrets.
- The collections file `shade-plugin collections` generates took `media` from `tables`.

## Decision
1. **Core's tables are not part of the server SDK.** Plugin code reads and writes core's data through services. In
   their place:
   - `userReference(name)`: a column referring to an editor, set to null when the editor is deleted;
   - `isSitePath(db, path)`: whether a path is one of the site's addresses (every path until the first publish);
   - `getPaymentById` takes a transaction too, for reading a payment inside one;
   - `collectionReferences`: the core tables a collection's columns may point at (`media`), for the generated file.
   Tests keep `tables` from `@shadecms/plugin-sdk/testing`, to seed and check an instance; the harness is for tests
   and follows core's services more loosely than the SDK.
2. **A plugin reads its own settings only.** When core runs a plugin's code (its routes, hooks, jobs, payment
   handlers, data sources) the context says which plugin it is (`ctx.plugin`, set by `asPlugin`), and
   `getPluginSettings` refuses another plugin's name (FORBIDDEN). Core's own code has no `ctx.plugin` and reads any
   plugin's settings, as the route dispatcher does for webhook signatures.
3. **`recordAudit` and `SYSTEM_ACTOR_ID` stay.** Plugins audit their own actions, and tell the system's actions from an
   editor's, as core does.

## What this is not
A trusted plugin (decision 0044) runs inside the API's process with full access: it could import core's files or
read memory. The SDK's surface is the contract and keeps honest code from reaching too far by accident; it is not a
sandbox. Untrusted code runs as an uploaded plugin, in its own process (decisions 0034, 0040).

## Consequences
- The three official plugins changed with this step (their foreign keys and schemas stay the same; no migration).
- `sdk.test.ts` lists the new names; the plugins guide describes them.
- MCP tools of plugins do not get `ctx.plugin` yet; they do not read settings today.
