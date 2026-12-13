import { fieldApiJson } from '../api'

/**
 * SMS length and part count as AWS bills it. Japanese text is outside
 * GSM 03.38: 70 characters fit one part, 67 per part once it splits.
 */
export const SMS_SINGLE_PART_LIMIT = 70
export const SMS_MULTI_PART_LIMIT = 67

/** A stand-in the same length as a real payment link, so the part count is right before the invoice exists. */
export const SAMPLE_PAYMENT_URL = 'https://tachyonfield.txcloud.app/p/00000000000000000000000000'

export function smsCharacterCount(text: string) {
  return [...text].length
}

export function smsPartCount(text: string) {
  const length = smsCharacterCount(text)
  if (length <= SMS_SINGLE_PART_LIMIT) return 1
  return Math.ceil(length / SMS_MULTI_PART_LIMIT)
}



/**
 * The wording of the cancellation-fee SMS and email.
 *
 * Templates are saved on Field's settings screen; this screen only picks one.
 * Field ships no built-in ones over the API, so the defaults below are the
 * same text Field's own editor offers when nothing is saved, and a saved
 * template of the same name takes its place.
 */
export type NotificationChannel = 'sms' | 'email'

export type NotificationTemplate = {
  id: string
  channel: NotificationChannel
  name: string
  subject: string
  body: string
  isDefault?: boolean
}

type SavedTemplate = {
  id: string
  name: string
  subject?: string | null
  body: string
  isDefault?: boolean
}

export const CANCELLATION_FEE_TEMPLATES_PATH = '/v1/cancellation-fees/templates'

const emailDetails =
  '対象のご予約　{reservation}\n請求書番号　{invoiceNumber}\nご請求額　{amount}円\nお支払い期限　{dueDate}'
const emailContact =
  'ご不明な点がございましたら、{contact}までお問い合わせください。\n\n{company}'

export const BUILTIN_TEMPLATES: readonly NotificationTemplate[] = [
  {
    id: 'sms-initial',
    channel: 'sms',
    name: '初回のご案内',
    subject: '',
    body: '{company}\nキャンセル料 {amount}円を{dueDate}までにお支払いください。\n{url}',
  },
  {
    id: 'sms-reminder',
    channel: 'sms',
    name: '支払期限のご案内',
    subject: '',
    body: '{company}\nキャンセル料 {amount}円のお支払い期限は{dueDate}です。\n{url}',
  },
  {
    id: 'sms-short',
    channel: 'sms',
    name: '短文',
    subject: '',
    body: 'キャンセル料\n{url}',
  },
  {
    id: 'email-initial',
    channel: 'email',
    name: '初回のご案内',
    subject: '【{company}】キャンセル料のご案内',
    body: `{customerName} 様\n\n{company}です。\nご予約のキャンセルに伴うキャンセル料をご案内いたします。\n\n${emailDetails}\n\n以下のページから、期限までにお支払いをお願いいたします。\n{url}\n\n${emailContact}`,
  },
  {
    id: 'email-reminder',
    channel: 'email',
    name: '支払期限のご案内',
    subject: '【{company}】キャンセル料の支払期限のご案内',
    body: `{customerName} 様\n\nキャンセル料のお支払い期限が近づいております。\n\n${emailDetails}\n\n期限までに、以下のページからお支払いをお願いいたします。\n{url}\n\nすでにお支払い済みの場合は、行き違いのご案内となりますことをご容赦ください。\n\n${emailContact}`,
  },
  {
    id: 'email-overdue',
    channel: 'email',
    name: '支払期限経過後のご案内',
    subject: '【{company}】キャンセル料のお支払い状況のご確認',
    body: `{customerName} 様\n\nキャンセル料のお支払い期限を過ぎております。\n\n${emailDetails}\n\nお支払いがお済みでない場合は、以下のページからお手続きをお願いいたします。\n{url}\n\nすでにお支払い済みの場合は、行き違いのご案内となりますことをご容赦ください。\n\n${emailContact}`,
  },
]

export async function listSavedTemplates(channel: NotificationChannel) {
  const response = await fieldApiJson<{ items: SavedTemplate[] }>(
    `${CANCELLATION_FEE_TEMPLATES_PATH}?channel=${channel}`,
  )
  return response.items.map<NotificationTemplate>(item => ({
    id: item.id,
    channel,
    name: item.name,
    subject: item.subject ?? '',
    body: item.body,
    isDefault: item.isDefault === true,
  }))
}

/** The built-in templates a saved one does not replace, then the saved ones. */
export function mergeTemplates(
  channel: NotificationChannel,
  saved: readonly NotificationTemplate[],
): NotificationTemplate[] {
  const builtins = BUILTIN_TEMPLATES.filter(
    template => template.channel === channel && !saved.some(row => row.name === template.name),
  )
  return [...builtins, ...saved]
}

/** The template the form starts on: the saved default, else the first one. */
export function initialTemplate(templates: readonly NotificationTemplate[]) {
  return templates.find(template => template.isDefault) ?? templates[0] ?? null
}

export type PreviewValues = {
  company: string
  amount: string
  dueDate: string
  customerName: string
  reservation: string
  url?: string
}

/**
 * The text as the payer will read it, with stand-ins for what Field fills in
 * only when it sends: the invoice number and the payment link.
 *
 * Mirrors Field's rendering: a line made only of `{company}` is dropped when
 * the facility has no name on file, and a body without `{url}` still ends
 * with the link, because a bill nobody can pay must never go out.
 */
export function renderTemplate(
  template: Pick<NotificationTemplate, 'channel' | 'body'>,
  values: PreviewValues,
  standIns: { invoiceNumber: string; contact: string },
) {
  const text = template.body.trim()
  if (!text) return ''
  const company = values.company.trim()
  const body = company
    ? text
    : text.split('\n').filter(line => !['{company}', '{company}です。'].includes(line.trim())).join('\n')
  const url = values.url ?? SAMPLE_PAYMENT_URL
  const filled: Record<string, string> = {
    company: company || '請求元',
    amount: values.amount,
    currency: 'JPY',
    dueDate: values.dueDate,
    url,
    invoiceNumber: standIns.invoiceNumber,
    customerName: values.customerName,
    reservation: values.reservation || '—',
    contact: standIns.contact,
  }
  const rendered = body.replace(/\{(\w+)\}/g, (placeholder, key: string) =>
    Object.hasOwn(filled, key) ? filled[key]! : placeholder)
  if (rendered.includes(url)) return rendered
  return [rendered, url].join(template.channel === 'sms' ? '\n' : '\n\n')
}

export function renderSubject(subject: string, values: PreviewValues) {
  return subject.replace(/\{(\w+)\}/g, (placeholder, key: string) => {
    if (key === 'company') return values.company.trim() || '請求元'
    if (key === 'amount') return values.amount
    if (key === 'dueDate') return values.dueDate
    if (key === 'customerName') return values.customerName
    return placeholder
  })
}

// --- saving -------------------------------------------------------------------

/**
 * Field saves the cancellation-fee templates with its quotation-email template
 * API, told apart by `?document=`. The yakusoku API lets only these two
 * documents through.
 */
export const TEMPLATE_WRITE_PATH = '/v1/erp/quotation-email/templates'
const DOCUMENTS: Record<NotificationChannel, string> = { email: 'cancel_fee_email', sms: 'cancel_fee_sms' }

export const CHANNEL_NAMES: Record<NotificationChannel, string> = { sms: 'SMS', email: 'メール' }

/** The placeholders Field fills in. The last three exist only in email. */
export const PLACEHOLDERS: readonly { key: string; label: string; emailOnly?: boolean }[] = [
  { key: 'company', label: '施設名' },
  { key: 'amount', label: '金額' },
  { key: 'dueDate', label: '支払期限' },
  { key: 'url', label: '支払いリンク' },
  { key: 'invoiceNumber', label: '請求書番号' },
  { key: 'customerName', label: 'お客様名', emailOnly: true },
  { key: 'reservation', label: '対象のご予約', emailOnly: true },
  { key: 'contact', label: '問い合わせ先', emailOnly: true },
]
const ALWAYS_KEYS = ['company', 'amount', 'currency', 'dueDate', 'invoiceNumber', 'url']
const EMAIL_ONLY_KEYS = ['customerName', 'reservation', 'contact']

export const MAX_TEMPLATE_NAME = 255
export const MAX_SMS_BODY = 500
export const MAX_EMAIL_BODY = 10_000
export const MAX_SUBJECT = 255

export type TemplateDraft = {
  channel: NotificationChannel
  name: string
  subject: string
  body: string
  isDefault: boolean
}

/** The same checks Field makes, so the operator hears why before saving. */
export function templateProblems(draft: TemplateDraft): string[] {
  const problems: string[] = []
  const sms = draft.channel === 'sms'
  const name = draft.name.trim()
  if (!name) problems.push('雛形の名前を入れてください。')
  else if ([...name].length > MAX_TEMPLATE_NAME) problems.push(`雛形の名前は${MAX_TEMPLATE_NAME}文字以内にしてください。`)
  const maxBody = sms ? MAX_SMS_BODY : MAX_EMAIL_BODY
  if (!draft.body.trim() || [...draft.body].length > maxBody) problems.push(`本文は1〜${maxBody}文字で入力してください。`)
  if (!sms && (!draft.subject.trim() || [...draft.subject].length > MAX_SUBJECT || /[\u0000-\u001f\u007f]/.test(draft.subject))) {
    problems.push(`件名は${MAX_SUBJECT}文字以内で1行に入力してください。`)
  }
  const texts = sms ? [draft.body] : [draft.subject, draft.body]
  for (const key of unknownPlaceholders(texts, sms)) problems.push(`差し込み項目 {${key}} は${sms ? 'SMS では' : ''}使えません。`)
  return problems
}

function unknownPlaceholders(texts: string[], sms: boolean) {
  const allowed = sms ? ALWAYS_KEYS : [...ALWAYS_KEYS, ...EMAIL_ONLY_KEYS]
  const found = new Set<string>()
  for (const text of texts) {
    for (const match of text.matchAll(/\{(\w+)\}/g)) {
      if (!allowed.includes(match[1]!)) found.add(match[1]!)
    }
  }
  return [...found]
}

/** A built-in template has no row in Field: saving it creates one of the same name, which replaces it. */
export function isBuiltin(template: Pick<NotificationTemplate, 'id'>) {
  return BUILTIN_TEMPLATES.some(item => item.id === template.id)
}

export async function saveTemplate(id: string | null, draft: TemplateDraft): Promise<NotificationTemplate> {
  const body = {
    name: draft.name.trim(),
    // SMS has no subject; Field stores an empty one.
    subject: draft.channel === 'sms' ? '' : draft.subject.trim(),
    body: draft.body,
    isDefault: draft.isDefault,
  }
  const query = `?document=${DOCUMENTS[draft.channel]}`
  const path = id ? `${TEMPLATE_WRITE_PATH}/${encodeURIComponent(id)}${query}` : `${TEMPLATE_WRITE_PATH}${query}`
  const saved = await fieldApiJson<SavedTemplate>(path, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) })
  return {
    id: saved.id,
    channel: draft.channel,
    name: saved.name,
    subject: saved.subject ?? '',
    body: saved.body,
    isDefault: saved.isDefault === true,
  }
}

export async function deleteTemplate(template: Pick<NotificationTemplate, 'id' | 'channel'>) {
  await fieldApiJson<void>(
    `${TEMPLATE_WRITE_PATH}/${encodeURIComponent(template.id)}?document=${DOCUMENTS[template.channel]}`,
    { method: 'DELETE' },
  )
}
