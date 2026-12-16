import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getLogo,
  logoFileError,
  MAX_LOGO_BYTES,
  readLogoFile,
  saveLogo,
} from './logo'

const { fieldApiJson } = vi.hoisted(() => ({ fieldApiJson: vi.fn() }))
vi.mock('../api', () => ({ fieldApiJson }))

const logo = {
  filename: 'club.png',
  contentType: 'image/png',
  dataBase64: 'iVBORw0=',
  updatedAt: '2026-12-07T00:00:00.000Z',
}

describe('saveLogo', () => {
  afterEach(() => fieldApiJson.mockReset())

  it('sends only the logo and returns what Field stored', async () => {
    const stored = { ...logo, updatedAt: '2026-12-16T00:00:00Z' }
    fieldApiJson.mockResolvedValue({ logo: stored })
    expect(await saveLogo(logo)).toEqual(stored)
    const [path, init] = fieldApiJson.mock.calls[0]!
    expect(path).toBe('/v1/cancellation-fees/logo')
    expect(init.method).toBe('PUT')
    // Field stamps the time and rejects unknown fields.
    expect(JSON.parse(init.body)).toEqual({ filename: 'club.png', contentType: 'image/png', dataBase64: 'iVBORw0=' })
  })

  it('removes the logo', async () => {
    fieldApiJson.mockResolvedValue(undefined)
    expect(await saveLogo(null)).toBeNull()
    expect(fieldApiJson).toHaveBeenCalledWith('/v1/cancellation-fees/logo', { method: 'DELETE' })
  })

  it('reads no logo as null', async () => {
    fieldApiJson.mockResolvedValue({ logo: null })
    expect(await getLogo()).toBeNull()
  })
})

describe('logoFileError', () => {
  it('accepts the raster formats Field stores', () => {
    expect(logoFileError({ type: 'image/png', size: 10 })).toBeNull()
    expect(logoFileError({ type: 'image/jpeg', size: 10 })).toBeNull()
    expect(logoFileError({ type: 'image/webp', size: MAX_LOGO_BYTES })).toBeNull()
  })

  it('refuses SVG, empty and oversized files', () => {
    expect(logoFileError({ type: 'image/svg+xml', size: 10 })).toBe('type')
    expect(logoFileError({ type: 'image/png', size: 0 })).toBe('empty')
    expect(logoFileError({ type: 'image/png', size: MAX_LOGO_BYTES + 1 })).toBe('size')
  })
})

describe('readLogoFile', () => {
  it('encodes the file and strips characters Field refuses in the name', async () => {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'a/b\\c.png', { type: 'image/PNG' })
    const read = await readLogoFile(file, new Date('2026-12-07T00:00:00Z'))
    expect(read).toEqual({
      filename: 'abc.png',
      contentType: 'image/png',
      dataBase64: 'iVBORw==',
      updatedAt: '2026-12-07T00:00:00.000Z',
    })
  })
})
