import { fieldApiJson } from '../api'

/**
 * The facility logo Field shows at the top right of the cancellation-fee
 * payment page. Field keeps it with the storefront profile; this endpoint
 * reads and changes the logo alone, with the cancellation-fee permissions.
 */
export const LOGO_PATH = '/v1/cancellation-fees/logo'

/** Field refuses anything larger; checked here so the operator hears why. */
export const MAX_LOGO_BYTES = 512 * 1024

/** SVG is refused: the payer's browser would run whatever script it carried. */
export const LOGO_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

export type StorefrontLogo = {
  filename: string
  contentType: string
  dataBase64: string
  updatedAt: string
}

export type LogoFileError = 'type' | 'size' | 'empty'

type LogoResponse = { logo?: StorefrontLogo | null }

export async function getLogo() {
  return (await fieldApiJson<LogoResponse>(LOGO_PATH)).logo ?? null
}

/** Saves the logo, or removes it with `null`. Field stamps the time. */
export async function saveLogo(logo: StorefrontLogo | null) {
  if (!logo) {
    await fieldApiJson<void>(LOGO_PATH, { method: 'DELETE' })
    return null
  }
  const { filename, contentType, dataBase64 } = logo
  const saved = await fieldApiJson<LogoResponse>(LOGO_PATH, {
    method: 'PUT',
    body: JSON.stringify({ filename, contentType, dataBase64 }),
  })
  return saved.logo ?? null
}

/** Why a picked file cannot be used, or null when it can. */
export function logoFileError(file: Pick<File, 'type' | 'size'>): LogoFileError | null {
  if (!(LOGO_CONTENT_TYPES as readonly string[]).includes(file.type.toLowerCase())) return 'type'
  if (file.size === 0) return 'empty'
  if (file.size > MAX_LOGO_BYTES) return 'size'
  return null
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

export async function readLogoFile(file: File, now = new Date()): Promise<StorefrontLogo> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  // Field refuses control characters, slashes and names over 255 characters.
  const filename = Array.from(file.name.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim())
    .slice(0, 255)
    .join('')
  return {
    filename: filename || 'logo',
    contentType: file.type.toLowerCase(),
    dataBase64: bytesToBase64(bytes),
    updatedAt: now.toISOString(),
  }
}

export function logoDataUrl(logo: Pick<StorefrontLogo, 'contentType' | 'dataBase64'>) {
  return `data:${logo.contentType};base64,${logo.dataBase64}`
}
