import { describe, expect, it } from 'vitest'
import { toHtml } from '../src/html.ts'
import { placeInside, TOP } from '@shadestack/tree'
import { MAX_EMBED_DEPTH, MAX_EMBED_NODES, sanitizeEmbed } from '../src/sanitize.ts'
import { decodeEntities, tokenize } from '../src/tokenize.ts'

const clean = (html: string) => toHtml(sanitizeEmbed(html).nodes)

/** What no sanitised embed may ever hold, however it was written. */
function assertInert(html: string): void {
  const out = clean(html).toLowerCase()
  expect(out, html).not.toMatch(/<\s*(script|style|iframe|frame|object|embed|applet|svg|math|form|input|button|textarea|select|base|meta|link|template|noscript)\b/)
  // Inside a tag (the writer escapes `<` and `>` in values): outside one, it is escaped text.
  expect(out, html).not.toMatch(/<[a-z][^>]*\son[a-z-]*=/)
  expect(out, html).not.toMatch(/<[a-z][^>]*\s(style|srcdoc|srcset|formaction|action)=/)
  // A script URL can only be in an attribute; text that mentions one is harmless, escaped text.
  expect(out, html).not.toMatch(/<[a-z][^>]*\s(href|src|cite)="\s*(javascript|vbscript|data|file|blob):/)
}

/** Known XSS vectors (OWASP's cheat sheet, mutation XSS and parser differentials), each with what must not survive. */
const VECTORS = [
  '<script>alert(1)</script>',
  '<SCRIPT SRC=https://evil.example/x.js></SCRIPT>',
  '<script/>alert(1)</script>',
  '<scr<script>ipt>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<img src="https://ok.example/a.png" onerror="alert(1)" srcset="javascript:alert(1) 1x">',
  '<img src=javascript:alert(1)>',
  '<img src="data:image/svg+xml;base64,PHN2Zy8+">',
  '<a href="javascript:alert(1)">x</a>',
  '<a href="JaVaScRiPt:alert(1)">x</a>',
  '<a href=" javascript:alert(1)">x</a>',
  '<a href="jav&#x09;ascript:alert(1)">x</a>',
  '<a href="jav&#9;ascript:alert(1)">x</a>',
  '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">x</a>',
  '<a href="&#x6A;avascript&colon;alert(1)">x</a>',
  '<a href="javascript&colon;alert(1)">x</a>',
  '<a href="vbscript:msgbox(1)">x</a>',
  '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  '<a href="\\\\evil.example">x</a>',
  '<a href="//evil.example">x</a>',
  '<svg onload=alert(1)>',
  '<svg><script>alert(1)</script></svg>',
  '<svg/onload=alert(1)>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  '<math><mi><mglyph><svg><mtext><textarea><path id="</textarea><img onerror=alert(1) src=1>">',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<style>body{display:none}</style>',
  '<style>@import "https://evil.example/x.css";</style>',
  '<div style="background:url(javascript:alert(1))">x</div>',
  '<form action="https://evil.example"><input name="password"><button>Go</button></form>',
  '<button formaction="javascript:alert(1)">x</button>',
  '<object data="javascript:alert(1)"></object>',
  '<embed src="https://evil.example/x.swf">',
  '<base href="https://evil.example/">',
  '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
  '<link rel="stylesheet" href="https://evil.example/x.css">',
  '<template><script>alert(1)</script></template>',
  '<textarea><script>alert(1)</script></textarea>',
  '<title><script>alert(1)</script></title>',
  '<!--<img src=x onerror=alert(1)>-->',
  '<!--><img src=x onerror=alert(1)>-->',
  '<![CDATA[<img src=x onerror=alert(1)>]]>',
  '<p ONCLICK=alert(1)>x</p>',
  '<p/onclick=alert(1)>x</p>',
  '<p onclick\n=alert(1)>x</p>',
  '<div =onclick=alert(1)>x</div>',
  '<details open ontoggle=alert(1)>x</details>',
  '<a href="https://ok.example" onmouseover="alert(1)">x</a>',
  '<video><source onerror="alert(1)"></video>',
  '<isindex action="javascript:alert(1)" type=image>',
  '<xmp><img src=x onerror=alert(1)></xmp>',
  '<plaintext><img src=x onerror=alert(1)>',
  '<a href="https://ok.example"><svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg></a>',
  '<div id="cookie" name="location">x</div>',
  '<div data-shade-node="hero">x</div>',
  '<img src="https://ok.example/a.png" style="position:fixed">'
]

describe('sanitizeEmbed (decision 0017)', () => {
  it('keeps nothing that runs, loads or styles, for every known vector', () => {
    for (const vector of VECTORS) assertInert(vector)
  })

  it('removes scripts, styles, iframes, objects and forms with their content', () => {
    expect(clean('<p>Before</p><script>alert(1)</script><p>After</p>')).toBe('<p>Before</p><p>After</p>')
    expect(clean('<style>p{color:red}</style><p>x</p>')).toBe('<p>x</p>')
    expect(clean('<iframe src="https://maps.example/embed"></iframe><p>x</p>')).toBe('<p>x</p>')
    expect(clean('<form><label>Name <input name="n"></label><button>Send</button></form><p>x</p>')).toBe('<p>x</p>')
    expect(clean('<object data="x"><param name="a"></object><p>x</p>')).toBe('<p>x</p>')
    expect(sanitizeEmbed('<script>x</script><form></form><iframe></iframe><style></style>').removed).toEqual(['script', 'form', 'iframe', 'style'])
  })

  it('refuses script URLs however they are written, and keeps the links that are allowed', () => {
    for (const href of ['javascript:alert(1)', 'jav&#x09;ascript:alert(1)', '&#106;avascript:alert(1)', 'javascript&colon;alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.example']) {
      expect(clean(`<a href="${href}">x</a>`), href).toBe('<a>x</a>')
    }
    expect(clean('<a href="https://example.com/a?b=1&amp;c=2">x</a>')).toBe('<a href="https://example.com/a?b=1&amp;c=2">x</a>')
    expect(clean('<a href="mailto:hi@example.com">x</a><a href="/over-ons#team">y</a>')).toBe('<a href="mailto:hi@example.com">x</a><a href="/over-ons#team">y</a>')
    expect(sanitizeEmbed('<a href="javascript:alert(1)">x</a>').removed).toEqual(['href (javascript:)'])
  })

  it('takes images from https or the site only', () => {
    expect(clean('<img src="https://cdn.example/a.png" alt="A">')).toBe('<img src="https://cdn.example/a.png" alt="A">')
    expect(clean('<img src="/uploads/a.png" alt="">')).toBe('<img src="/uploads/a.png" alt="">')
    expect(clean('<img src="http://cdn.example/a.png">')).toBe('<img>')
    expect(clean('<img src="data:image/png;base64,AAAA">')).toBe('<img>')
  })

  it('drops event handlers, styles and unknown attributes, keeping the allowed ones', () => {
    expect(clean('<p class="lead shade-consent site-header" title="T" onclick="x()" style="color:red" data-x="1" data-shade-node="n">x</p>'))
      .toBe('<p class="lead" title="T" data-x="1">x</p>')
    expect(clean('<table><tr><td colspan="2" rowspan="x">x</td></tr></table>')).toBe('<table><tbody><tr><td colspan="2">x</td></tr></tbody></table>')
  })

  it('never lets an id clobber the page, and opens new tabs without the opener', () => {
    expect(clean('<div id="cookie">x</div><div id="map">y</div>')).toBe('<div>x</div><div id="map">y</div>')
    expect(clean('<a href="https://example.com" target="_blank">x</a>')).toBe('<a href="https://example.com" target="_blank" rel="noopener noreferrer">x</a>')
  })

  it('unwraps tags it doesn\'t know, keeping their text', () => {
    expect(clean('<font color="red">Rood</font> <center><b>Vet</b></center>')).toBe('Rood <b>Vet</b>')
    expect(clean('<custom-widget>Tekst</custom-widget>')).toBe('Tekst')
  })

  it('writes text as text: what looks like markup in it stays escaped', () => {
    expect(clean('5 &lt; 6 &amp; <b>"quotes"</b> &unknown; &#0; &#x110000;')).toBe('5 &lt; 6 &amp; <b>"quotes"</b> &amp;unknown; � �')
    expect(clean('<p title="&quot;&gt;&lt;script&gt;">x</p>')).toBe('<p title="&quot;&gt;&lt;script&gt;">x</p>')
  })

  it('closes what is left open and ignores end tags that close nothing', () => {
    expect(clean('<div><p>One<p>Two</div></span>')).toBe('<div><p>One</p><p>Two</p></div>')
    expect(clean('<ul><li>a<li>b</ul>')).toBe('<ul><li>a</li><li>b</li></ul>')
  })

  // What a browser would build differently from the elements given would make a framework's hydration mismatch, and
  // put edit mode's markers on the wrong nodes (decision 0017): the tree's own nesting rules apply.
  it('gives only elements a browser builds as they are: the tree\'s nesting rules, as a browser applies them', () => {
    // A link in a link: unwrapped (no interactive content in a link), its text kept.
    expect(clean('<a href="/a">one <a href="/b">two</a> three</a>')).toBe('<a href="/a">one two three</a>')
    // A block in a paragraph closes it, as in a browser.
    expect(clean('<p>Intro<div>Block</div>after</p>')).toBe('<p>Intro</p><div>Block</div>after')
    // Rows and cells straight in a table get the row group and row a browser adds; text between rows is left out.
    expect(clean('<table> <td>a</td><td>b</td> <tr><th>c</th></tr></table>')).toBe('<table><tbody><tr><td>a</td><td>b</td></tr><tr><th>c</th></tr></tbody></table>')
    expect(clean('<table><caption>T</caption><tr><td>x</td></tr><tbody><tr><td>y</td></tr></tbody></table>'))
      .toBe('<table><caption>T</caption><tbody><tr><td>x</td></tr></tbody><tbody><tr><td>y</td></tr></tbody></table>')
    // A list item outside a list, a term outside a description list, text between a list's items: not kept as such.
    expect(clean('<li>loose</li><dt>term</dt><ul> <li>a</li> stray <li>b</li></ul>')).toBe('looseterm<ul><li>a</li><li>b</li></ul>')
    // A heading in a table header cell, a summary outside its details, a disclosure in a link.
    expect(clean('<table><tr><th><h2>H</h2></th></tr></table><summary>S</summary><a href="/x"><details>D</details></a>'))
      .toBe('<table><tbody><tr><th>H</th></tr></tbody></table>S<a href="/x">D</a>')
    const result = sanitizeEmbed('<a href="/a"><a href="/b">x</a></a><p><div>y</div></p>')
    expect(result.removed).toEqual(expect.arrayContaining(['<a> where it can\'t stand']))
  })

  it('obeys where the embed itself stands', () => {
    const inParagraph = placeInside(TOP, { id: 'p', type: 'element', tag: 'p' }, 'children')
    expect(toHtml(sanitizeEmbed('<div><b>Bold</b> text</div><p>More</p>', { place: inParagraph }).nodes)).toBe('<b>Bold</b> textMore')
    const inLink = placeInside(TOP, { id: 'a', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/x' } } }, 'children')
    expect(toHtml(sanitizeEmbed('<a href="/y">inner</a> <span>ok</span>', { place: inLink }).nodes)).toBe('inner <span>ok</span>')
  })

  it('stays within its limits', () => {
    const deep = '<div>'.repeat(MAX_EMBED_DEPTH + 20) + 'x'
    const out = clean(deep)
    expect(out.match(/<div>/g)?.length).toBe(MAX_EMBED_DEPTH)
    expect(out).toContain('x')
    const many = sanitizeEmbed('<b>x</b>'.repeat(MAX_EMBED_NODES))
    expect(many.removed.some(entry => entry.startsWith('everything past'))).toBe(true)
    expect(sanitizeEmbed('a'.repeat(25_000)).removed).toContain('the text past 20,000 characters')
  })

  it('survives any input: random fragments of the vectors never get through', () => {
    let seed = 7
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
    const pieces = VECTORS.flatMap(vector => vector.split(/(?=[<>"'= ])/))
    for (let run = 0; run < 2000; run++) {
      let html = ''
      const length = 1 + Math.floor(random() * 12)
      for (let index = 0; index < length; index++) html += pieces[Math.floor(random() * pieces.length)]
      assertInert(html)
    }
  })
})

describe('tokenize', () => {
  it('reads tags, attributes and text as a browser does', () => {
    expect(tokenize('<A HREF=x Title=\'y\' data-z="1 2">t</a>')).toEqual([
      { type: 'start', name: 'a', attributes: [['href', 'x'], ['title', 'y'], ['data-z', '1 2']], selfClosing: false },
      { type: 'text', text: 't' },
      { type: 'end', name: 'a' }
    ])
    expect(tokenize('a < b <3 </ >c')).toEqual([{ type: 'text', text: 'a < b <3 c' }])
    // The first of an attribute given twice counts.
    expect(tokenize('<p id="a" id="b">')[0]).toMatchObject({ attributes: [['id', 'a']] })
  })

  it('runs raw text elements to their own end tag', () => {
    expect(tokenize('<script>a</b>"</script >c').map(token => token.type)).toEqual(['start', 'text', 'end', 'text'])
    expect(tokenize('<textarea>&lt;x</textarea>')[1]).toEqual({ type: 'text', text: '<x' })
  })

  it('decodes character references once', () => {
    expect(decodeEntities('&amp;lt; &#x3C; &#60 &colon; &nope;')).toBe('&lt; < < : &nope;')
  })

  it('decodes the accented letters and symbols of HTML 4 in text and attribute values, and the forms without ;', () => {
    expect(tokenize('<p title="&euml;&eacute;&uuml;&szlig;">financi&euml;le &eacute;tude, Gr&uuml;&szlig;e &alpha; &rarr; &hearts;</p>')).toEqual([
      { type: 'start', name: 'p', attributes: [['title', 'ëéüß']], selfClosing: false },
      { type: 'text', text: 'financiële étude, Grüße α → ♥' },
      { type: 'end', name: 'p' }
    ])
    // Without the `;`, as browsers read text: the HTML 4 Latin-1 names only, the longest that fits.
    expect(decodeEntities('caf&eacute caf&eacute! &copy2026 &notin; &notit &ampx')).toBe('café café! ©2026 ∉ ¬it &x')
    // In an attribute value a name without `;` followed by a letter, digit or `=` stays, as in a query string.
    expect(tokenize('<a href="/?a=1&copy=2&amp=3&not">')[0]).toMatchObject({ attributes: [['href', '/?a=1&copy=2&amp=3¬']] })
  })
})
