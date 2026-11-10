import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SVG_CSP } from '@shadestack/core/schema'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import { testRuntime } from '../../testing/runtime.ts'

/* The headers of the local storage's files (`/uploads/*`): an SVG with its sandbox policy, every file with nosniff. */
let base: string

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'shade-uploads-'))
  mkdirSync(join(base, 'media'), { recursive: true })
  writeFileSync(join(base, 'media', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>')
  writeFileSync(join(base, 'media', 'photo.png'), 'png')
  writeFileSync(join(base, 'media', 'prijslijst.pdf'), '%PDF-')
  writeFileSync(join(base, 'media', 'font.woff2'), 'wOF2')
  writeFileSync(join(base, 'media', 'page.html'), '<script>alert(1)</script>')
  writeFileSync(join(base, 'media', 'clip.mp4'), 'mp4')
  writeFileSync(join(base, 'media', 'captions.vtt'), 'WEBVTT\n\n00:00.000 --> 00:01.000\n<script>alert(1)</script>')
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

// postgres.js connects lazily: none of these requests touches the database.
const api = () => createApp(Object.assign(testRuntime({ STORAGE_DRIVER: 'local', STORAGE_LOCAL_ROOT: base }), { siteOrigin: async () => 'https://www.example.test', adminFrames: async () => [] }))

describe('/uploads', () => {
  it('serves an SVG as an image, with the SVG policy: no script, no outside loads, a sandbox of its own', async () => {
    const response = await api().request('/uploads/media/logo.svg')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^image\/svg\+xml/)
    expect(response.headers.get('content-security-policy')).toBe(SVG_CSP)
    expect(SVG_CSP).toBe('default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; sandbox')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('keeps the other kinds\' headers, and serves no other files', async () => {
    const app = api()
    const png = await app.request('/uploads/media/photo.png')
    expect(png.headers.get('content-security-policy')).toBe('default-src \'none\'')
    expect(png.headers.get('x-content-type-options')).toBe('nosniff')
    expect((await app.request('/uploads/media/prijslijst.pdf')).headers.get('content-security-policy')).toBeNull()
    expect((await app.request('/uploads/media/font.woff2')).headers.get('access-control-allow-origin')).toBe('*')
    expect((await app.request('/uploads/media/page.html')).status).toBe(404)
  })

  it('serves a video for the browser\'s player, and captions as text/vtt that never runs as a page', async () => {
    const app = api()
    const video = await app.request('/uploads/media/clip.mp4')
    expect(video.headers.get('content-type')).toBe('video/mp4')
    expect(video.headers.get('content-security-policy')).toBeNull()
    expect(video.headers.get('x-content-type-options')).toBe('nosniff')
    const captions = await app.request('/uploads/media/captions.vtt')
    expect(captions.status).toBe(200)
    expect(captions.headers.get('content-type')).toBe('text/vtt; charset=utf-8')
    expect(captions.headers.get('x-content-type-options')).toBe('nosniff')
    expect(captions.headers.get('content-security-policy')).toBe('default-src \'none\'')
    expect(captions.headers.get('access-control-allow-origin')).toBe('*')
    expect((await app.request('/uploads/media/missing.vtt')).status).toBe(404)
  })
})
