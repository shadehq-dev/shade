import { callProgram, defineModule, type ServiceContext } from '@shadestack/module-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0006 point 2): a client's program as a shop calls it. The
 * client runs its own pricing model beside the instance; the shop asks it for an item's price through the host. No
 * instance ever has it.
 */
export default defineModule({
  name: 'program-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin that calls a program.',
  capabilities: { programs: { names: ['price-model'] } }
})

/** The item's price in cents, as the client's pricing model works it out. */
export async function priceOf(ctx: ServiceContext, item: string): Promise<number> {
  const answer = await callProgram(ctx, 'price-model', { method: 'POST', path: '/price', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item }) })
  if (!answer.ok) throw new Error(`The pricing model answered ${answer.status}`)
  return ((await answer.json()) as { cents: number }).cents
}
