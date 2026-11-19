/**
 * What every route answers each kind of actor (decision 0019), checked by `access.test.ts`. One line per
 * route the app serves (both roles, with core's fixture plugins, the test's own plugin and an untrusted one), A–Z; a
 * new route needs a line before its tests pass. A line `METHOD /path#variant` is the route called again in another way
 * (`variantsOf` in `access.test.ts`): `#pages` on the pages, a collection the custom role and the data tokens were not
 * given; `#real` on a review request or schedule made for that call; `#own` and `#other` on a note of the sweep's
 * user and of another user; `#signed` with a valid webhook signature; `#tools` with a real MCP call.
 *
 * The actors: `anonymous` (nothing), `account` (an account's cookie), `editor` (an editor's session),
 * `custom` (an editor with a custom role that may read media and the posts only, decision 0006), `read`, `build`,
 * `data` (the posts, write) and `data-read` (the posts, read) tokens of an admin, `data-custom` (the posts, write, of
 * the custom editor, who may only read them), `mcp` (an ai user's token), `mcp-admin` (an MCP token whose owner was
 * made an admin since), `automation` (an admin's automation token, decision 0006 point 12, that may read and upload
 * media, read and edit the posts, and read the settings and the plugins; 401 where a route takes a session only),
 * `admin` (an admin's session). Plugins act as themselves on their public and user routes
 * (decision 0008), with what their manifests' `uses` list: those lines are the plugin actor's.
 *
 * Each call sends input that passes the route's schema (`INPUT` in `access.test.ts`) with made-up ids, wrong passwords
 * and nobody's addresses, so an allowed call often answers 404 (no such row) or 422 (refused by the service after its
 * check): what matters is 401 and 403 where they belong. 401: nobody the route accepts is signed in; 403:
 * signed in, not allowed; 404 on a whole column: the route does not exist for that actor (a user route on the
 * editors' mount, a plugin route that needs a session).
 */

export const ACTORS = ['anonymous', 'account', 'editor', 'custom', 'read', 'build', 'data', 'data-read', 'data-custom', 'mcp', 'mcp-admin', 'automation', 'admin'] as const
export type Actor = typeof ACTORS[number]

const TABLE = `
route                                                              anonymous account editor custom read build data data-read data-custom mcp mcp-admin automation admin
DELETE /api/channels/:id                                           401       401  403    403    401  401   401  401       401         401 401       403        404
DELETE /api/dashboard/layout                                       401       401  200    200    401  401   401  401       401         401 401       403        200
DELETE /api/collections/:slug/:id                                  401       401  404    403    401  401   401  401       401         401 401       403        404
DELETE /api/collections/:slug/:id#pages                            401       401  404    403    401  401   401  401       401         401 401       403        404
DELETE /api/collections/:slug/:id/presence                         401       401  404    404    401  401   401  401       401         401 401       401        404
DELETE /api/collections/:slug/:id/presence#pages                   401       401  404    403    401  401   401  401       401         401 401       401        404
DELETE /api/email/suppressions/:id                                 401       401  403    403    401  401   401  401       401         401 401       403        404
DELETE /api/email/templates/:id/:language                          401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/frontends/:id                                          401       401  403    403    401  401   401  401       401         401 401       403        404
DELETE /api/locations/:id                                          401       401  403    403    401  401   401  401       401         401 401       403        404
DELETE /api/mcp                                                    401       401  401    401    401  401   401  401       401         200 401       401        401
DELETE /api/media/:id                                              401       401  404    403    401  401   401  401       401         401 401       403        404
DELETE /api/plugins/approvals/:id                                  401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/plugins/catalog/backups/:id                            401       401  403    403    401  401   401  401       401         401 401       403        404
DELETE /api/plugins/oauth/:plugin/:provider/:account               401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/plugins/packages/:name                                 401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/plugins/account-probe/notes/:id                        404       404  404    404    404  404   404  404       404         404 404       404        404
DELETE /api/previews/shares/:id                                    401       401  404    403    401  401   401  401       401         401 401       401        404
DELETE /api/purge-targets/:id                                      401       401  403    403    401  401   401  401       401         401 401       403        404
DELETE /api/releases/:id                                           401       401  404    403    401  401   401  401       401         401 401       403        404
DELETE /api/releases/:id/items/:itemId                             401       401  404    403    401  401   401  401       401         401 401       403        404
DELETE /api/roles/:key                                             401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/team/:id                                               401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/team/groups/:id                                        401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/tokens/:id                                             401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/trash                                                  401       401  200    200    401  401   401  401       401         401 401       200        200
DELETE /api/trash/entries/:slug/:id                                401       401  404    403    401  401   401  401       401         401 401       403        404
DELETE /api/trash/media/:id                                        401       401  404    403    401  401   401  401       401         401 401       403        404
DELETE /api/accounts/:id                                           401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/accounts/:id/roles/:membership                         401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/v1/data/collections/:slug/:id                          401       401  401    401    401  401   404  403       403         401 401       401        401
DELETE /api/v1/data/collections/:slug/:id#pages                    401       401  401    401    401  401   403  403       403         401 401       401        401
DELETE /api/v1/account/account-probe/notes/:id                     401       404  401    401    401  401   401  401       401         401 401       401        401
DELETE /api/v1/account/account-probe/notes/:id#other               401       404  401    401    401  401   401  401       401         401 401       401        401
DELETE /api/v1/account/account-probe/notes/:id#own                 401       200  401    401    401  401   401  401       401         401 401       401        401
DELETE /api/webhooks/:id                                           401       401  403    403    401  401   401  401       401         401 401       403        404
GET /*                                                             200       200  200    200    200  200   200  200       200         200 200       200        200
GET /.well-known/security.txt                                      200       200  200    200    200  200   200  200       200         200 200       200        200
GET /_nuxt_icon/:collection                                        200       200  200    200    200  200   200  200       200         200 200       200        200
GET /api/about                                                     401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/ai-changes                                                401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/audit                                                     401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/audit/actions                                             401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/auth/*                                                    404       404  404    404    401  401   401  401       401         401 401       401        404
GET /api/auth/me                                                   401       401  200    200    401  401   401  401       401         401 401       401        200
GET /api/backups                                                   401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/backups/downloads                                         401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/channels                                                  401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/channels/:id/deliveries                                   401       401  403    403    401  401   401  401       401         401 401       403        404
GET /api/channels/kinds                                            401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/collections/:slug                                         401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/collections/:slug#pages                                   401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/collections/:slug/:id                                     401       401  404    404    401  401   401  401       401         401 401       404        404
GET /api/collections/:slug/:id#pages                               401       401  404    403    401  401   401  401       401         401 401       403        404
GET /api/collections/:slug/:id/groups                              401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/collections/:slug/:id/groups#pages                        401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/collections/:slug/:id/presence                            401       401  404    404    401  401   401  401       401         401 401       401        404
GET /api/collections/:slug/:id/presence#pages                      401       401  404    403    401  401   401  401       401         401 401       401        404
GET /api/collections/:slug/:id/preview-shares                      401       401  404    404    401  401   401  401       401         401 401       404        404
GET /api/collections/:slug/:id/preview-shares#pages                401       401  404    403    401  401   401  401       401         401 401       403        404
GET /api/collections/:slug/:id/versions                            401       401  404    404    401  401   401  401       401         401 401       404        404
GET /api/collections/:slug/:id/versions#pages                      401       401  404    403    401  401   401  401       401         401 401       403        404
GET /api/collections/:slug/:id/versions/:versionId                 401       401  404    404    401  401   401  401       401         401 401       404        404
GET /api/collections/:slug/:id/versions/:versionId#pages           401       401  404    403    401  401   401  401       401         401 401       403        404
GET /api/collections/:slug/:id/versions/:versionId/changes         401       401  404    404    401  401   401  401       401         401 401       404        404
GET /api/collections/:slug/:id/versions/:versionId/changes#pages   401       401  404    403    401  401   401  401       401         401 401       403        404
GET /api/collections/:slug/singleton                               401       401  422    422    401  401   401  401       401         401 401       422        422
GET /api/collections/:slug/singleton#pages                         401       401  422    403    401  401   401  401       401         401 401       403        422
GET /api/consent/configurations                                    401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/contacts                                                  401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/contacts/:id                                              401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/email/lists                                               401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/email/lists/:plugin/:list                                 401       401  403    403    401  401   401  401       401         401 401       403        404
GET /api/email/log                                                 401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/email/settings                                            401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/email/suppressions                                        401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/email/templates                                           401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/errors                                                    401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/errors/alert-rules                                        401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/errors/alerts                                             401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/errors/deliveries                                         401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/features/health                                           401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/frontends                                                 401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/health/backups                                            401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/health/secrets                                            401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/health/worker                                             401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/instance/data/:kind/factors                               401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/languages                                                 401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/locations                                                 401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/maintenance                                               401       401  200    200    401  401   401  401       401         401 401       401        200
GET /api/mcp                                                       401       401  401    401    401  401   401  401       401         200 401       401        401
GET /api/media                                                     401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/media/:id                                                 401       401  404    404    401  401   401  401       401         401 401       404        404
GET /api/media/:id/usage                                           401       401  404    404    401  401   401  401       401         401 401       404        404
GET /api/outside-services                                          401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/plugins/access-probe/build                                401       401  401    401    200  200   401  401       401         401 401       401        401
GET /api/plugins/access-probe/editors                              401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/plugins/approvals                                         401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/plugins/approvals/:name                                   401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/plugins/capabilities/:name                                401       401  403    403    401  401   401  401       401         401 401       404        404
GET /api/plugins/catalog                                           401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/plugins/catalog/:name/export                              401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/plugins/catalog/:name/impact                              401       401  403    403    401  401   401  401       401         401 401       403        404
GET /api/plugins/catalog/backups                                   401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/plugins/catalog/backups/:id                               401       401  403    403    401  401   401  401       401         401 401       403        404
GET /api/plugins/catalog/switches                                  401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/plugins/content-probe/mine                                404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/plugins/content-probe/posts                               404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/plugins/health                                            401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/plugins/oauth/:plugin                                     401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/plugins/oauth/callback                                    403       403  403    403    401  401   401  401       401         401 401       401        403
GET /api/plugins/outbound                                          401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/plugins/packages                                          401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/plugins/packages/:name/:version/*                         401       401  404    404    401  401   401  401       401         401 401       401        404
GET /api/plugins/packages/admin                                    401       401  200    200    401  401   401  401       401         401 401       401        200
GET /api/plugins/processes                                         401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/plugins/sandbox-probe/open                                404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/plugins/trust                                             401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/plugins/untrusted/:name/export                            401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/plugins/untrusted/:name/pages/:slug                       401       401  403    403    401  401   401  401       401         401 401       403        404
GET /api/plugins/untrusted/pages                                   401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/plugins/untrusted/settings                                401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/plugins/account-probe/members/ping                        404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/plugins/account-probe/notes                               404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/plugins/account-probe/ping                                404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/plugins/account-probe/tasks                               404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/previews/frontends                                        401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/purge-targets                                             401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/releases                                                  401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/releases/:id                                              401       401  404    403    401  401   401  401       401         401 401       403        404
GET /api/releases/:id/preview-shares                               401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/releases/for                                              401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/releases/for#pages                                        401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/dashboard/edited-lately                                   401       401  200    200    401  401   401  401       401         401 401       403        200
GET /api/dashboard/layout                                          401       401  200    200    401  401   401  401       401         401 401       403        200
GET /api/data-migrations                                           401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/retention                                                 401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/retention/preview                                         401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/reviews                                                   401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/reviews/count                                             401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/reviews/for                                               401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/reviews/for#pages                                         401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/roles                                                     401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/roles/actions                                             401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/roles/built-in                                            401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/roles/why                                                 401       401  403    403    401  401   401  401       401         401 401       401        422
GET /api/schedules                                                 401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/schedules#pages                                           401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/search/rebuild                                            401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/programs                                                  401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/programs/:name/logs                                       401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/programs/:name/metrics                                    401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/programs/approve/factors                                  401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/programs/host                                             401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/settings                                                  401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/settings/features                                         401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/settings/public                                           401       401  200    403    401  401   401  401       401         401 401       403        200
GET /api/settings/usage                                            401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/tax/oss                                                   401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/tax/rates                                                 401       401  403    403    401  401   401  401       401         401 401       200        200
GET /api/team                                                      401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/team/groups                                               401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/team/roles                                                401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/tokens                                                    401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/tokens/:id/requests                                       401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/tokens/actions                                            401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/trash                                                     401       401  200    200    401  401   401  401       401         401 401       200        200
GET /api/accounts                                                  401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/accounts/:id/roles                                        401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/accounts/roles                                            401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/accounts/settings                                         401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/v1/content/*                                              401       401  401    401    404  404   401  401       401         401 401       401        401
GET /api/v1/content/collections/:slug                              401       401  401    401    200  200   401  401       401         401 401       401        401
GET /api/v1/content/collections/:slug#pages                        401       401  401    401    200  200   401  401       401         401 401       401        401
GET /api/v1/content/collections/:slug/:idOrSlug                    401       401  401    401    404  404   401  401       401         401 401       401        401
GET /api/v1/content/collections/:slug/:idOrSlug#pages              401       401  401    401    404  404   401  401       401         401 401       401        401
GET /api/v1/content/data/:name                                     401       401  401    401    404  404   401  401       401         401 401       401        401
GET /api/v1/content/media                                          401       401  401    401    200  200   401  401       401         401 401       401        401
GET /api/v1/content/plugin-sites                                   401       401  401    401    200  200   401  401       401         401 401       401        401
GET /api/v1/content/preview                                        401       401  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/content/search                                         401       401  401    401    200  200   401  401       401         401 401       401        401
GET /api/v1/content/site                                           401       401  401    401    200  200   401  401       401         401 401       401        401
GET /api/v1/data/collections/:slug                                 401       401  401    401    401  401   200  200       200         401 401       401        401
GET /api/v1/data/collections/:slug#pages                           401       401  401    401    401  401   403  403       403         401 401       401        401
GET /api/v1/data/collections/:slug/:id                             401       401  401    401    401  401   404  404       404         401 401       401        401
GET /api/v1/data/collections/:slug/:id#pages                       401       401  401    401    401  401   403  403       403         401 401       401        401
GET /api/v1/openapi.json                                           200       200  200    200    200  200   200  200       200         200 200       200        200
GET /api/v1/account/access-probe/build                             404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/v1/account/access-probe/editors                           404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/v1/account/data                                           401       200  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/account/content-probe/mine                             401       200  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/account/content-probe/posts                            200       200  200    200    200  200   200  200       200         200 200       200        200
GET /api/v1/account/session                                        200       200  200    200    200  200   200  200       200         200 200       200        200
GET /api/v1/account/links                                          404       404  404    404    404  404   404  404       404         404 404       404        404
GET /api/v1/account/sandbox-probe/open                             200       200  200    200    200  200   200  200       200         200 200       200        200
GET /api/v1/account/account-probe/members/ping                     401       403  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/account/account-probe/notes                            401       200  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/account/account-probe/ping                             200       200  200    200    200  200   200  200       200         200 200       200        200
GET /api/v1/account/account-probe/tasks                            401       403  401    401    401  401   401  401       401         401 401       401        401
GET /api/organisations                                             401       401  403    403    401  401   401  401       401         401 401       401        200
POST /api/organisations                                            401       401  403    403    401  401   401  401       401         401 401       401        409
GET /api/organisations/:id                                         401       401  403    403    401  401   401  401       401         401 401       401        404
PATCH /api/organisations/:id                                       401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/organisations/:id                                      401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/organisations/:id/kept                                    401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/organisations/:id/invites                                401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/organisations/:id/invites/:invite                      401       401  403    403    401  401   401  401       401         401 401       401        404
PATCH /api/organisations/:id/members/:account                      401       401  403    403    401  401   401  401       401         401 401       401        404
DELETE /api/organisations/:id/members/:account                     401       401  403    403    401  401   401  401       401         401 401       401        404
GET /api/accounts/:id/organisations                                401       401  403    403    401  401   401  401       401         401 401       401        200
GET /api/v1/account/organisations                                  401       200  401    401    401  401   401  401       401         401 401       401        401
POST /api/v1/account/organisations                                 401       403  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/account/organisations/:id                              401       404  401    401    401  401   401  401       401         401 401       401        401
PATCH /api/v1/account/organisations/:id                            401       404  401    401    401  401   401  401       401         401 401       401        401
DELETE /api/v1/account/organisations/:id                           401       404  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/account/organisations/:id/kept                         401       404  401    401    401  401   401  401       401         401 401       401        401
GET /api/v1/account/organisations/:id/roles                        401       404  401    401    401  401   401  401       401         401 401       401        401
POST /api/v1/account/organisations/:id/roles                       401       404  401    401    401  401   401  401       401         401 401       401        401
POST /api/v1/account/organisations/:id/invites                     401       404  401    401    401  401   401  401       401         401 401       401        401
DELETE /api/v1/account/organisations/:id/invites/:invite           401       404  401    401    401  401   401  401       401         401 401       401        401
PATCH /api/v1/account/organisations/:id/members/:account           401       404  401    401    401  401   401  401       401         401 401       401        401
DELETE /api/v1/account/organisations/:id/members/:account          401       404  401    401    401  401   401  401       401         401 401       401        401
GET /api/webhooks                                                  401       401  403    403    401  401   401  401       401         401 401       403        200
GET /api/webhooks/:id/deliveries                                   401       401  403    403    401  401   401  401       401         401 401       403        404
GET /api/webhooks/events                                           401       401  403    403    401  401   401  401       401         401 401       403        200
GET /health                                                        200       200  200    200    200  200   200  200       200         200 200       200        200
GET /health/live                                                   200       200  200    200    200  200   200  200       200         200 200       200        200
GET /uploads/*                                                     404       404  404    404    404  404   404  404       404         404 404       404        404
PATCH /api/backups                                                 401       401  403    403    401  401   401  401       401         401 401       403        200
PATCH /api/errors/alert-rules                                      401       401  403    403    401  401   401  401       401         401 401       403        200
PATCH /api/media/:id                                               401       401  404    403    401  401   401  401       401         401 401       403        404
PATCH /api/retention                                               401       401  403    403    401  401   401  401       401         401 401       403        200
PATCH /api/settings                                                401       401  403    403    401  401   401  401       401         401 401       403        200
PATCH /api/team/:id                                                401       401  403    403    401  401   401  401       401         401 401       401        404
PATCH /api/team/groups/:id                                         401       401  403    403    401  401   401  401       401         401 401       401        404
PATCH /api/accounts/:id                                            401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/me/email                                                 401       401  422    422    401  401   401  401       401         401 401       401        422
POST /api/me/password                                              401       401  422    422    401  401   401  401       401         401 401       401        422
POST /api/me/two-factor/confirm                                    401       401  422    422    401  401   401  401       401         401 401       401        422
POST /api/me/two-factor/disable                                    401       401  422    422    401  401   401  401       401         401 401       401        422
POST /api/me/passkeys/allow                                        401       401  422    422    401  401   401  401       401         401 401       401        422
POST /api/me/two-factor/start                                      401       401  422    422    401  401   401  401       401         401 401       401        422
POST /api/ai-changes/:versionId/revert                             401       401  404    403    401  401   401  401       401         401 401       404        404
POST /api/ai-changes/:versionId/revert#pages                       401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/auth/*                                                   404       404  404    404    401  401   401  401       401         401 401       401        404
POST /api/auth/confirm-email                                       422       422  422    422    401  401   401  401       401         401 401       401        422
POST /api/auth/forgot-password                                     200       200  200    200    401  401   401  401       401         401 401       401        200
POST /api/auth/login                                               200       200  200    200    401  401   401  401       401         401 401       401        200
POST /api/auth/logout                                              200       200  200    200    401  401   401  401       401         401 401       401        200
POST /api/auth/reset-password                                      422       422  422    422    401  401   401  401       401         401 401       401        422
POST /api/auth/two-factor                                          401       401  401    401    401  401   401  401       401         401 401       401        401
POST /api/backups/run                                              401       401  403    403    401  401   401  401       401         401 401       403        422
POST /api/channels                                                 401       401  403    403    401  401   401  401       401         401 401       403        422
POST /api/channels/:id/deliveries/:delivery/resend                 401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/channels/:id/test                                        401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/collections/:slug                                        401       401  201    403    401  401   401  401       401         401 401       403        201
POST /api/collections/:slug#pages                                  401       401  201    403    401  401   401  401       401         401 401       403        201
POST /api/collections/:slug/:id/presence                           401       401  404    404    401  401   401  401       401         401 401       401        404
POST /api/collections/:slug/:id/presence#pages                     401       401  404    403    401  401   401  401       401         401 401       401        404
POST /api/collections/:slug/:id/preview                            401       401  404    403    401  401   401  401       401         401 401       401        404
POST /api/collections/:slug/:id/preview#pages                      401       401  404    403    401  401   401  401       401         401 401       401        404
POST /api/collections/:slug/:id/publish                            401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/collections/:slug/:id/publish#pages                      401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/collections/:slug/:id/unpublish                          401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/collections/:slug/:id/unpublish#pages                    401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/collections/:slug/:id/translations/done                  401       401  404    403    401  401   401  401       401         401 401       404        404
POST /api/collections/:slug/:id/translations/done#pages            401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/consent/receipts/erase                                   401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/consent/receipts/find                                    401       401  403    403    401  401   401  401       401         401 401       401        200
POST /api/data-migrations/:id/pause                                401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/data-migrations/:id/resume                               401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/data-migrations/:id/retry                                401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/collections/:slug/:id/versions/:versionId/restore        401       401  404    403    401  401   401  401       401         401 401       404        404
POST /api/collections/:slug/:id/versions/:versionId/restore#pages  401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/email/suppressions                                       401       401  403    403    401  401   401  401       401         401 401       403        201
POST /api/email/templates/:id/test                                 401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/email/test                                               401       401  403    403    401  401   401  401       401         401 401       403        409
POST /api/email/webhook/renew                                      401       401  403    403    401  401   401  401       401         401 401       403        409
POST /api/errors/deliveries/:id/resend                             401       401  403    403    401  401   401  401       401         401 401       403        409
POST /api/errors/plugin-parts                                      401       401  404    404    401  401   401  401       401         401 401       404        404
POST /api/frontends                                                401       401  403    403    401  401   401  401       401         401 401       403        201
POST /api/frontends/:id/builds/report                              401       401  401    401    403  404   401  401       401         401 401       401        401
POST /api/instance/data/:kind                                      401       401  403    403    401  401   401  401       401         401 401       401        409
POST /api/instance/data/:kind/confirm                              401       401  403    403    401  401   401  401       401         401 401       401        409
POST /api/instance/data/:kind/options                              401       401  403    403    401  401   401  401       401         401 401       401        200
POST /api/instance/data/:kind/result                               401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/locations                                                401       401  403    403    401  401   401  401       401         401 401       403        201
POST /api/mcp                                                      401       401  401    401    401  401   401  401       401         400 401       401        401
POST /api/mcp#tools                                                401       401  401    401    401  401   401  401       401         200 401       401        401
POST /api/media                                                    401       401  201    403    401  401   401  401       401         401 401       201        201
POST /api/media/:id/crop                                           401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/media/:id/replace                                        401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/outside-services/retry                                   401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/plugins/access-probe/hook                                404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/plugins/approvals                                        401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/plugins/approvals/:name/approve                          401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/plugins/approvals/:name/discard                          401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/plugins/approvals/reauthenticate                         401       401  403    403    401  401   401  401       401         401 401       401        403
POST /api/plugins/approvals/reauthenticate/options                 401       401  403    403    401  401   401  401       401         401 401       401        200
POST /api/plugins/catalog/:name/turn-off                           401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/plugins/catalog/:name/uninstall                          401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/plugins/content-probe/posts                              404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/plugins/content-probe/posts/:id/publish                  404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/plugins/packages                                         401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/plugins/packages/check                                   401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/plugins/oauth/:plugin/:provider/start                    401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/plugins/packages/restart                                 401       401  403    403    401  401   401  401       401         401 401       401        202
POST /api/plugins/processes/:name/:process/restart                 401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/plugins/sandbox-probe/editors                            401       401  200    200    401  401   401  401       401         401 401       200        200
POST /api/plugins/slot-probe/check                                 401       401  403    403    401  401   401  401       401         401 401       403        200
POST /api/plugins/slot-probe/echo                                  401       401  403    403    401  401   401  401       401         401 401       403        422
POST /api/plugins/untrusted                                        401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/plugins/untrusted/:name/remove                           401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/plugins/untrusted/check                                  401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/plugins/account-probe/notes                              404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/plugins/account-probe/roles                              404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/privacy/erase                                            401       401  403    403    401  401   401  401       401         401 401       401        200
POST /api/privacy/find                                             401       401  403    403    401  401   401  401       401         401 401       401        200
POST /api/purge-targets                                            401       401  403    403    401  401   401  401       401         401 401       403        201
POST /api/purge-targets/:id/test                                   401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/purge-targets/clear                                      401       401  200    403    401  401   401  401       401         401 401       403        200
POST /api/releases                                                 401       401  201    403    401  401   401  401       401         401 401       403        201
POST /api/releases/:id/items                                       401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/releases/:id/items#pages                                 401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/releases/:id/preview                                     401       401  404    403    401  401   401  401       401         401 401       401        404
POST /api/releases/:id/publish                                     401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/retention/run                                            401       401  403    403    401  401   401  401       401         401 401       403        200
POST /api/reviews                                                  401       401  404    403    401  401   401  401       401         401 401       404        404
POST /api/reviews#pages                                            401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/reviews/:id/approve                                      401       401  404    404    401  401   401  401       401         401 401       404        404
POST /api/reviews/:id/approve#real                                 401       401  200    403    401  401   401  401       401         401 401       403        200
POST /api/reviews/:id/send-back                                    401       401  404    404    401  401   401  401       401         401 401       404        404
POST /api/reviews/:id/send-back#real                               401       401  200    403    401  401   401  401       401         401 401       403        200
POST /api/reviews/:id/withdraw                                     401       401  404    404    401  401   401  401       401         401 401       404        404
POST /api/reviews/:id/withdraw#real                                401       401  200    403    401  401   401  401       401         401 401       403        200
POST /api/roles                                                    401       401  403    403    401  401   401  401       401         401 401       401        201
POST /api/schedules                                                401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/schedules#pages                                          401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/schedules/:id/cancel                                     401       401  404    404    401  401   401  401       401         401 401       404        404
POST /api/schedules/:id/cancel#real                                401       401  200    403    401  401   401  401       401         401 401       403        200
POST /api/search/rebuild                                           401       401  403    403    401  401   401  401       401         401 401       403        200
POST /api/programs                                                 401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/programs/:name/approve                                   401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/programs/:name/revoke                                    401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/programs/:name/start                                     401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/programs/:name/stop                                      401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/programs/approve/options                                 401       401  403    403    401  401   401  401       401         401 401       401        200
POST /api/settings/features/:name/resume                           401       401  403    403    401  401   401  401       401         401 401       403        404
POST /api/team                                                     401       401  403    403    401  401   401  401       401         401 401       401        201
POST /api/team/:id/invite                                          401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/team/:id/reset-two-factor                                401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/team/groups                                              401       401  403    403    401  401   401  401       401         401 401       401        201
POST /api/tokens                                                   401       401  403    403    401  401   401  401       401         401 401       401        201
POST /api/trash/entries/:slug/:id/restore                          401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/trash/media/:id/restore                                  401       401  404    403    401  401   401  401       401         401 401       403        404
POST /api/accounts/:id/password-link                               401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/accounts/:id/resend-confirmation                         401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/accounts/:id/roles                                       401       401  403    403    401  401   401  401       401         401 401       401        422
POST /api/accounts/:id/sign-out                                    401       401  403    403    401  401   401  401       401         401 401       401        404
POST /api/v1/data/collections/:slug                                401       401  401    401    401  401   201  403       403         401 401       401        401
POST /api/v1/data/collections/:slug#pages                          401       401  401    401    401  401   403  403       403         401 401       401        401
POST /api/v1/data/collections/:slug/:id/publish                    401       401  401    401    401  401   404  403       403         401 401       401        401
POST /api/v1/data/collections/:slug/:id/publish#pages              401       401  401    401    401  401   403  403       403         401 401       401        401
POST /api/v1/data/collections/:slug/:id/unpublish                  401       401  401    401    401  401   404  403       403         401 401       401        401
POST /api/v1/data/collections/:slug/:id/unpublish#pages            401       401  401    401    401  401   403  403       403         401 401       401        401
POST /api/v1/account/access-probe/hook                             401       401  401    401    401  401   401  401       401         401 401       401        401
POST /api/v1/account/access-probe/hook#signed                      200       200  200    200    200  200   200  200       200         200 200       200        200
POST /api/v1/account/confirm                                       422       422  422    422    422  422   422  422       422         422 422       422        422
POST /api/v1/account/consent-receipt                               422       422  422    422    422  422   422  422       422         422 422       422        422
POST /api/v1/account/delete                                        401       401  401    401    401  401   401  401       401         401 401       401        401
POST /api/v1/account/content-probe/posts                           200       200  200    200    200  200   200  200       200         200 200       200        200
POST /api/v1/account/content-probe/posts/:id/publish               403       403  403    403    403  403   403  403       403         403 403       403        403
POST /api/v1/account/email/events/:token                           404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/v1/account/errors                                        204       204  204    204    204  204   204  204       204         204 204       204        204
POST /api/v1/account/links                                         404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/v1/account/links/peek                                    200       200  200    200    200  200   200  200       200         200 200       200        200
POST /api/v1/account/links/redeem                                  200       200  200    200    200  200   200  200       200         200 200       200        200
POST /api/v1/account/password-reset                                200       200  200    200    200  200   200  200       200         200 200       200        200
POST /api/v1/account/password-reset/confirm                        422       422  422    422    422  422   422  422       422         422 422       422        422
POST /api/v1/account/sandbox-probe/editors                         404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/v1/account/sign-in                                       401       401  401    401    401  401   401  401       401         401 401       401        401
POST /api/v1/account/sign-out                                      200       200  200    200    200  200   200  200       200         200 200       200        200
POST /api/v1/account/sign-up                                       200       200  200    200    200  200   200  200       200         200 200       200        200
POST /api/v1/account/slot-probe/check                              404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/v1/account/slot-probe/echo                               404       404  404    404    404  404   404  404       404         404 404       404        404
POST /api/v1/account/account-probe/notes                           401       200  401    401    401  401   401  401       401         401 401       401        401
POST /api/v1/account/account-probe/roles                           401       403  401    401    401  401   401  401       401         401 401       401        401
POST /api/webhooks                                                 401       401  403    403    401  401   401  401       401         401 401       403        422
POST /api/webhooks/:id/deliveries/:delivery/resend                 401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/me/locale                                                 401       401  200    200    401  401   401  401       401         401 401       401        200
PUT /api/me/profile                                                401       401  200    200    401  401   401  401       401         401 401       401        200
PUT /api/channels/:id                                              401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/collections/:slug/:id                                     401       401  404    403    401  401   401  401       401         401 401       404        404
PUT /api/collections/:slug/:id#pages                               401       401  404    403    401  401   401  401       401         401 401       403        404
PUT /api/collections/:slug/:id/groups                              401       401  403    403    401  401   401  401       401         401 401       401        404
PUT /api/collections/:slug/:id/groups#pages                        401       401  403    403    401  401   401  401       401         401 401       401        404
PUT /api/dashboard/layout                                          401       401  200    200    401  401   401  401       401         401 401       403        200
PUT /api/email/settings                                            401       401  403    403    401  401   401  401       401         401 401       401        200
PUT /api/email/templates/:id/:language                             401       401  403    403    401  401   401  401       401         401 401       401        404
PUT /api/errors/:id/resolved                                       401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/frontends/:id                                             401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/locations/:id                                             401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/maintenance                                               401       401  403    403    401  401   401  401       401         401 401       401        200
PUT /api/plugins/capabilities/:name/:capability                    401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/plugins/catalog/:name/enabled                             401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/plugins/catalog/:name/settings                            401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/plugins/outbound                                          401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/plugins/untrusted/:name/pages/:slug                       401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/plugins/untrusted/settings                                401       401  403    403    401  401   401  401       401         401 401       403        200
PUT /api/releases/:id                                              401       401  404    403    401  401   401  401       401         401 401       403        404
PUT /api/roles/:key                                                401       401  403    403    401  401   401  401       401         401 401       401        404
PUT /api/settings/features/:name                                   401       401  403    403    401  401   401  401       401         401 401       403        404
PUT /api/tax/rates                                                 401       401  403    403    401  401   401  401       401         401 401       403        200
PUT /api/tax/vies                                                  401       401  403    403    401  401   401  401       401         401 401       403        200
PUT /api/accounts/settings                                         401       401  403    403    401  401   401  401       401         401 401       401        409
PUT /api/v1/data/collections/:slug/:id                             401       401  401    401    401  401   404  403       403         401 401       401        401
PUT /api/v1/data/collections/:slug/:id#pages                       401       401  401    401    401  401   403  403       403         401 401       401        401
PUT /api/webhooks/:id                                              401       401  403    403    401  401   401  401       401         401 401       403        404
`

function parse(table: string): Record<string, Record<Actor, number>> {
  const [header, ...lines] = table.trim().split('\n').map(line => line.trim()).filter(Boolean)
  const columns = header!.split(/\s+/).slice(1)
  if (columns.join(' ') !== ACTORS.join(' ')) throw new Error(`The table's columns must be: route ${ACTORS.join(' ')}`)
  const parsed: Record<string, Record<Actor, number>> = {}
  for (const line of lines) {
    const [method, path, ...answers] = line.split(/\s+/)
    if (answers.length !== ACTORS.length || answers.some(answer => !/^\d{3}$/.test(answer))) throw new Error(`Not a line of the access table: ${line}`)
    // A route for every method is not swept as such: register it for the methods it serves (access.test.ts, MIDDLEWARE).
    if (method === 'ALL') throw new Error(`A route for every method cannot be a line of the access table: ${line}`)
    const route = `${method} ${path}`
    if (parsed[route]) throw new Error(`Twice in the access table: ${route}`)
    parsed[route] = Object.fromEntries(ACTORS.map((actor, i) => [actor, Number(answers[i])])) as Record<Actor, number>
  }
  return parsed
}

export const ACCESS = parse(TABLE)
