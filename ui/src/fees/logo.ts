import { fieldApiJson } from '../api'

/**
 * The facility logo Field shows at the top right of the cancellation-fee
 * payment page.
 *
 * Field reads it from the tenant's storefront profile, so that is where it is
 * stored: there is no logo endpoint of its own. The profile is saved whole
 * (`PUT` replaces every field it carries), which is why `saveLogo` sends back
 * everything it read and changes only the logo.
 */
export const STOREFRONT_PROFILE_PATH = '/v1/field/storefront-profile'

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

export type StorefrontProfile = {
  displayName: string
  subName?: string | null
  tagline?: string | null
  description?: string | null
  themeColor?: string | null
  salesChatTheme?: string | null
  salesChatColor?: string | null
  salesChatLayout?: string | null
  salesChatDesign?: string | null
  paymentTheme?: string | null
  reservationPageLayout?: string | null
  reservationAppLayouts?: Record<string, string> | null
  phoneNumber?: string | null
  address?: string | null
  websiteUrl?: string | null
  legalName?: string | null
  representativeName?: string | null
  contactEmail?: string | null
  legalNotice?: string | null
  logo?: StorefrontLogo | null
  updatedAt?: string | null
}

export type LogoFileError = 'type' | 'size' | 'empty'

export function getStorefrontProfile() {
  return fieldApiJson<StorefrontProfile>(STOREFRONT_PROFILE_PATH)
}

/**
 * The save body that keeps every other setting as it was.
 *
 * Fields Field keeps when they are left out (themes and layouts) are left out
 * when empty, so a facility that never chose one is not given one. The rest
 * are copied back, because leaving them out would clear them. `displayName` is
 * required by Field; a facility that never set up a profile gets its tenant
 * name, which is also what the payment page already shows as the biller.
 */
export function storefrontSaveBody(
  profile: StorefrontProfile,
  logo: StorefrontLogo | null,
  fallbackDisplayName: string,
) {
  const keepIfSet = <K extends keyof StorefrontProfile>(key: K) =>
    profile[key] === null || profile[key] === undefined ? {} : { [key]: profile[key] }
  return {
    displayName: profile.displayName?.trim() || fallbackDisplayName.trim(),
    subName: profile.subName ?? null,
    tagline: profile.tagline ?? null,
    description: profile.description ?? null,
    themeColor: profile.themeColor ?? null,
    ...keepIfSet('salesChatTheme'),
    ...keepIfSet('salesChatColor'),
    ...keepIfSet('salesChatLayout'),
    ...keepIfSet('salesChatDesign'),
    ...keepIfSet('reservationPageLayout'),
    ...keepIfSet('reservationAppLayouts'),
    phoneNumber: profile.phoneNumber ?? null,
    address: profile.address ?? null,
    websiteUrl: profile.websiteUrl ?? null,
    legalName: profile.legalName ?? null,
    representativeName: profile.representativeName ?? null,
    contactEmail: profile.contactEmail ?? null,
    legalNotice: profile.legalNotice ?? null,
    logo,
  }
}

export function saveLogo(
  profile: StorefrontProfile,
  logo: StorefrontLogo | null,
  fallbackDisplayName: string,
) {
  return fieldApiJson<StorefrontProfile>(STOREFRONT_PROFILE_PATH, {
    method: 'PUT',
    body: JSON.stringify(storefrontSaveBody(profile, logo, fallbackDisplayName)),
  })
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
