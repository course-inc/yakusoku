/**
 * Shapes of Field's dedicated `/v1/cancellation-fees` API, plus the rules the
 * screens share. Ported from courseboard's cancellation-fee feature; Field
 * owns the invoice, payment link (Stripe) and SMS/email send.
 */

export type FeeStatus = 'Draft' | 'Sent' | 'SendFailed' | 'Paid' | 'Overdue' | 'Void'
export type DeliveryStatus = 'Pending' | 'Sent' | 'Failed'

export type FeeLineItem = { description: string; quantity: number; unitPrice: number; amount?: number }

export type FeeInvoice = {
  id: string
  invoiceNumber: string
  clientId?: string | null
  clientName?: string | null
  clientEmail?: string | null
  clientPhone?: string | null
  /** The recipient as recorded; the only place a non-ledger payer's contact lives. */
  billTo?: {
    kind?: string
    snapshot?: { name?: string | null; phone?: string | null; email?: string | null } | null
  } | null
  lineItems: FeeLineItem[]
  dueDate: string
  status: FeeStatus
  currency: string
  subtotalAmount?: number
  taxAmount?: number
  totalAmount: number
  paymentLinkUrl?: string | null
  paymentLinkStatus?: 'Pending' | 'Ready' | 'Failed' | null
  emailDeliveryStatus?: DeliveryStatus | null
  smsDeliveryStatus?: DeliveryStatus | null
  emailDeliveryFailureCode?: string | null
  smsDeliveryFailureCode?: string | null
  notes?: string | null
  issuerName?: string | null
  sentAt?: string | null
  paidAt?: string | null
  createdAt?: string | null
  updatedAt?: string | null
}

export type FeeList = { items: FeeInvoice[] }

export const FEE_STATUSES: FeeStatus[] = ['Draft', 'Sent', 'SendFailed', 'Paid', 'Overdue', 'Void']

export const STATUS_LABELS: Record<FeeStatus, string> = {
  Draft: '下書き',
  Sent: '送りました',
  SendFailed: '送れませんでした',
  Paid: '入金ずみ',
  Overdue: '期限すぎ',
  Void: '無効',
}

export function statusLabel(status: string) {
  return STATUS_LABELS[status as FeeStatus] ?? status
}

const DELIVERY_STATUS_LABELS: Record<string, string> = { Pending: '送信中', Sent: '送りました', Failed: '送れませんでした' }

export function deliveryStatusLabel(status?: string | null) {
  if (!status) return '指定なし'
  return DELIVERY_STATUS_LABELS[status] ?? status
}

/** Stripe refuses a charge under ¥50, so a smaller fee would be a link nobody can pay. */
export const ONLINE_PAYMENT_MINIMUM_YEN = 50

/** The marker courseboard puts in `notes`; kept so fees stay recognizable across both apps. */
export const CANCELLATION_FEE_MARKER = '[courseboard:cancellation-fee]'

/** The business date fees go overdue against. */
export const TIME_ZONE = 'Asia/Tokyo'

export function today(timeZone = TIME_ZONE, now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone })
}

export function addDays(isoDate: string, days: number) {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10)
}

function isoDate(value: string) {
  const date = value.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null
}

/** Field accepts only a lowercase UUID; it also derives the invoice number from it. */
export function newIdempotencyKey() {
  const key = crypto.randomUUID().toLowerCase()
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)) {
    throw new Error('Unable to create a valid idempotency key')
  }
  return key
}

/**
 * A phone number Field will accept (E.164), or an empty string.
 * Japanese domestic numbers such as 090-1234-5678 become +819012345678.
 */
export function normalizePhone(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('+')) {
    const normalized = `+${trimmed.slice(1).replace(/\D/g, '')}`
    return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : ''
  }
  const digits = trimmed.replace(/\D/g, '')
  if (/^0\d{9,10}$/.test(digits)) return `+81${digits.slice(1)}`
  return ''
}

/** Paid and voided fees are final in Field: no send, edit or void. */
export function isOpen(status: string) {
  return status !== 'Paid' && status !== 'Void'
}

/**
 * The status to show. A Sent fee past its due date is overdue by the tenant's
 * business date even while Field still stores it as Sent.
 */
export function displayStatus(fee: Pick<FeeInvoice, 'status' | 'dueDate'>, businessDate = today()): FeeStatus {
  if (fee.status === 'Paid' || fee.status === 'Overdue' || fee.status === 'Void') return fee.status
  const due = isoDate(fee.dueDate)
  return due !== null && due < businessDate ? 'Overdue' : fee.status
}

export function summarize(fees: Pick<FeeInvoice, 'status' | 'dueDate' | 'totalAmount'>[], businessDate = today()) {
  return fees.reduce((summary, fee) => {
    const status = displayStatus(fee, businessDate)
    summary.count += 1
    if (status === 'Paid') summary.paid += fee.totalAmount
    else if (status !== 'Void') summary.unpaid += fee.totalAmount
    if (status === 'Overdue') summary.overdue += 1
    return summary
  }, { count: 0, unpaid: 0, overdue: 0, paid: 0 })
}

export function recipientPhone(fee: Pick<FeeInvoice, 'clientPhone' | 'billTo'>) {
  return fee.clientPhone ?? fee.billTo?.snapshot?.phone ?? null
}

export function recipientEmail(fee: Pick<FeeInvoice, 'clientEmail' | 'billTo'>) {
  return fee.clientEmail ?? fee.billTo?.snapshot?.email ?? null
}

// --- delivery results -------------------------------------------------------

export type DeliveryChannel = 'email' | 'sms'

export const CHANNEL_LABELS: Record<DeliveryChannel, string> = { email: 'メール', sms: 'SMS' }

const FAILURE_REASONS: Record<string, string> = {
  permissiondenied: 'このアカウントに送信の権限がありません。管理者に「メンバーと権限」から権限を付けてもらってください。',
  billingnotready: '送信の支払い設定か残高が足りません。テナントの請求設定を確認してください。',
  missingdestination: '送り先が登録されていません。送り先を入れて作り直してください。',
  invaliddestination: '送り先の形が正しくありません。番号やアドレスを直してから送り直してください。',
  providerrequestfailed: '送信元でエラーが起きました。少し待ってから送り直してください。',
}
const UNKNOWN_FAILURE = '理由が分かりません。送る権限・残高・送り先のどれかです。続くときは管理者に連絡してください。'

function normalizedFailureCode(code?: string | null) {
  return code?.trim().toLowerCase().replace(/_/g, '')
}

export function deliveryFailureReason(code?: string | null) {
  const key = normalizedFailureCode(code)
  return (key && FAILURE_REASONS[key]) || UNKNOWN_FAILURE
}

/** Channels whose send failed. A `null` status means "not requested", not a failure. */
export function deliveryFailures(
  fee: Pick<FeeInvoice, 'emailDeliveryStatus' | 'smsDeliveryStatus' | 'emailDeliveryFailureCode' | 'smsDeliveryFailureCode'>,
) {
  const entries: { channel: DeliveryChannel; failed: boolean; code?: string | null }[] = [
    { channel: 'email', failed: fee.emailDeliveryStatus === 'Failed', code: fee.emailDeliveryFailureCode },
    { channel: 'sms', failed: fee.smsDeliveryStatus === 'Failed', code: fee.smsDeliveryFailureCode },
  ]
  return entries
    .filter(entry => entry.failed)
    .map(entry => ({ channel: entry.channel, label: CHANNEL_LABELS[entry.channel], reason: deliveryFailureReason(entry.code) }))
}

export function isInvalidEmailDestinationFailure(
  fee: Pick<FeeInvoice, 'status' | 'emailDeliveryStatus' | 'emailDeliveryFailureCode'>,
) {
  return isOpen(fee.status)
    && fee.emailDeliveryStatus === 'Failed'
    && normalizedFailureCode(fee.emailDeliveryFailureCode) === 'invaliddestination'
}

export type Delivery = { sendEmail: boolean; sendSms: boolean }

/** What is still wrong after a create or send, or undefined when it all went out. */
export function fulfillmentIssue(
  fee: Pick<FeeInvoice, 'status' | 'paymentLinkStatus' | 'paymentLinkUrl' | 'emailDeliveryStatus' | 'smsDeliveryStatus' | 'emailDeliveryFailureCode' | 'smsDeliveryFailureCode'>,
  delivery: Delivery,
) {
  if (!isOpen(fee.status)) return undefined
  if (fee.paymentLinkStatus !== 'Ready' || !fee.paymentLinkUrl) {
    return '支払いリンクが作られていません。請求の画面からやり直してください。'
  }
  if (!delivery.sendEmail && !delivery.sendSms) return undefined
  const failures = deliveryFailures(fee)
    .filter(failure => (failure.channel === 'email' ? delivery.sendEmail : delivery.sendSms))
  if (failures.length > 0) {
    return failures.map(failure => `支払いリンクはできましたが、${failure.label}を送れませんでした。${failure.reason}`).join(' ')
  }
  const sent = (!delivery.sendEmail || fee.emailDeliveryStatus === 'Sent')
    && (!delivery.sendSms || fee.smsDeliveryStatus === 'Sent')
  if (!(fee.status === 'Sent' || fee.status === 'Overdue') || !sent) {
    return '支払いリンクはできましたが、選んだメールか SMS を送れませんでした。請求の画面から送り直せます。'
  }
  return undefined
}

/**
 * Whether a created fee still needs `/fulfill` (make the payment link and send
 * the first notice). A completed Sent/Overdue fee needs nothing; Paid/Void never.
 */
export function needsInitialFulfillment(
  fee: Pick<FeeInvoice, 'status' | 'paymentLinkStatus' | 'paymentLinkUrl' | 'emailDeliveryStatus' | 'smsDeliveryStatus'>,
  delivery: Delivery,
) {
  if (!isOpen(fee.status)) return false
  const linkReady = fee.paymentLinkStatus === 'Ready' && Boolean(fee.paymentLinkUrl)
  if (linkReady && !delivery.sendEmail && !delivery.sendSms) return false
  const sent = (!delivery.sendEmail || fee.emailDeliveryStatus === 'Sent')
    && (!delivery.sendSms || fee.smsDeliveryStatus === 'Sent')
  return !(linkReady && sent && (fee.status === 'Sent' || fee.status === 'Overdue'))
}

/**
 * Which channels the detail screen's "送り直す" uses: the ones the fee was sent
 * by, plus an email added after creation.
 */
export function resendChannels(fee: Pick<FeeInvoice, 'emailDeliveryStatus' | 'smsDeliveryStatus' | 'clientEmail'>): Delivery {
  return {
    sendEmail: (fee.emailDeliveryStatus !== null && fee.emailDeliveryStatus !== undefined) || Boolean(fee.clientEmail?.trim()),
    sendSms: fee.smsDeliveryStatus !== null && fee.smsDeliveryStatus !== undefined,
  }
}

// --- the new-fee form -------------------------------------------------------

export type NewFeeInput = {
  name: string
  phone: string
  email: string
  reference: string
  reason: string
  amount: number
  taxAmount: number
  dueDate: string
  notes: string
  sendSms: boolean
  sendEmail: boolean
  smsConsent: boolean
}

/** Everything the send will use, frozen once so what is confirmed is what goes upstream. */
export type Submission = {
  billTo: { name: string; phone?: string; email?: string }
  recipientName: string
  clientEmail?: string
  clientPhone?: string
  dueDate: string
  taxAmount: number
  notes: string
  description: string
  amount: number
  sendEmail: boolean
  sendSms: boolean
  /** The SMS template body Field fills in and sends. Only with `sendSms`. */
  smsMessage?: string
  /** The email template's wording. Absent sends Field's standard email. */
  emailTemplate?: { subject: string; body: string }
  /** What `{reservation}` reads in the email. */
  reservation?: string
}

/** Problems that stop the form from going to the confirmation step. */
export function validateNewFee(input: NewFeeInput): string[] {
  const errors: string[] = []
  if (!input.name.trim()) errors.push('請求先の名前を入れてください。')
  if (!Number.isInteger(input.amount) || input.amount < 0 || !Number.isInteger(input.taxAmount) || input.taxAmount < 0
    || input.amount + input.taxAmount < ONLINE_PAYMENT_MINIMUM_YEN) {
    errors.push('合計は 50 円以上で入力してください。50 円未満はカードでのオンライン支払いができません。')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) errors.push('支払い期限を入力してください。')
  const phone = normalizePhone(input.phone)
  if ((input.phone.trim() && !phone) || (input.sendSms && !phone)) {
    errors.push('SMS の送り先を、日本の携帯番号か E.164 の形で入力してください。')
  }
  if (input.sendEmail && !input.email.trim()) errors.push('メールで送るには送り先のメールが必要です。')
  if (input.sendSms && !input.smsConsent) errors.push('SMS を送る前に、受け取る人の同意の確認が必要です。')
  return errors
}

export function buildSubmission(
  input: NewFeeInput,
  wording: { smsMessage?: string; emailTemplate?: { subject: string; body: string } } = {},
): Submission {
  const name = input.name.trim()
  const phone = normalizePhone(input.phone)
  const email = input.email.trim()
  const reference = input.reference.trim()
  const reason = input.reason.trim()
  const notes = input.notes.trim()
  return {
    billTo: { name, ...(phone ? { phone } : {}), ...(email ? { email } : {}) },
    recipientName: name,
    clientEmail: email || undefined,
    clientPhone: phone || undefined,
    dueDate: input.dueDate,
    taxAmount: input.taxAmount,
    notes: [
      CANCELLATION_FEE_MARKER,
      'キャンセル料のご請求です。',
      reference ? `対象: ${reference}` : null,
      reason ? `理由: ${reason}` : null,
      notes || null,
    ].filter(Boolean).join('\n'),
    description: reference ? `キャンセル料 (${reference})` : 'キャンセル料',
    amount: input.amount,
    sendEmail: input.sendEmail,
    sendSms: input.sendSms,
    ...(input.sendSms && wording.smsMessage?.trim() ? { smsMessage: wording.smsMessage } : {}),
    ...(input.sendEmail && wording.emailTemplate ? { emailTemplate: wording.emailTemplate } : {}),
    ...(reference ? { reservation: reference } : {}),
  }
}

/**
 * The wording fields of the create request. `shortSmsLink` makes Field read
 * `smsMessage` as a template with its own short payment link.
 */
export function wordingRequestFields(submission: Pick<Submission, 'sendEmail' | 'sendSms' | 'smsMessage' | 'emailTemplate' | 'reservation'>) {
  const email = submission.sendEmail ? submission.emailTemplate : undefined
  const reservation = submission.reservation?.trim()
  const smsMessage = submission.sendSms ? submission.smsMessage?.trim() : undefined
  if (!email && !smsMessage) return {}
  return {
    ...(smsMessage ? { smsMessage } : {}),
    notificationTemplate: {
      ...(email ? { email: { subject: email.subject, body: email.body } } : {}),
      ...(email && reservation ? { reservation } : {}),
      ...(smsMessage ? { shortSmsLink: true } : {}),
    },
  }
}

/** The body of `POST /v1/cancellation-fees`. Field rejects unknown fields. */
export function createFeeRequestBody(submission: Submission, idempotencyKey: string) {
  return {
    idempotencyKey,
    billTo: submission.billTo,
    // A line without a category is taxable_10 in Field, and an out_of_scope
    // invoice over a taxable line cannot be posted.
    lineItems: [{ description: submission.description, quantity: 1, unitPrice: submission.amount, taxCategory: 'out_of_scope' }],
    dueDate: submission.dueDate,
    currency: 'JPY',
    taxCategory: 'out_of_scope',
    taxAmount: submission.taxAmount,
    notes: submission.notes,
    createPaymentLink: true,
    // Without a provider Field builds the link with Square.
    paymentLinkProvider: 'stripe',
    sendEmail: submission.sendEmail,
    sendSms: submission.sendSms,
    ...wordingRequestFields(submission),
  }
}

export function destinationSummary(submission: Pick<Submission, 'clientEmail' | 'clientPhone'>) {
  const destinations = [submission.clientEmail, submission.clientPhone]
    .map(value => value?.trim())
    .filter((value): value is string => Boolean(value))
  return destinations.length > 0 ? destinations.join(' · ') : '指定なし'
}

export function yen(amount: number, currency = 'JPY') {
  return new Intl.NumberFormat('ja-JP', { style: 'currency', currency, maximumFractionDigits: currency === 'JPY' ? 0 : 2 }).format(amount)
}

/** Addresses that belong to no one (RFC 2606), the only ones the demo tenant emails. */
export function isTestAddress(address: string) {
  const domain = address.trim().split('@').pop()?.toLowerCase().replace(/\.$/, '') ?? ''
  if (!address.includes('@') || !domain) return false
  return ['example.com', 'example.net', 'example.org'].some(reserved => domain === reserved || domain.endsWith(`.${reserved}`))
    || ['example', 'test', 'invalid', 'localhost'].some(name => domain === name || domain.endsWith(`.${name}`))
}
