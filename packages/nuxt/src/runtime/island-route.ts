import { serverIslandRoute } from '@shadestack/client/render'
import { defineEventHandler, toWebRequest } from '#imports'

/*
 * The island route the module adds (`GET /shade-island`, decision 0017): a static page's deferred server island
 * rendered for the visitor asking, on Nitro's own handlers (`#imports`). The environment is read on each request:
 * `SHADE_ISLAND_SECRET`, `SHADE_API_URL` and `SHADE_USER_URL`.
 */
const answer = serverIslandRoute(process.env)

export default defineEventHandler(event => answer(toWebRequest(event)))
