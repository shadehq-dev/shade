/** gitleaks's image, by version and digest (the same in .github/workflows/ci.yml). */
export const GITLEAKS: string
/** Trivy's image, by version and digest (the same in .github/workflows/ci.yml). */
export const TRIVY: string
/** Runs a scan: 0 nothing found, 1 a finding, 2 the scan could not run. */
export function scan(kind: string, target?: string, file?: string): number
