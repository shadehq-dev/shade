// The content API as a site build or a server-rendered frontend reads it (/api/v1/content, a read token): a page of
// a collection's published entries, one entry by its slug, and the site's settings.
import http from 'k6/http'
import { check } from 'k6'
import { BASE_URL, byName, required } from './options.js'

export const options = byName('list', 'entry', 'site')

const token = required('TOKEN')
/** A collection with a public API (README.md). */
const collection = required('COLLECTION')
/** Slugs of published entries to ask for, comma-separated: `bericht-1,bericht-2`. */
const slugs = required('SLUGS').split(',')
const headers = { authorization: `Bearer ${token}` }

export default function () {
  const slug = slugs[Math.floor(Math.random() * slugs.length)]
  const page = 1 + Math.floor(Math.random() * 10)
  const responses = http.batch([
    ['GET', `${BASE_URL}/api/v1/content/collections/${collection}?perPage=20&page=${page}`, null, { headers, tags: { name: 'list' } }],
    ['GET', `${BASE_URL}/api/v1/content/collections/${collection}/${slug}`, null, { headers, tags: { name: 'entry' } }],
    ['GET', `${BASE_URL}/api/v1/content/site`, null, { headers, tags: { name: 'site' } }]
  ])
  for (const response of responses) check(response, { 'status 200': r => r.status === 200 })
}
