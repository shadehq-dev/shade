import { linesWith, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { ProgramsParamsSchema, type ProgramsParams } from '../shared/programs.ts'

// The programs capability (decision 0006 point 2.5; programs host plan step H5): the client's programs a trusted module
// may call with `callProgram`, by name, each a line of its own, so an update that names another one asks again.
// Available on every instance: on one without a host, or with the program not approved, the call is refused when it is
// made.
registerCapability<ProgramsParams>({
  name: 'programs',
  feature: 'programs',
  untrusted: false,
  params: ProgramsParamsSchema,
  lines: linesWith('programs', params => params.names),
  canBeOptional: true,
  available: () => true
})
