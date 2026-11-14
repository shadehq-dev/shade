import { revalidateRoute } from '@shadestack/next'

/**
 * SHADE's build hook (`https://<site>/shade-rebuild?token=<SHADE_REBUILD_TOKEN>`): every page renders again with
 * the content SHADE gives now. Part of "Pages made in SHADE" (README).
 */
export const POST = revalidateRoute()
