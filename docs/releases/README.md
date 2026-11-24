# Operator steps

`operator-steps.json` holds what an operator does before or after updating to a release: a setting to add, a step in
Coolify, a migration that takes long. The changelog says what changed and links here; this file is what SHADE reads
(decision 0002 point 6, batch UP1).

Each release that has steps gets one entry, `{ "version": "0.2.0", "steps": [...] }`. A step is `{ "text": "..." }`,
in English and in plain sentences, or `{ "text": "...", "plugins": ["commerce"] }` for a step only instances running
one of those plugins take. The release file (`pnpm --filter @shadestack/api release-file`) carries every entry, and the
update preview shows the steps of the releases after the running version, up to the one being previewed. The file is
checked against `OperatorSteps` (`shade/features/upgrades/shared/release.ts`).
