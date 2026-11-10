import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { createVariants, readImageInfo, stripMetadata } from '../../../../features/media/server/images.ts'

const solid = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } })

/** A 40 × 20 JPEG stored sideways (EXIF orientation 6: displayed as 20 × 40) with identifying EXIF. */
async function sidewaysPhoto(): Promise<Uint8Array> {
  return new Uint8Array(await solid(40, 20)
    .jpeg()
    .withExif({ IFD0: { Copyright: 'secret camera', Artist: 'someone' } })
    .withMetadata({ orientation: 6 })
    .toBuffer())
}

describe('images', () => {
  it('sniffs the type from the bytes and applies EXIF orientation', async () => {
    expect(await readImageInfo(await sidewaysPhoto())).toEqual({ mime: 'image/jpeg', width: 20, height: 40 })
    expect(await readImageInfo(new Uint8Array(await solid(8, 6).png().toBuffer()))).toEqual({ mime: 'image/png', width: 8, height: 6 })
    expect(await readImageInfo(new Uint8Array(await solid(8, 6).avif().toBuffer()))).toMatchObject({ mime: 'image/avif' })
  })

  it('returns null for data that is not an image', async () => {
    expect(await readImageInfo(new TextEncoder().encode('<svg onload="alert(1)"></svg>'))).toBeNull()
    expect(await readImageInfo(new Uint8Array([0xff, 0xd8, 0xff, 0x00]))).toBeNull()
  })

  it('strips EXIF and bakes the orientation in', async () => {
    const stripped = await stripMetadata(await sidewaysPhoto(), 'image/jpeg')
    const metadata = await sharp(stripped).metadata()
    expect(metadata.exif).toBeUndefined()
    expect(metadata.orientation).toBeUndefined()
    expect([metadata.width, metadata.height]).toEqual([20, 40])
    expect(Buffer.from(stripped).includes('secret camera')).toBe(false)
  })

  it('keeps GIF animation', async () => {
    const frame = (color: string) => sharp({ create: { width: 10, height: 10, channels: 4, background: color } }).png().toBuffer()
    const animated = new Uint8Array(await sharp(await Promise.all(['#f00', '#0f0', '#00f'].map(frame)), { join: { animated: true } })
      .gif({ loop: 0 })
      .toBuffer())
    const stripped = await stripMetadata(animated, 'image/gif')
    expect((await sharp(stripped, { animated: true }).metadata()).pages).toBe(3)
    expect(await readImageInfo(stripped)).toEqual({ mime: 'image/gif', width: 10, height: 10 })
    expect(await createVariants(stripped, { mime: 'image/gif', width: 10, height: 10 }, [320])).toEqual([])
  })

  it('creates variants without upscaling, plus the original width', async () => {
    const data = new Uint8Array(await solid(1000, 500).jpeg().toBuffer())
    const variants = await createVariants(data, { mime: 'image/jpeg', width: 1000, height: 500 }, [320, 640, 960, 1280])
    expect(variants.map(v => `${v.width}x${v.height}.${v.format}`)).toEqual([
      '320x160.avif', '320x160.webp',
      '640x320.avif', '640x320.webp',
      '960x480.avif', '960x480.webp',
      '1000x500.avif', '1000x500.webp'
    ])
    const webp = await sharp(variants[1]!.data).metadata()
    expect([webp.format, webp.width, webp.height]).toEqual(['webp', 320, 160])
  })
})
