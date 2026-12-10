import { describe, expect, it } from 'vitest'
import {
  logoFileError,
  MAX_LOGO_BYTES,
  readLogoFile,
  storefrontSaveBody,
  type StorefrontProfile,
} from './logo'

const logo = {
  filename: 'club.png',
  contentType: 'image/png',
  dataBase64: 'iVBORw0=',
  updatedAt: '2026-12-07T00:00:00.000Z',
}

describe('storefrontSaveBody', () => {
  it('sends back every other profile setting so saving the logo clears nothing', () => {
    const profile: StorefrontProfile = {
      displayName: 'サンプルゴルフ場',
      subName: '本館',
      tagline: '海の見えるコース',
      description: '説明',
      themeColor: '#123456',
      salesChatTheme: 'navy',
      reservationAppLayouts: { golf: 'compact' },
      phoneNumber: '03-0000-0000',
      address: '東京都',
      websiteUrl: 'https://example.com',
      legalName: '株式会社サンプル',
      representativeName: '山田 太郎',
      contactEmail: 'info@example.com',
      legalNotice: '特商法の表記',
      paymentTheme: 'sunset',
      logo: null,
      updatedAt: '2026-12-01T00:00:00Z',
    }

    const body = storefrontSaveBody(profile, logo, 'テナント名')

    expect(body).toEqual({
      displayName: 'サンプルゴルフ場',
      subName: '本館',
      tagline: '海の見えるコース',
      description: '説明',
      themeColor: '#123456',
      salesChatTheme: 'navy',
      reservationAppLayouts: { golf: 'compact' },
      phoneNumber: '03-0000-0000',
      address: '東京都',
      websiteUrl: 'https://example.com',
      legalName: '株式会社サンプル',
      representativeName: '山田 太郎',
      contactEmail: 'info@example.com',
      legalNotice: '特商法の表記',
      logo,
    })
    // Field rejects unknown fields, and the payment theme has its own endpoint.
    expect(body).not.toHaveProperty('updatedAt')
    expect(body).not.toHaveProperty('paymentTheme')
  })

  it('names a facility that never set up a profile after its tenant', () => {
    const body = storefrontSaveBody({ displayName: '' }, logo, ' 森のゴルフ場 ')
    expect(body.displayName).toBe('森のゴルフ場')
    expect(body).not.toHaveProperty('salesChatTheme')
    expect(body).not.toHaveProperty('reservationAppLayouts')
  })

  it('clears the logo when asked to remove it', () => {
    expect(storefrontSaveBody({ displayName: 'A', logo }, null, '').logo).toBeNull()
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
