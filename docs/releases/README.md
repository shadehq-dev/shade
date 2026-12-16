# Operator steps

`operator-steps.json` holds what an operator does before or after updating to a release: a setting to add, a step in
Coolify, a migration that takes long. The changelog says what changed and links here; this file is what SHADE reads
(decision 0004 point 6, batch UP1).

Each release that has steps gets one entry, `{ "version": "0.2.0", "steps": [...] }`. A step is `{ "text": "..." }`,
in English and in plain sentences, or `{ "text": "...", "modules": ["commerce"] }` for a step only instances running
one of those modules take. The release file (`pnpm --filter @shadestack/api release-file`) carries every entry, and the
update preview shows the steps of the releases after the running version, up to the one being previewed. The file is
checked against `OperatorSteps` (`shade/modules/operations/upgrades/shared/release.ts`).

A release whose migrations break the previous release's code (a contract step that cannot wait a release, an in-place
conversion; `pnpm migrations:add-only` flags what only adds) also gets `"needsMaintenance": true` in its entry, with
`steps` saying what it does (`[]` when there is nothing else). `shade update` reads the mark from the new image's copy
of this file: it refuses the update unless the operator passes `--maintenance`, and with the flag it switches
maintenance on before the admin starts, updates every container in place and switches maintenance off once all are
healthy. A mark counts only for the releases the running image does not carry marked, so an update from or past the
marked release does not ask again. On Coolify the release notes tell the operator to do the same by hand.
