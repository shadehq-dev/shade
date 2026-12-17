import type { EmailDriver, FilesDriver, PreviewTokens, ProgramHost, RebuildTrigger } from './ports.ts'

/*
 * The service ports the modules register with the kernel at start (decision 0019 point 1.3, RS10f): the kernel's
 * `ServiceContext` names no module, so a caller that needs one of these asks for the port here, and the owning
 * module's front door reads it from this registry — the port the module registered when it started. The kernel
 * names only the port kinds (`kernel/ports.ts`), never a module.
 *
 * The API's bootstrap registers the ports it makes from the configuration at start (`apps/api/src/bootstrap/`);
 * a test harness registers its own (`testContext`, `testInstance`). A context of one's own may carry a port for
 * itself and the contexts derived from it (`registerServicePortsFor`, as the deferred rebuilds of a transaction do):
 * the nearest port along the prototypes wins. Deny by default: a port nobody registered reads as absent, and the
 * front doors refuse on it.
 */

export interface ServicePorts {
  /** Where uploaded files live (local or S3), registered by the API's bootstrap; read through the files module's front door. */
  files?: FilesDriver
  /** Asks the frontends to rebuild, registered by the API's bootstrap; read through the delivery module's front door. */
  rebuild?: RebuildTrigger
  /** Signs and reads preview tokens with the instance's secret; read through content's preview front door. */
  previews?: PreviewTokens
  /** The host of the client's programs, when SHADE_PROGRAMS_URL is set; read through the programs module's front door. */
  programHost?: ProgramHost
  /** Delivers email instead of the configured driver (tests, local development); read through the email module's front door. */
  mail?: EmailDriver
}

let registered: ServicePorts = {}

const perContext = new WeakMap<object, ServicePorts>()

/** Registers the ports a process starts with; a later call replaces the ports it names. Getters stay getters, so a lazy port stays lazy. */
export function registerServicePorts(ports: ServicePorts): void {
  Object.defineProperties(registered, Object.getOwnPropertyDescriptors(ports))
}

/** Forgets every registered port, process-wide and per context is not kept (tests, between runs). */
export function resetServicePorts(): void {
  registered = {}
}

/** Registers ports for `ctx` and the contexts derived from it (a transaction's deferred rebuilds, a test's override). Getters stay getters. */
export function registerServicePortsFor<C extends object>(ctx: C, ports: ServicePorts): C {
  perContext.set(ctx, Object.create(perContext.get(ctx) ?? null, Object.getOwnPropertyDescriptors(ports) as PropertyDescriptorMap) as ServicePorts)
  return ctx
}

/** The nearest value `map` holds for `ctx` or a context it was made from, along the prototypes. */
function nearest<T>(map: WeakMap<object, T>, ctx: object | undefined): T | undefined {
  for (let current: object | null | undefined = ctx; current; current = Object.getPrototypeOf(current) as object | null) {
    const value = map.get(current)
    if (value !== undefined) return value
  }
  return undefined
}

/** Reads one port for `ctx` when given (its own or a context it was made from wins), else the process-wide one. */
function port<K extends keyof ServicePorts>(key: K, ctx?: object): NonNullable<ServicePorts[K]> | null {
  const own = ctx === undefined ? undefined : nearest(perContext, ctx)?.[key]
  const value = own ?? registered[key]
  return value === undefined ? null : value as NonNullable<ServicePorts[K]>
}

/** The registered files driver, or null when none was registered. */
export function filesPort(ctx?: object): FilesDriver | null {
  return port('files', ctx)
}

/** The registered files driver; refused when none was registered (the API's bootstrap always registers one). */
export function requiredFilesPort(ctx?: object): FilesDriver {
  const driver = filesPort(ctx)
  if (!driver) throw new Error('No files driver is registered with the kernel: the API\'s bootstrap registers it at start')
  return driver
}

/** The registered rebuild trigger, or null when none was registered. */
export function rebuildPort(ctx?: object): RebuildTrigger | null {
  return port('rebuild', ctx)
}

/** The registered preview tokens, or null when none was registered. */
export function previewsPort(ctx?: object): PreviewTokens | null {
  return port('previews', ctx)
}

/** The registered program host, or null when the instance has none. */
export function programHostPort(ctx?: object): ProgramHost | null {
  return port('programHost', ctx)
}

/** The registered mail override (tests, local development), or null when email follows its stored settings. */
export function mailPort(ctx?: object): EmailDriver | null {
  return port('mail', ctx)
}

/** A no-op rebuild trigger, for callers that only proceed when a real one is registered. */
const noRebuild: RebuildTrigger = { request: () => {}, flush: async () => {} }

/** The registered rebuild trigger, or a no-op one when none is registered (the API's bootstrap always registers one). */
export function rebuildPortQuiet(ctx?: object): RebuildTrigger {
  return rebuildPort(ctx) ?? noRebuild
}
