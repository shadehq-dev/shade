import { icons } from '@iconify-json/lucide'
import { describe, expect, it } from 'vitest'
import { iconSvg } from '../src/icons.ts'
import { isIconSvg } from '../src/names.ts'

describe('isIconSvg', () => {
  it('takes every icon of the set as iconSvg writes it, named or decorative', () => {
    for (const name of [...Object.keys(icons.icons), ...Object.keys(icons.aliases ?? {})]) {
      expect(isIconSvg(iconSvg(name)), name).toBe(true)
      expect(isIconSvg(iconSvg(name, 'Mail "us" <now> & then')), name).toBe(true)
    }
  })

  it('refuses anything else: other markup, scripts, events, links, styles and more than one svg', () => {
    const mail = iconSvg('mail')!
    for (const svg of [
      '<img src=x onerror=alert(1)>',
      '<script>alert(1)</script>',
      mail.replace('</svg>', '<script>alert(1)</script></svg>'),
      mail.replace('</svg>', '<foreignObject><img src=x onerror=alert(1)></foreignObject></svg>'),
      mail.replace('<path ', '<path onload="alert(1)" '),
      mail.replace('</svg>', '<a href="javascript:alert(1)"><path d="M0 0"/></a></svg>'),
      mail.replace('</svg>', '<use href="#x"/></svg>'),
      mail.replace('</svg>', '<style>*{display:none}</style></svg>'),
      mail.replace('d="', 'style="x" d="'),
      mail.replace('stroke="currentColor"', 'stroke="url(https://evil.example/#a)"'),
      `${mail}<img src=x onerror=alert(1)>`,
      mail.replace('aria-hidden="true"', 'aria-label="x" onfocus="alert(1)"'),
      mail.replace('class="shade-icon"', 'class="shade-icon" onload="alert(1)"'),
      '',
      null,
      42
    ]) {
      expect(isIconSvg(svg), String(svg)).toBe(false)
    }
  })
})
