/** npm's public registry. */
export const NPM_REGISTRY: string
/** The packages SHADE publishes, with their versions. */
export function publishedPackages(repo?: string): { name: string, version: string }[]
/** What is wrong with a published version on the registry: not published, or no provenance attestation. */
export function attestationProblems(name: string, version: string, metadata: unknown): string[]
/** The provenance problems of every published package, reading each one's registry metadata with `get`. */
export function provenanceProblems(packages: { name: string, version: string }[], options?: { registry?: string, get?: (url: string) => Promise<unknown> }): Promise<string[]>
