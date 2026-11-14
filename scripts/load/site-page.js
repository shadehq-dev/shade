/* global __ENV */
// A site page as a server-rendered frontend or the site build asks for it: a plugin's read model of one page (the
// website plugin's `/api/v1/content/<plugin>/pages/by-slug`, README.md), its tree of elements with the data it needs.
// With SITE_URL, the built page as the site serves it too.
import http from 'k6/http'
import { check } from 'k6'
import { BASE_URL, byName, required } from './options.js'

export const options = byName('read model', 'site')

const token = required('TOKEN')
/** The read model's path under the API, answering `?slug=`. */
const readModel = required('READ_MODEL')
/** Page slugs, comma-separated; an empty one is the home page: `,over-ons,berichten/bericht-1`. */
const slugs = (__ENV.PAGES ?? '').split(',')
const site = (__ENV.SITE_URL || '').replace(/\/$/, '')
const headers = { authorization: `Bearer ${token}` }

export default function () {
  const slug = slugs[Math.floor(Math.random() * slugs.length)]
  const query = slug ? `?slug=${encodeURIComponent(slug)}` : ''
  check(http.get(`${BASE_URL}${readModel}${query}`, { headers, tags: { name: 'read model' } }), { 'status 200': r => r.status === 200 })
  if (site) check(http.get(`${site}/${slug}`, { tags: { name: 'site' } }), { 'site 200': r => r.status === 200 })
}
