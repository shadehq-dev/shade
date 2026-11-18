import { describe, expect, it } from 'vitest'
import { csvCell, CsvSyntaxError, parseCsv } from '../../kernel/csv.ts'

describe('CSV (decision 0005 point 15)', () => {
  it('reads back what csvCell writes, formula guard and quotes included', () => {
    const values = ['plain', '=SUM(1)', '-5', 'a,b', 'say "hi"', 'two\nlines']
    const text = `${values.map(csvCell).join(',')}\r\n`
    expect(parseCsv(text)).toEqual([{ line: 1, cells: values }])
  })

  it('throws a CsvSyntaxError, with its line, for a quote that never closes or text after one', () => {
    expect(() => parseCsv('a\n"open')).toThrow(expect.objectContaining({ name: 'CsvSyntaxError', line: 2 }))
    expect(() => parseCsv('a\n"x"y')).toThrow(CsvSyntaxError)
  })
})
