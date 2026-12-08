/**
 * Shapes of Field's dedicated `/v1/cancellation-fees` API, plus the request
 * builders the screens share. Ported from courseboard's cancellation-fee
 * feature; Field owns the invoice, payment link (Stripe) and SMS/email send.
 */

export type FeeStatus = 'Draft' | 'Sent' | 'SendFailed' | 'Paid' | 'Overdue' | 'Void'

export type FeeInvoice = {
  id: string
  invoiceNumber: string
  clientName?: string | null
  clientEmail?: string | null
  clientPhone?: string | null
  lineItems: { description: string; quantity: number; unitPrice: number }[]
  dueDate: string
  status: FeeStatus | string
  currency: string
  totalAmount: number
  paymentLinkUrl?: string | null
  paymentLinkStatus?: string | null
  emailDeliveryStatus?: string | null
  smsDeliveryStatus?: string | null
  smsDeliveryFailureCode?: string | null
  notes?: string | null
  sentAt?: string | null
  paidAt?: string | null
  createdAt?: string | null
}

export type FeeList = { items: FeeInvoice[] }

export type NewFeeInput = {
  name: string
  phone: string
  email: string
  amount: number
  description: string
  dueDate: string
  notes: string
  sendSms: boolean
  sendEmail: boolean
}

export const STATUS_LABELS: Record<string, string> = {
  Draft: '下書き',
  Sent: '送付済み',
  SendFailed: '送付失敗',
  Paid: '支払い済み',
  Overdue: '期限超過',
  Void: '取消',
}

export function statusLabel(status: string) {
  return STATUS_LABELS[status] ?? status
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

/** Problems that stop the form from being sent, in the order the form shows them. */
export function validateNewFee(input: NewFeeInput): string[] {
  const errors: string[] = []
  if (!input.name.trim()) errors.push('お名前を入力してください。')
  if (!Number.isInteger(input.amount) || input.amount <= 0) errors.push('金額は1円以上の整数で入力してください。')
  if (!input.description.trim()) errors.push('内容を入力してください。')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) errors.push('支払期限を入力してください。')
  if (input.phone.trim() && !normalizePhone(input.phone)) errors.push('電話番号の形式が正しくありません。')
  if (input.sendSms && !normalizePhone(input.phone)) errors.push('SMSで送るには電話番号が必要です。')
  if (input.sendEmail && !input.email.trim()) errors.push('メールで送るにはメールアドレスが必要です。')
  if (!input.sendSms && !input.sendEmail) errors.push('SMSかメールのどちらかを選んでください。')
  return errors
}

/** The body of `POST /v1/cancellation-fees`. Field rejects unknown fields. */
export function createFeeRequestBody(input: NewFeeInput, idempotencyKey: string) {
  const phone = normalizePhone(input.phone)
  const email = input.email.trim()
  const notes = input.notes.trim()
  return {
    idempotencyKey,
    billTo: {
      name: input.name.trim(),
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
    },
    lineItems: [{ description: input.description.trim(), quantity: 1, unitPrice: input.amount }],
    dueDate: input.dueDate,
    currency: 'JPY',
    ...(notes ? { notes } : {}),
    createPaymentLink: true,
    paymentLinkProvider: 'stripe',
    sendEmail: input.sendEmail,
    sendSms: input.sendSms,
  }
}

export function yen(amount: number) {
  return new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(amount)
}

/** Paid and voided fees are final in Field; only open ones can be sent or voided. */
export function isOpen(status: string) {
  return status !== 'Paid' && status !== 'Void'
}
