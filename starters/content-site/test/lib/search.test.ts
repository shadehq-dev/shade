import assert from 'node:assert/strict'
import { test } from 'node:test'
import { highlightParts } from '../../src/lib/search.ts'

test('marks the matched ranges of a highlight, in order, without overlaps or empty parts', () => {
  assert.deepEqual(highlightParts({ field: 'body', text: 'Fietsen in de regen', ranges: [[0, 7], [14, 19]] }), [
    { text: 'Fietsen', mark: true },
    { text: ' in de ', mark: false },
    { text: 'regen', mark: true }
  ])
  assert.deepEqual(highlightParts({ field: 'title', text: 'abcdef', ranges: [[2, 4], [1, 3]] }), [
    { text: 'a', mark: false },
    { text: 'bc', mark: true },
    { text: 'd', mark: true },
    { text: 'ef', mark: false }
  ])
  assert.deepEqual(highlightParts({ field: 'title', text: '<b>', ranges: [] }), [{ text: '<b>', mark: false }])
})
