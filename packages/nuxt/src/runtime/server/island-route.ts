import { serverIslandRoute } from '@shadestack/client/render'
import { defineEventHandler, toWebRequest } from 'h3'

/*
 * The island route the module adds (`GET /shade-island`, decision 0017): a static page's deferred server island
 * rendered for the visitor asking, on h3's own handlers. The environment is read on each request:
 * `SHADE_ISLAND_SECRET`, `SHADE_API_URL` and `SHADE_ACCOUNT_URL`.
 */
const answer = serverIslandRoute(process.env)

export default defineEventHandler(event => answer(toWebRequest(event)))
