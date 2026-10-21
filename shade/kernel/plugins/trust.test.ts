import { describe, it } from 'vitest'

/*
 * Trusted and untrusted plugins (decision 0007; plugin platform design §2, §8). Scaffold (Phase 3): the cases as
 * `it.todo`, filled in with `trust.ts`.
 */

describe('trustOf (decision 0007)', () => {
  it.todo('never reads trust from the manifest: trust, trusted and approval keys are refused')
  it.todo('keeps a sandbox package untrusted, even when a trusted key signed it')
  it.todo('does not run a server package that no trusted key signed and nobody approved')
  it.todo('trusts an approved package only for its hash: one changed byte is untrusted again')
  it.todo('ignores approvals while SHADE_PLUGIN_APPROVAL is off')
  it.todo('trusts a development folder only outside production')
})
