import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { outcomeOf, submission, type LeadForm } from '../../src/lib/lead.ts'

const FORM: LeadForm = {
  id: '6f1d1c0e-2b44-4a8e-9a43-0c2f4f7b9a10',
  key: 'contact',
  title: 'Contact',
  fields: [
    { key: 'name', label: 'Name', kind: 'text', role: 'name', required: true, help: '', choices: [] },
    { key: 'email', label: 'Email', kind: 'email', role: 'email', required: true, help: '', choices: [] },
    { key: 'topic', label: 'Topic', kind: 'radio', role: null, required: false, help: '', choices: [{ key: 'repair', label: 'A repair' }] },
    { key: 'call-back', label: 'Call me back', kind: 'checkbox', role: null, required: false, help: '', choices: [] }
  ],
  submitLabel: 'Send',
  successMessage: 'Thank you',
  consent: 'I agree to the privacy statement.'
}

describe('submission', () => {
  const page = { openedAt: 1_000, now: 9_500, language: 'en' }

  it('sends the fields by key, the spam check\'s fields, the consent text and the language', () => {
    assert.deepEqual(submission(FORM, { 'name': 'Ann', 'email': 'ann@example.org', 'topic': 'repair', 'call-back': true, 'consent': true, 'website': '' }, page), {
      'form': FORM.id,
      'name': 'Ann',
      'email': 'ann@example.org',
      'topic': 'repair',
      'call-back': true,
      'website': '',
      'elapsedMs': 8_500,
      'consent': 'I agree to the privacy statement.',
      'language': 'en'
    })
  })

  it('sends an unticked checkbox as false, leaves out what wasn\'t chosen, and no consent without the box ticked', () => {
    const body = submission(FORM, { name: 'Ann', email: 'ann@example.org' }, page)
    assert.equal(body['call-back'], false)
    assert.equal('topic' in body, false)
    assert.equal('consent' in body, false)
    // Only the form's own fields go: another name the page holds is not sent.
    assert.equal('extra' in submission(FORM, { extra: 'x' }, page), false)
  })

  it('keeps what a bot filled in the hidden field, for SHADE to drop quietly, and never a negative time', () => {
    const body = submission(FORM, { website: 'https://spam.example' }, { ...page, now: 0 })
    assert.equal(body.website, 'https://spam.example')
    assert.equal(body.elapsedMs, 0)
  })
})

describe('outcomeOf', () => {
  it('reads sent, refused, busy and failed from the answer\'s status', () => {
    assert.equal(outcomeOf(200), 'sent')
    assert.equal(outcomeOf(422), 'refused')
    assert.equal(outcomeOf(400), 'refused')
    assert.equal(outcomeOf(429), 'busy')
    for (const status of [0, 404, 500, 503]) assert.equal(outcomeOf(status), 'failed', String(status))
  })
})
