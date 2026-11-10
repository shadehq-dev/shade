import { removeSiteContainers } from './site-images.ts'

/** After the site tests: the site image containers (SITE_IMAGES=1) go, by name. The web server's own exit can't do it on every platform. */
export default function teardown(): void {
  if (process.env.SITE_IMAGES === '1') removeSiteContainers()
}
