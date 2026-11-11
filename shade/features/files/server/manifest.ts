import type * as z from 'zod'
import { grewBy, linesWith, registerCapability, widerCapabilityData } from '../../../kernel/plugins/capabilities/index.ts'
import { FilesParamsSchema } from '../shared/capability.ts'

// The files capability (decision 0010 point 21): files registers the capability it gives (review foundation 3).
type FilesParams = z.infer<typeof FilesParamsSchema>
registerCapability<FilesParams>({
  name: 'files',
  feature: 'files',
  allowedFor: 'trusted',
  params: FilesParamsSchema,
  lines: linesWith('files'),
  words: params => [`at most ${Math.max(1, Math.round(params.maxBytes / (1024 * 1024)))} MB`],
  canBeOptional: true,
  available: () => true,
  wider: (prev, next) => [...grewBy('maxBytes', prev.maxBytes, next.maxBytes, 0), ...widerCapabilityData(prev.data, next.data)],
  data: params => params.data
})
