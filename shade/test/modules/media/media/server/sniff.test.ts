import { describe, expect, it } from 'vitest'
import { isMp3, isMp4Video, isWebm, isWebVtt, sniffPlayable } from '../../../../../modules/media/media/server/sniff.ts'

const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap(part => typeof part === 'string' ? [...new TextEncoder().encode(part)] : part))

describe('sniffing video, audio and captions', () => {
  it('knows an MP4 video by its ftyp box and a video brand, never audio-only or QuickTime', () => {
    expect(isMp4Video(bytes([0, 0, 0, 0x20], 'ftypisom', [0, 0, 2, 0]))).toBe(true)
    expect(isMp4Video(bytes([0, 0, 0, 0x20], 'ftypmp42'))).toBe(true)
    expect(isMp4Video(bytes([0, 0, 0, 0x20], 'ftypM4A '))).toBe(false)
    expect(isMp4Video(bytes([0, 0, 0, 0x20], 'ftypqt  '))).toBe(false)
    expect(isMp4Video(bytes([0, 0, 0, 0x20], 'ftypavif'))).toBe(false)
    expect(isMp4Video(bytes('ftypisom    '))).toBe(false)
  })

  it('knows WebM by its EBML header with the DocType webm, not Matroska', () => {
    const header = (docType: string) => bytes([0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x80 + docType.length], docType, [0, 0, 0, 0])
    expect(isWebm(header('webm'))).toBe(true)
    expect(isWebm(header('matroska'))).toBe(false)
    expect(isWebm(bytes([0x1A, 0x45, 0xDF, 0xA4], 'webm webm webm webm'))).toBe(false)
  })

  it('knows an MP3 by its ID3 tag or a Layer III frame header', () => {
    expect(isMp3(bytes('ID3', [4, 0, 0, 0]))).toBe(true)
    expect(isMp3(bytes([0xFF, 0xFB, 0x90, 0x64]))).toBe(true)
    // AAC (layer 0), a JPEG, a reserved version or a bad bitrate are not.
    expect(isMp3(bytes([0xFF, 0xF1, 0x50, 0x80]))).toBe(false)
    expect(isMp3(bytes([0xFF, 0xD8, 0xFF, 0xE0]))).toBe(false)
    expect(isMp3(bytes([0xFF, 0xEB, 0x90, 0x64]))).toBe(false)
    expect(isMp3(bytes([0xFF, 0xFB, 0xF0, 0x64]))).toBe(false)
  })

  it('knows WebVTT: UTF-8 text starting with WEBVTT, after an optional byte order mark', () => {
    expect(isWebVtt(bytes('WEBVTT'))).toBe(true)
    expect(isWebVtt(bytes('WEBVTT - Nederlands\n\n00:00.000 --> 00:01.000\nHallo, wereld'))).toBe(true)
    expect(isWebVtt(bytes([0xEF, 0xBB, 0xBF], 'WEBVTT\r\n'))).toBe(true)
    expect(isWebVtt(bytes('WEBVTTX'))).toBe(false)
    expect(isWebVtt(bytes('<html>WEBVTT'))).toBe(false)
    expect(isWebVtt(bytes('WEBVTT\n', [0xC3, 0x28]))).toBe(false)
  })

  it('gives the type, never trusting a name', () => {
    expect(sniffPlayable(bytes('WEBVTT\n'))).toBe('text/vtt')
    expect(sniffPlayable(bytes('ID3', [4, 0, 0, 0]))).toBe('audio/mpeg')
    expect(sniffPlayable(bytes('%PDF-1.7'))).toBeNull()
  })
})
