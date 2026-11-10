import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { answerType } from '../../../kernel/plugins/answers.ts'

describe('what a route answers, as bindings read it (decision 0014)', () => {
  it('types text, addresses, numbers, on/off, dates and times, lists and objects, each maybe nothing', () => {
    expect(answerType(z.object({
      label: z.string(),
      more: z.url().optional(),
      left: z.number().int(),
      open: z.boolean(),
      day: z.iso.date(),
      start: z.iso.datetime({ offset: true }),
      times: z.array(z.object({ start: z.iso.datetime() })).nullable()
    }))).toEqual({
      type: {
        kind: 'object',
        fields: {
          label: { kind: 'text' },
          more: { kind: 'optional', type: { kind: 'url' } },
          left: { kind: 'number' },
          open: { kind: 'boolean' },
          day: { kind: 'date' },
          start: { kind: 'date' },
          times: { kind: 'optional', type: { kind: 'list', item: { kind: 'object', fields: { start: { kind: 'date' } } } } }
        }
      }
    })
  })

  it('has no type for what a page can\'t show', () => {
    expect(answerType(z.object({ when: z.date() }))).toMatchObject({ problem: expect.stringMatching(/can't be described/) })
    expect(answerType(z.union([z.string(), z.number()]))).toMatchObject({ problem: expect.stringMatching(/one of several types/) })
    expect(answerType(z.record(z.string(), z.string()))).toMatchObject({ problem: expect.stringMatching(/aren't named/) })
  })
})
