/** Whether a pnpm workspace file lists `folder` among its packages (install-guard.mjs). */
export function listsPackage(workspaceFile: string, folder: string): boolean
/**
 * Why an install started in `startedIn` must not run in the SHADE checkout at `shade`, or null when it may
 * (install-guard.mjs).
 */
export function installProblem(shade?: string, startedIn?: string, read?: (file: string) => string | null): string | null
