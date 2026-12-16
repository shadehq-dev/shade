import type * as z from 'zod'
import { grewBy, linesWith, registerCapability, widerCapabilityData } from '../../../../kernel/modules/capabilities/index.ts'
import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { repeatProblems, shortKeyProblem } from '../../../../kernel/modules/names.ts'
import { QueueParamsSchema } from '../shared/capability.ts'
import { forgetModuleJobs, registerModuleJobs, type ModuleJob } from '../../../../kernel/queue/module-jobs.ts'

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * The module's kinds of job (decision 0007 point 8): work done later, once, on the worker, as the module's own actor, asked
     * for with `enqueueJob`. Trusted modules only. Each `{ name, run(ctx, data, job), giveUp? }` needs its parameters
     * under its name in the `queue` capability: `capabilities: { queue: { queues: { invoice: { retries: 3, backoffMs:
     * 60000, concurrency: 2 } }, data: { … } } }` (`timeoutMs` 1000–55000, default 30000).
     */
    jobs?: readonly ModuleJob<never>[]
  }
}

// The queue capability (decision 0007 point 8.4): the queue registers the capability it gives (review foundation 3).
type QueueParams = z.infer<typeof QueueParamsSchema>
registerCapability<QueueParams>({
  name: 'queue',
  untrusted: false,
  params: QueueParamsSchema,
  lines: linesWith('queue', params => Object.keys(params.queues)),
  words: params => Object.entries(params.queues).map(([name, queue]) => `${name}: ${queue.retries} retries, ${queue.concurrency} at a time`),
  canBeOptional: true,
  available: () => true,
  wider: (prev, next) => [
    ...Object.entries(next.queues).flatMap(([name, queue]) => {
      const before = prev.queues[name]
      return before ? [...grewBy(`${name} retries`, before.retries, queue.retries, 0), ...grewBy(`${name} concurrency`, before.concurrency, queue.concurrency, 1)] : []
    }),
    ...widerCapabilityData(prev.data, next.data)
  ],
  data: params => params.data
})

registerManifestPart({
  key: 'jobs',
  // Each `{ name, run, giveUp? }` once, with its parameters in the queue capability, which names no other job. An
  // untrusted module with jobs is refused: the part gives no lines, and the queue capability is trusted modules' only.
  validate: (plugin, problems) => {
    const jobs = (plugin as { jobs?: unknown }).jobs
    if (jobs === undefined) return
    if (!Array.isArray(jobs)) {
      problems.push('jobs must be a list of { name, run }')
      return
    }
    const names: string[] = []
    for (const job of jobs as unknown[]) {
      const value = job as Record<string, unknown> | null
      if (!value || typeof value !== 'object' || typeof value.name !== 'string' || typeof value.run !== 'function' || (value.giveUp !== undefined && typeof value.giveUp !== 'function')) {
        problems.push('each job must be { name, run(ctx, data, job), giveUp? }')
        continue
      }
      const problem = shortKeyProblem('job', value.name)
      if (problem) problems.push(problem)
      const extra = Object.keys(value).filter(key => !['name', 'run', 'giveUp'].includes(key))
      if (extra.length) problems.push(`job "${value.name}" has keys SHADE does not know: ${extra.join(', ')} (its parameters go in capabilities.queue.queues.${value.name})`)
      names.push(value.name)
    }
    problems.push(...repeatProblems('job', names))
    const declared = (plugin.capabilities?.queue as { queues?: Record<string, unknown> } | undefined)?.queues
    if (!declared) {
      if (names.length) problems.push(`jobs need the queue capability with each job's parameters: capabilities: { queue: { queues: { ${names[0]}: { retries: 3, backoffMs: 60000, concurrency: 1 } }, data: { … } } }`)
      return
    }
    for (const name of names) {
      if (!(name in declared)) problems.push(`job "${name}" has no parameters in capabilities.queue.queues`)
    }
    for (const name of Object.keys(declared)) {
      if (!names.includes(name)) problems.push(`capabilities.queue.queues names "${name}", which is not one of the manifest's jobs`)
    }
  },
  reset: forgetModuleJobs,
  register: registerModuleJobs
})
