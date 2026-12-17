import { fieldApiJson } from '../api'

/**
 * Monthly totals and the weekly email, both kept by Field.
 *
 * Field counts each fee in the month (Asia/Tokyo) it was sent, leaves voided
 * fees out, and sends the weekly email itself. yakusoku only shows the totals
 * and reads and saves who gets the email.
 */
export const SUMMARY_PATH = '/v1/cancellation-fees/summary'
export const DIGEST_SETTINGS_PATH = '/v1/cancellation-fees/digest-settings'
export const DIGEST_SEND_PATH = `${DIGEST_SETTINGS_PATH}/send`

/** Field returns 1 to 36 months; the screen asks for a year. */
export const SUMMARY_MONTHS = 12
/** Field refuses more. */
export const DIGEST_MAX_RECIPIENTS = 10

export type MonthSummary = {
  /** `YYYY-MM`. */
  month: string
  sentCount: number
  billedAmount: number
  paidCount: number
  collectedAmount: number
  unpaidCount: number
  unpaidAmount: number
}

export type FeeSummary = {
  currency: string
  /** Newest month first, months with nothing sent included. */
  months: MonthSummary[]
}

export type DigestSettings = {
  enabled: boolean
  recipients: string[]
  /** 1 = Monday … 7 = Sunday, in Japan time. */
  weekday: number
}

export const WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: '月曜日' },
  { value: 2, label: '火曜日' },
  { value: 3, label: '水曜日' },
  { value: 4, label: '木曜日' },
  { value: 5, label: '金曜日' },
  { value: 6, label: '土曜日' },
  { value: 7, label: '日曜日' },
]

export function getSummary(months = SUMMARY_MONTHS) {
  return fieldApiJson<FeeSummary>(`${SUMMARY_PATH}?months=${months}`)
}

export function getDigestSettings() {
  return fieldApiJson<DigestSettings>(DIGEST_SETTINGS_PATH)
}

/** Field makes the email. Saving from here has it link to yakusoku's list instead of Field's. */
export function saveDigestSettings(settings: DigestSettings) {
  return fieldApiJson<DigestSettings>(DIGEST_SETTINGS_PATH, {
    method: 'PUT',
    body: JSON.stringify({
      enabled: settings.enabled,
      recipients: settings.recipients,
      weekday: settings.weekday,
      linkApp: 'yakusoku',
    }),
  })
}

export type DigestSendResult = {
  sent: string[]
  failed: { recipient: string; errorCode: string }[]
}

/** Sends this week's email now to the saved recipients. Field refuses a repeat within a minute (429). */
export function sendDigestNow() {
  return fieldApiJson<DigestSendResult>(DIGEST_SEND_PATH, { method: 'POST', body: '{}' })
}

/** `2026-12` as `2026年12月`. */
export function monthLabel(month: string) {
  const match = month.match(/^(\d{4})-(\d{2})$/)
  if (!match) return month
  return `${match[1]}年${Number(match[2])}月`
}

/** Collected share of what was billed, as a whole percent; null when nothing was billed. */
export function collectionRate(month: Pick<MonthSummary, 'billedAmount' | 'collectedAmount'>) {
  if (month.billedAmount <= 0) return null
  return Math.floor((month.collectedAmount / month.billedAmount) * 100)
}

/** The sums of the months shown. */
export function totalOf(months: MonthSummary[]) {
  return months.reduce(
    (total, month) => ({
      sentCount: total.sentCount + month.sentCount,
      billedAmount: total.billedAmount + month.billedAmount,
      paidCount: total.paidCount + month.paidCount,
      collectedAmount: total.collectedAmount + month.collectedAmount,
      unpaidCount: total.unpaidCount + month.unpaidCount,
      unpaidAmount: total.unpaidAmount + month.unpaidAmount,
    }),
    { sentCount: 0, billedAmount: 0, paidCount: 0, collectedAmount: 0, unpaidCount: 0, unpaidAmount: 0 },
  )
}

/** Who gets the email now. Addresses kept while it is off get nothing. */
export function digestReceivers(settings: DigestSettings) {
  return settings.enabled ? settings.recipients : []
}

export type DigestChange = {
  /** The signed-in user's address. */
  me: string
  receive: boolean
  /** Other people to stop sending to. */
  removed: string[]
  /** Only when the user picked another day. */
  weekday?: number
}

/**
 * The settings to save for one user's choice. Everyone else who gets the email
 * keeps getting it, and it is on as long as someone does.
 */
export function applyDigestChange(latest: DigestSettings, change: DigestChange): DigestSettings {
  const me = change.me.trim().toLowerCase()
  const recipients = digestReceivers(latest).filter(address => address !== me && !change.removed.includes(address))
  if (change.receive && me) recipients.push(me)
  return { enabled: recipients.length > 0, recipients, weekday: change.weekday ?? latest.weekday }
}
