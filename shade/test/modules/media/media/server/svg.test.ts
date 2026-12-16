import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MAX_SVG_BYTES, SVG_REFUSALS, type SvgRefusal } from '../../../../../modules/media/media/shared/media.ts'
import { createVariants, readImageInfo } from '../../../../../modules/media/media/server/images.ts'
import { checkSvg, looksLikeXml } from '../../../../../modules/media/media/server/svg.ts'

/*
 * The SVG check against a corpus: files that must pass (logos as Figma, Illustrator, Sketch and a hand export them)
 * and hostile files, one or more per refused feature, with encoding tricks, case variations, namespaced attributes,
 * CDATA and entity tricks.
 */

const NS = 'xmlns="http://www.w3.org/2000/svg"'
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"'
const bytes = (text: string) => new TextEncoder().encode(text)
const check = (text: string | Uint8Array) => checkSvg(typeof text === 'string' ? bytes(text) : text)
/** An SVG around `inner`, with a size. */
const svg = (inner: string, attributes = '') => `<svg ${NS} ${XLINK} viewBox="0 0 24 24"${attributes ? ` ${attributes}` : ''}>${inner}</svg>`

/** A 1 × 1 PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const SVG_IN_BASE64 = Buffer.from(`<svg ${NS} onload="alert(1)"/>`).toString('base64')

const FIGMA = `<svg width="120" height="40" viewBox="0 0 120 40" fill="none" ${NS} ${XLINK}>
<g clip-path="url(#clip0_1_2)">
<rect width="120" height="40" rx="8" fill="#171717"/>
<path d="M10 10h20v20H10z" fill="url(#paint0_linear_1_2)"/>
<rect x="40" y="8" width="24" height="24" fill="url(#pattern0_1_2)"/>
<g filter="url(#filter0_d_1_2)">
<circle cx="90" cy="20" r="8" fill="white"/>
</g>
</g>
<defs>
<filter id="filter0_d_1_2" x="78" y="10" width="24" height="24" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
<feFlood flood-opacity="0" result="BackgroundImageFix"/>
<feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/>
<feOffset dy="2"/>
<feGaussianBlur stdDeviation="2"/>
<feComposite in2="hardAlpha" operator="out"/>
<feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0"/>
<feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow_1_2"/>
<feBlend mode="normal" in="SourceGraphic" in2="effect1_dropShadow_1_2" result="shape"/>
</filter>
<pattern id="pattern0_1_2" patternContentUnits="objectBoundingBox" width="1" height="1">
<use xlink:href="#image0_1_2" transform="scale(1)"/>
</pattern>
<linearGradient id="paint0_linear_1_2" x1="10" y1="10" x2="30" y2="30" gradientUnits="userSpaceOnUse">
<stop stop-color="#E5E5E5"/>
<stop offset="1" stop-color="#737373"/>
</linearGradient>
<clipPath id="clip0_1_2">
<rect width="120" height="40" fill="white"/>
</clipPath>
<image id="image0_1_2" width="1" height="1" xlink:href="data:image/png;base64,${PNG}"/>
</defs>
</svg>
`

const ILLUSTRATOR = `<?xml version="1.0" encoding="UTF-8"?>
<svg id="Layer_1" data-name="Layer 1" ${NS} viewBox="0 0 200 60">
  <defs>
    <style>
      .cls-1 {
        fill: #231f20;
      }

      .cls-2 {
        fill: url(#linear-gradient);
      }

      @media (prefers-color-scheme: dark) {
        .cls-1 { fill: #fafafa; }
      }
    </style>
    <linearGradient id="linear-gradient" x1="0" y1="30" x2="60" y2="30" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#e5e5e5"/>
      <stop offset="1" stop-color="#171717"/>
    </linearGradient>
  </defs>
  <path class="cls-2" d="M0,0H60V60H0Z"/>
  <polygon class="cls-1" points="80 10 120 10 100 50 80 10"/>
</svg>
`

const ILLUSTRATOR_LEGACY = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 24.0.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg version="1.1" id="Layer_1" ${NS} ${XLINK} x="0px" y="0px"
\t viewBox="0 0 100 100" style="enable-background:new 0 0 100 100;" xml:space="preserve">
<style type="text/css">
<![CDATA[
\t.st0{fill:#FFFFFF;}
\t.st1{fill:none;stroke:#171717;stroke-width:2;stroke-miterlimit:10;}
]]>
</style>
<g>
\t<rect class="st0" width="100" height="100"/>
\t<circle class="st1" cx="50" cy="50" r="40"/>
</g>
</svg>
`

const SKETCH = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="24px" height="24px" viewBox="0 0 24 24" version="1.1" ${NS} ${XLINK}>
    <!-- Generator: Sketch 64 (93537) - https://sketch.com -->
    <title>icon/arrow</title>
    <desc>Created with Sketch.</desc>
    <g id="Page-1" stroke="none" stroke-width="1" fill="none" fill-rule="evenodd">
        <polyline id="Path" stroke="#171717" stroke-linecap="round" points="4 12 20 12 14 6"/>
    </g>
</svg>
`

const HAND_WRITTEN = `\uFEFF<s:svg xmlns:s="http://www.w3.org/2000/svg" width="160" role="img" aria-labelledby="t" viewBox="0 0 160 40">
  <s:title id="t">Voorbeeld &amp; Co</s:title>
  <s:text x="0" y="30" font-family="Geist, sans-serif" font-size="24" fill="#171717">Voorbeeld &#x26; Co</s:text>
  <s:text x="0" y="38"><![CDATA[<script>alert(1)</script> is only text here]]></s:text>
  <s:circle cx="150" cy="20" r="6" fill="#737373">
    <s:animateTransform attributeName="transform" type="rotate" from="0 150 20" to="360 150 20" dur="1s" repeatCount="indefinite"/>
    <s:animate attributeName="fill-opacity" values="1;0.2;1" dur="2s" begin="click" repeatCount="indefinite"/>
    <s:set attributeName="fill" to="url(#g)" begin="2s"/>
  </s:circle>
  <s:radialGradient id="g"><s:stop offset="0" stop-color="#fff"/></s:radialGradient>
</s:svg>
`

describe('SVG files that must pass', () => {
  it.each([
    ['a Figma export (filters, a pattern with a picture inside, xlink)', FIGMA, { width: 120, height: 40 }],
    ['an Illustrator export (a style element, @media)', ILLUSTRATOR, { width: 200, height: 60 }],
    ['an older Illustrator export (a generator comment, CDATA, xml:space)', ILLUSTRATOR_LEGACY, { width: 100, height: 100 }],
    ['a Sketch export (title, desc, px sizes)', SKETCH, { width: 24, height: 24 }],
    ['a hand-written logo (byte order mark, prefixed SVG namespace, entities, animation, CDATA text)', HAND_WRITTEN, { width: 160, height: 40 }]
  ])('%s', (_, text, size) => {
    expect(check(text)).toEqual({ ok: true, ...size })
  })

  it('takes its size from the width and height, or the viewBox', () => {
    expect(check(`<svg ${NS} width="48" height="16"/>`)).toEqual({ ok: true, width: 48, height: 16 })
    expect(check(`<svg ${NS} viewBox="0,0,223.9,53"/>`)).toEqual({ ok: true, width: 224, height: 53 })
    expect(check(`<svg ${NS} width="100%" viewBox="0 0 30 10" height="20"/>`)).toEqual({ ok: true, width: 60, height: 20 })
    expect(check(`<svg ${NS} width="100%" height="100%" viewBox="0 0 30 10"/>`)).toEqual({ ok: true, width: 30, height: 10 })
  })

  it('takes PNG, JPEG and WebP pictures inside an image, nothing else', () => {
    expect(check(svg(`<image href="data:image/png;base64,${PNG}" width="1" height="1"/>`)).ok).toBe(true)
    expect(check(svg(`<image href="data:image/jpeg;base64,${Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]).toString('base64')}"/>`)).ok).toBe(true)
    expect(check(svg(`<feImage href="data:image/webp;base64,${Buffer.from('RIFF\0\0\0\0WEBPVP8 ').toString('base64')}"/>`)).ok).toBe(true)
  })
})

/** Hostile files: each must be refused, for the reason given. */
const HOSTILE: [string, string | Uint8Array, SvgRefusal][] = [
  // Scripts, in any case or namespace prefix.
  ['a script element', svg('<script>alert(1)</script>'), 'script'],
  ['a script element in capitals', svg('<SCRIPT>alert(1)</SCRIPT>'), 'script'],
  ['a script element with the SVG prefix', svg('<svg:script xmlns:svg="http://www.w3.org/2000/svg">alert(1)</svg:script>'), 'script'],
  ['a script with an external source', svg('<script href="https://example.org/x.js"/>'), 'script'],
  ['a script in the XHTML namespace', svg('<h:script xmlns:h="http://www.w3.org/1999/xhtml">alert(1)</h:script>'), 'namespace'],
  // Event attributes.
  ['onload on the root', `<svg ${NS} viewBox="0 0 1 1" onload="alert(1)"/>`, 'event'],
  ['onLoad in mixed case', svg('<rect onLoad="alert(1)"/>'), 'event'],
  ['ONCLICK in capitals', svg('<rect ONCLICK="alert(1)"/>'), 'event'],
  ['onbegin on an animation', svg('<animate attributeName="x" onbegin="alert(1)"/>'), 'event'],
  ['an event attribute with an xlink prefix', svg('<rect xlink:onclick="alert(1)"/>'), 'event'],
  ['an event attribute with whitespace around =', svg('<rect onmouseover\n=\n"alert(1)"/>'), 'event'],
  // Other documents.
  ['foreignObject', svg('<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>'), 'foreignObject'],
  ['foreignobject in lower case', svg('<foreignobject/>'), 'foreignObject'],
  ['an iframe', svg('<iframe src="https://example.org"/>'), 'embedded'],
  ['an embed', svg('<embed src="x.swf"/>'), 'embedded'],
  ['an object', svg('<object data="x.html"/>'), 'embedded'],
  // Links outside the file.
  ['use of an external file', svg('<use href="https://example.org/sprite.svg#a"/>'), 'external'],
  ['use of a relative file with xlink', svg('<use xlink:href="sprite.svg#icon"/>'), 'external'],
  ['use with a protocol-relative address', svg('<use href="//example.org/a.svg#a"/>'), 'external'],
  ['an image from outside', svg('<image href="https://example.org/a.png"/>'), 'external'],
  ['a gradient inheriting from another file', svg('<linearGradient id="g" href="other.svg#g"/>'), 'external'],
  ['a feImage of another file', svg('<filter><feImage href="https://example.org/a.png"/></filter>'), 'external'],
  ['xlink:href through another prefix bound to XLink', svg('<use x:href="https://example.org/a.svg#a" xmlns:x="http://www.w3.org/1999/xlink"/>'), 'external'],
  ['url() to outside in a fill', svg('<rect fill="url(https://example.org/a.svg#g)"/>'), 'external'],
  ['url() with quotes and spaces', svg('<rect filter="url( &quot;//example.org/f.svg#f&quot; )"/>'), 'external'],
  ['url() in a style attribute', svg('<rect style="fill: url(\'https://example.org/a#b\')"/>'), 'external'],
  ['URL() in capitals', svg('<rect fill="URL(https://example.org/a)"/>'), 'external'],
  ['url() in a style element', svg('<style>rect { fill: url(https://example.org/a#g) }</style>'), 'external'],
  ['@import in a style element', svg('<style>@import url(https://example.org/x.css);</style>'), 'external'],
  ['@IMPORT in capitals with a string', svg('<style>@IMPORT "x.css";</style>'), 'external'],
  ['@import in a style attribute', svg('<rect style="@import \'x.css\'"/>'), 'external'],
  ['image-set() in CSS', svg('<style>.a { fill: image-set("x.png" 1x) }</style>'), 'external'],
  ['an animation that sets a fill to outside', svg('<set attributeName="fill" to="url(https://example.org/a#g)"/>'), 'external'],
  // Animations of links and events.
  ['animate of href', svg('<g><animate attributeName="href" to="https://example.org"/></g>'), 'animation'],
  ['animate of xlink:href', svg('<use href="#a"><animate attributeName="xlink:href" values="#a;#b"/></use>'), 'animation'],
  ['set of an event attribute', svg('<set attributeName="onmouseover" to="alert(1)"/>'), 'animation'],
  ['set of HREF in capitals', svg('<set attributeName="HREF" to="#x"/>'), 'animation'],
  ['animate of style', svg('<animate attributeName="style" to="fill:red"/>'), 'animation'],
  ['animate of an attribute off the list', svg('<animate attributeName="srcdoc" to="x"/>'), 'animation'],
  ['set of the attributeName of an animation', svg('<set attributeName="fill" to="red"><set attributeName="attributeName" to="href"/></set>'), 'animation'],
  ['set of the media of a style element', svg('<style><set attributeName="media" to="print"/></style>'), 'animation'],
  ['an animation inside an animation', svg('<animate attributeName="x" to="1"><set attributeName="y" to="2"/></animate>'), 'animation'],
  ['an animation inside a style element', svg('<style><set attributeName="fill" to="red"/></style>'), 'animation'],
  // javascript: and data: addresses, however written.
  ['a javascript: link', svg('<use href="javascript:alert(1)"/>'), 'scriptUrl'],
  ['a javascript: link written with references', svg('<use href="&#106;&#x61;vascript:alert(1)"/>'), 'scriptUrl'],
  ['a javascript: link split by a tab and spaced', svg('<use href=" java&#x09;script:alert(1)"/>'), 'scriptUrl'],
  ['a JaVaScRiPt: link', svg('<use xlink:href="JaVaScRiPt:alert(1)"/>'), 'scriptUrl'],
  ['a vbscript: link', svg('<use href="vbscript:msgbox(1)"/>'), 'scriptUrl'],
  ['an SVG picture inside an image', svg(`<image href="data:image/svg+xml;base64,${SVG_IN_BASE64}"/>`), 'scriptUrl'],
  ['an SVG claiming to be a PNG', svg(`<image href="data:image/png;base64,${SVG_IN_BASE64}"/>`), 'scriptUrl'],
  ['an HTML data: address', svg('<image href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;"/>'), 'scriptUrl'],
  ['a data: address in a fill', svg('<rect fill="url(data:image/svg+xml,x)"/>'), 'scriptUrl'],
  ['a data: address in CSS', svg('<style>.a{fill:url( data:image/png;base64,AAAA )}</style>'), 'scriptUrl'],
  ['a javascript: value of an animation', svg('<animate attributeName="fill" values="red;javascript:alert(1)"/>'), 'scriptUrl'],
  // DOCTYPE and entities (external entities, billion laughs).
  ['a DOCTYPE', `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">${svg('')}`, 'doctype'],
  ['a doctype in lower case', `<!doctype svg>${svg('')}`, 'doctype'],
  ['an external entity (XXE)', `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${svg('<text>&xxe;</text>')}`, 'doctype'],
  ['billion laughs', `<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>${svg('<text>&b;</text>')}`, 'doctype'],
  ['an ENTITY declaration inside the root', svg('<!ENTITY x "y">'), 'doctype'],
  ['an undeclared entity', svg('<text>&nbsp;</text>'), 'malformed'],
  ['an entity without its semicolon', svg('<text>&amp</text>'), 'malformed'],
  // Processing instructions.
  ['an xml-stylesheet instruction', `<?xml version="1.0"?><?xml-stylesheet href="https://example.org/x.css" type="text/css"?>${svg('')}`, 'instruction'],
  ['a PHP instruction', svg('<?php echo 1; ?>'), 'instruction'],
  ['an XML declaration not at the start', ` <?xml version="1.0"?>${svg('')}`, 'instruction'],
  // Encodings.
  ['UTF-16 with a byte order mark', new Uint8Array([0xFF, 0xFE, ...Buffer.from(svg(''), 'utf16le')]), 'encoding'],
  ['UTF-16 without a byte order mark', new Uint8Array(Buffer.from(svg(''), 'utf16le')), 'malformed'],
  ['a declared encoding other than UTF-8', `<?xml version="1.0" encoding="ISO-8859-1"?>${svg('')}`, 'encoding'],
  ['bytes that are not UTF-8', new Uint8Array([...bytes(svg('<text>')), 0xC0, 0xBC, ...bytes('script</text>')]), 'encoding'],
  ['a NUL character', svg('<text>a\u0000b</text>'), 'malformed'],
  ['a NUL character as a reference', svg('<rect id="a&#0;b"/>'), 'malformed'],
  // Malformed XML.
  ['an unclosed element', `<svg ${NS} viewBox="0 0 1 1"><g>`, 'malformed'],
  ['crossed elements', svg('<g><text></g></text>'), 'malformed'],
  ['an unquoted attribute', svg('<rect width=10/>'), 'malformed'],
  ['an attribute twice', svg('<rect fill="red" fill="url(https://example.org)"/>'), 'malformed'],
  ['attributes without whitespace between them', svg('<rect x="1"y="2"/>'), 'malformed'],
  ['a < in an attribute value', svg('<rect id="a<b"/>'), 'malformed'],
  ['a second root', `${svg('')}<svg ${NS}/>`, 'malformed'],
  ['text after the root', `${svg('')}hello`, 'malformed'],
  ['-- inside a comment', svg('<!-- a -- b -->'), 'malformed'],
  ['an unclosed comment', svg('<!-- <script>alert(1)</script>'), 'malformed'],
  [']]> in text', svg('<text>a]]>b</text>'), 'malformed'],
  ['an undeclared prefix', svg('<x:g/>'), 'malformed'],
  ['nesting 300 deep', svg('<g>'.repeat(300) + '</g>'.repeat(300)), 'malformed'],
  // CDATA tricks.
  ['CDATA outside a text element', svg('<g><![CDATA[<script>alert(1)</script>]]></g>'), 'malformed'],
  ['CDATA that closes the style element', svg('<style><![CDATA[</style><script>alert(1)</script>]]></style>'), 'style'],
  ['@import hidden in CDATA', svg('<style><![CDATA[@import url(https://example.org/x.css);]]></style>'), 'external'],
  ['a < written as a reference in CSS', svg('<style>&lt;/style&gt;&lt;script&gt;</style>'), 'style'],
  // Namespaces.
  ['the XHTML namespace on the root', '<svg xmlns="http://www.w3.org/1999/xhtml" viewBox="0 0 1 1"/>', 'namespace'],
  ['no namespace on the root', '<svg viewBox="0 0 1 1"/>', 'namespace'],
  ['xlink bound to another namespace', `<svg ${NS} xmlns:xlink="https://example.org/xlink" viewBox="0 0 1 1"/>`, 'namespace'],
  ['XML Events', svg('<g xmlns:ev="http://www.w3.org/2001/xml-events" ev:event="click"/>'), 'namespace'],
  ['Inkscape attributes', svg('<g xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:label="Layer 1"/>'), 'namespace'],
  ['xml:base', svg('<g xml:base="https://example.org/"/>'), 'attribute'],
  ['an attribute in the SVG namespace', svg('<rect s:fill="red" xmlns:s="http://www.w3.org/2000/svg"/>'), 'attribute'],
  // Elements and attributes off the list, case variations.
  ['an a element', svg('<a xlink:href="javascript:alert(1)"><text>x</text></a>'), 'element'],
  ['a handler element', svg('<handler type="application/ecmascript">alert(1)</handler>'), 'element'],
  ['a cursor element', svg('<cursor href="https://example.org/c.png"/>'), 'element'],
  ['a font-face element', svg('<font-face/>'), 'element'],
  ['an html element', svg('<html/>'), 'element'],
  ['a root Svg in another case', `<Svg ${NS} viewBox="0 0 1 1"/>`, 'notSvg'],
  ['a root that is not svg', `<g ${NS}/>`, 'notSvg'],
  ['VIEWBOX in capitals', `<svg ${NS} VIEWBOX="0 0 1 1"/>`, 'attribute'],
  ['an attribute off the list', svg('<rect srcdoc="x"/>'), 'attribute'],
  ['formaction', svg('<rect formaction="javascript:alert(1)"/>'), 'attribute'],
  // CSS.
  ['a CSS escape', svg('<rect style="fill:red;\\66ill:url(https://example.org)"/>'), 'style'],
  ['a CSS escape in a presentation attribute', svg('<rect fill="u\\72l(https://example.org/a)"/>'), 'style'],
  ['@font-face', svg('<style>@font-face { font-family: x; src: local(x) }</style>'), 'style'],
  ['expression()', svg('<rect style="width: expression(alert(1))"/>'), 'style'],
  ['-moz-binding', svg('<style>.a { -moz-binding: url(#x) }</style>'), 'style'],
  ['an unclosed CSS comment', svg('<style>/* x</style>'), 'style'],
  // A file that stops, or has nothing where something is expected.
  ['an XML declaration cut off after its name', '<?xml', 'instruction'],
  ['an instruction without a name', `<? ?>${svg('')}`, 'instruction'],
  ['CDATA before the root', `<![CDATA[x]]>${svg('')}`, 'malformed'],
  ['a <! that is no comment, CDATA or declaration', `<!x>${svg('')}`, 'malformed'],
  ['an end tag cut off at the end of the file', `<svg ${NS} viewBox="0 0 1 1"></svg`, 'malformed'],
  ['an empty file', '', 'notSvg'],
  ['a file of one comment', '<!-- nothing here -->', 'notSvg'],
  // Size.
  ['no width, height or viewBox', `<svg ${NS}/>`, 'size'],
  ['a width in percent without a viewBox', `<svg ${NS} width="100%" height="100%"/>`, 'size'],
  ['a giant width', `<svg ${NS} width="1e9" height="1"/>`, 'size'],
  ['more than the size limit', svg(`<desc>${'a'.repeat(MAX_SVG_BYTES)}</desc>`), 'tooLarge']
]

describe('hostile SVG files', () => {
  it.each(HOSTILE)('refuses %s', (_, text, reason) => {
    const result = check(text)
    expect(result).toMatchObject({ ok: false, reason })
  })

  it('covers every reason it can give', () => {
    const covered = new Set(HOSTILE.map(([, , reason]) => reason))
    expect(SVG_REFUSALS.filter(reason => !covered.has(reason))).toEqual([])
  })

  it('names what it refused and where', () => {
    expect(check(`<svg ${NS} viewBox="0 0 1 1">\n<g>\n<rect onclick="x"/></g></svg>`)).toEqual({ ok: false, reason: 'event', name: 'onclick', line: 3 })
    expect(check(svg('<script/>'))).toMatchObject({ name: 'script' })
  })
})

describe('the admin texts', () => {
  it('has a text for every reason, in English and Dutch', () => {
    for (const language of ['en', 'nl']) {
      const texts = JSON.parse(readFileSync(new URL(`../../../../../modules/media/media/admin/locales/${language}.json`, import.meta.url), 'utf8')) as { media: { errors: { svg: Record<string, string> } } }
      expect(Object.keys(texts.media.errors.svg).sort()).toEqual([...SVG_REFUSALS].sort())
    }
  })
})

describe('the image library and SVG', () => {
  it('never reads an SVG or other XML, which is kept as it is', async () => {
    expect(looksLikeXml(bytes(FIGMA))).toBe(true)
    expect(looksLikeXml(bytes(`\uFEFF \n${svg('')}`))).toBe(true)
    expect(looksLikeXml(new Uint8Array([0xFF, 0xD8, 0xFF]))).toBe(false)
    expect(await readImageInfo(bytes(FIGMA))).toBeNull()
    await expect(createVariants(bytes(FIGMA), { mime: 'image/svg+xml', width: 120, height: 40 }, [320])).rejects.toThrow(/never resized/)
  })
})
