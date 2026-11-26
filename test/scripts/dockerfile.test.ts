import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * The image build (apps/api/Dockerfile, decision 0016) copies only the five workspace packages it needs: the API, the
 * admin, core (shade/, with the plugin SDK inside it) and packages/svg. The browser tests (e2e/) stay out of the build
 * context, and so would any other package or a starter (the frontend kit's are in shade-frontend, decision 0016 point 12),
 * so they can move or change without touching the image.
 */

const root = fileURLToPath(new URL('../..', import.meta.url))
const read = (file: string) => readFileSync(`${root}${file}`, 'utf8').replaceAll('\r\n', '\n')

/** The sources of every COPY that reads from the build context (not `--from=` another stage). */
function contextCopies(dockerfile: string): string[] {
  const joined = dockerfile.replaceAll(/\\n\s*/g, ' ')
  return joined
    .split('\n')
    .filter(line => /^COPY\s/.test(line) && !line.includes('--from='))
    .flatMap(line => line.replace(/^COPY\s+(--\S+\s+)*/, '').split(/\s+/).slice(0, -1))
}

/** The sources of every COPY from the build stage (paths in the repository). */
function stageCopies(dockerfile: string): string[] {
  return dockerfile
    .split('\n')
    .filter(line => /^COPY\s+--from=build\s/.test(line))
    .map(line => line.split(/\s+/)[2]!.replace(/^\/repo\//, ''))
}

describe('apps/api/Dockerfile', () => {
  const dockerfile = read('apps/api/Dockerfile')
  const copied = [...contextCopies(dockerfile), ...stageCopies(dockerfile)].map(path => path.replace(/\/$/, ''))

  it('copies nothing whole: no `COPY . .`', () => {
    expect(copied).not.toContain('.')
  })

  it('copies no package beyond svg, no starters and no e2e', () => {
    for (const path of copied) {
      expect(path, `COPY ${path}`).not.toMatch(/^(starters|e2e)(\/|$)/)
      expect(path, `COPY ${path}`).not.toMatch(/^packages$|^packages\/(?!svg$)/)
    }
  })

  it('installs only the API and the admin with what they use', () => {
    expect(dockerfile).toMatch(/pnpm install --frozen-lockfile --filter "@shadestack\/api\.\.\." --filter "@shadestack\/admin\.\.\."/)
  })

  it('keeps every copied path in the build context (.dockerignore)', () => {
    const ignore = read('.dockerignore').split('\n')
    const allowed = new Set(ignore.filter(line => line.startsWith('!')).map(line => line.slice(1)))
    for (const path of copied.filter(path => !path.startsWith('/'))) {
      const covered = [...allowed].some(entry => path === entry || path.startsWith(`${entry}/`))
      expect(covered, `${path} is copied but .dockerignore leaves it out`).toBe(true)
    }
  })
})
