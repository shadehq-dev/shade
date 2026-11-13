import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { ServicesParamsSchema, type ServicesParams } from '../shared/services.ts'

// The services capability (decision 0002 point 14.5; shade-services plan step H5): the client's services a trusted plugin
// may call with `callService`, by name, each a line of its own, so an update that names another one asks again.
// Available on every instance: on one without a host, or with the service not approved, the call is refused when it is
// made.
registerCapability<ServicesParams>({
  name: 'services',
  allowedFor: 'trusted',
  params: ServicesParamsSchema,
  lines: linesWith('services', params => params.names),
  canBeOptional: true,
  available: () => true
})
