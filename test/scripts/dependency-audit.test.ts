import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { judge, readReasons, reviewDue } from '../../scripts/dependency-audit.mjs'

/*
 * The dependency check of decision 0018: a high or critical advisory fails unless a reason is recorded for
 * every project it reaches through; moderate and lower ones are shown only.
 */

const advisory = (id: string, severity: string, paths: string[]) => ({
  github_advisory_id: id,
  severity,
  module_name: 'some-module',
  title: `Advisory ${id}`,
  findings: [{ version: '1.0.0', paths }]
})
const audit = (...advisories: ReturnType<typeof advisory>[]) => ({ advisories: Object.fromEntries(advisories.map((entry, i) => [String(i), entry])) })

describe('the dependency audit', () => {
  it('fails on a high or critical advisory without a recorded reason', () => {
    const result = judge(audit(advisory('GHSA-high', 'high', ['apps__api>x']), advisory('GHSA-crit', 'critical', ['apps__api>y'])), {})
    expect(result.failing.map(entry => entry.id)).toEqual(['GHSA-high', 'GHSA-crit'])
  })

  it('shows moderate and lower advisories without failing', () => {
    const result = judge(audit(advisory('GHSA-mod', 'moderate', ['apps__api>x']), advisory('GHSA-low', 'low', ['apps__api>y'])), {})
    expect(result.failing).toEqual([])
    expect(result.minor.map(entry => entry.id)).toEqual(['GHSA-mod', 'GHSA-low'])
  })

  it('passes one whose reason covers every project it reaches, and fails it through any other project', () => {
    const reasons = { 'GHSA-high': { reason: 'Build-time only: the admin is static files', importers: ['apps__admin'], reviewed: '2026-10-20' } }
    expect(judge(audit(advisory('GHSA-high', 'high', ['apps__admin>nuxt>x'])), reasons, '2026-10-21').reviewed.map(entry => entry.id)).toEqual(['GHSA-high'])
    const through = judge(audit(advisory('GHSA-high', 'high', ['apps__admin>nuxt>x', 'apps__api>x'])), reasons, '2026-10-21')
    expect(through.failing.map(entry => entry.paths)).toEqual([['apps__api>x']])
  })

  it('stops taking a reason 3 months after it was last reviewed, or one never reviewed', () => {
    const reason = (reviewed?: string) => ({ 'GHSA-high': { reason: 'Build-time only: the admin is static files', importers: ['apps__admin'], reviewed } })
    const found = audit(advisory('GHSA-high', 'high', ['apps__admin>nuxt>x']))
    expect(judge(found, reason('2026-10-20'), '2027-01-19').reviewed).toHaveLength(1)
    const late = judge(found, reason('2026-10-20'), '2027-01-21')
    expect(late.failing.map(entry => [entry.id, entry.due])).toEqual([['GHSA-high', '2026-10-20']])
    expect(judge(found, reason(undefined), '2026-10-21').failing.map(entry => entry.due)).toEqual(['never'])
    expect(reviewDue('2026-10-20', '2026-10-20')).toBe(false)
  })

  it('does not take a reason without words', () => {
    expect(judge(audit(advisory('GHSA-high', 'high', ['apps__admin>x'])), { 'GHSA-high': { reason: '', importers: ['apps__admin'] } }).failing).toHaveLength(1)
  })

  it('lists reasons whose advisory is no longer found', () => {
    expect(judge(audit(), { 'GHSA-gone': { reason: 'Fixed upstream', importers: ['apps__admin'] } }).stale).toEqual(['GHSA-gone'])
  })

  it('records a reason, the projects and the review date for each advisory in SHADE\'s own file', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url))
    const reasons = readReasons(root)
    expect(JSON.parse(readFileSync(`${root}dependency-audit.json`, 'utf8'))).toHaveProperty('advisories')
    for (const [id, reason] of Object.entries(reasons)) {
      expect(id).toMatch(/^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/)
      expect(reason.reason?.length, id).toBeGreaterThan(20)
      expect(reason.importers?.length, id).toBeGreaterThan(0)
      expect(reason.reviewed, id).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })
})
