import { registerRealtimeBridge } from '../../../modules/packages/packages/server/index.ts'
import { sendRealtimeUpdate } from './updates.ts'

/*
 * realtime's bridge to the module manager (RS9g's inversion of the `packages -> realtime` pair): the always-on
 * packages module sends a sandbox package's `realtime.send`, and imports no switched module — realtime registers what
 * it gives here at load, through the packages module's front door.
 */
registerRealtimeBridge('realtime', {
  sendUpdate: (ctx, topic) => sendRealtimeUpdate(ctx, topic)
})
