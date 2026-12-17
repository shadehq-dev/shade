import { registerSecretsBridge } from '../../../modules/packages/packages/server/index.ts'
import { countOldChannelSecrets, resealChannelSecrets } from './secrets-rotation.ts'

/*
 * channels' bridge to the module manager (RS9g's inversion of the `packages -> channels` pair): the always-on packages
 * module reseals channel secrets when the instance key rotates, and imports no switched module — channels registers
 * what it gives here at load, through the packages module's front door.
 */
registerSecretsBridge('channels', {
  countOldSecrets: (ctx, vault) => countOldChannelSecrets(ctx, vault),
  resealSecrets: (ctx, vault, batchSize) => resealChannelSecrets(ctx, vault, batchSize)
})
