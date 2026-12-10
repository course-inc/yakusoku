import { describe, expect, it } from 'vitest'
import {
  buildSubmission,
  isTestAddress,
  CANCELLATION_FEE_MARKER,
  createFeeRequestBody,
  deliveryFailures,
  displayStatus,
  fulfillmentIssue,
  isOpen,
  needsInitialFulfillment,
  newIdempotencyKey,
  normalizePhone,
  resendChannels,
  summarize,
  validateNewFee,
  type FeeInvoice,
  type NewFeeInput,
} from './models'

const base: NewFeeInput = {
  name: '山田 太郎',
  phone: '090-1234-5678',
  email: '',
  reference: '',
  reason: '',
  amount: 5000,
  taxAmount: 0,
  dueDate: '2026-12-15',
  notes: '',
  sendSms: true,
  sendEmail: false,
  smsConsent: true,
}

const fee = (overrides: Partial<FeeInvoice> = {}): FeeInvoice => ({
  id: 'inv_1',
  invoiceNumber: 'INV-1',
  lineItems: [],
  dueDate: '2026-12-15',
  status: 'Sent',
  currency: 'JPY',
  totalAmount: 5000,
  paymentLinkStatus: 'Ready',
  paymentLinkUrl: 'https://pay.example/p/1',
  smsDeliveryStatus: 'Sent',
  emailDeliveryStatus: null,
  ...overrides,
})

describe('normalizePhone', () => {
  it('turns Japanese domestic numbers into E.164', () => {
    expect(normalizePhone('090-1234-5678')).toBe('+819012345678')
    expect(normalizePhone('03 1234 5678')).toBe('+81312345678')
    expect(normalizePhone('+81 90 1234 5678')).toBe('+819012345678')
  })

  it('returns empty for unreadable numbers', () => {
    expect(normalizePhone('')).toBe('')
    expect(normalizePhone('12345')).toBe('')
    expect(normalizePhone('+0123')).toBe('')
  })
})

describe('validateNewFee', () => {
  it('accepts a complete SMS fee', () => {
    expect(validateNewFee(base)).toEqual([])
  })

  it('refuses a total under the online payment minimum', () => {
    expect(validateNewFee({ ...base, amount: 40, taxAmount: 9 })).toHaveLength(1)
    expect(validateNewFee({ ...base, amount: 40, taxAmount: 10 })).toEqual([])
  })

  it('needs a phone and consent for SMS, an email for email', () => {
    expect(validateNewFee({ ...base, phone: '' }).join()).toContain('SMS の送り先')
    expect(validateNewFee({ ...base, smsConsent: false }).join()).toContain('同意')
    expect(validateNewFee({ ...base, sendEmail: true }).join()).toContain('メール')
  })

  it('allows a link-only fee with no notice', () => {
    expect(validateNewFee({ ...base, sendSms: false, phone: '' })).toEqual([])
  })
})

describe('createFeeRequestBody', () => {
  it('builds the dedicated API body with an out-of-scope line and the marker', () => {
    const submission = buildSubmission({ ...base, reference: 'RSV-1', reason: '当日キャンセル' }, { smsMessage: '{company}\n{url}' })
    expect(createFeeRequestBody(submission, 'key')).toEqual({
      idempotencyKey: 'key',
      billTo: { name: '山田 太郎', phone: '+819012345678' },
      lineItems: [{ description: 'キャンセル料 (RSV-1)', quantity: 1, unitPrice: 5000, taxCategory: 'out_of_scope' }],
      dueDate: '2026-12-15',
      currency: 'JPY',
      taxCategory: 'out_of_scope',
      taxAmount: 0,
      notes: `${CANCELLATION_FEE_MARKER}\nキャンセル料のご請求です。\n対象: RSV-1\n理由: 当日キャンセル`,
      createPaymentLink: true,
      paymentLinkProvider: 'stripe',
      sendEmail: false,
      sendSms: true,
      smsMessage: '{company}\n{url}',
      notificationTemplate: { shortSmsLink: true },
    })
  })

  it('drops the SMS wording when SMS is not sent', () => {
    const submission = buildSubmission({ ...base, sendSms: false }, { smsMessage: 'x' })
    expect(createFeeRequestBody(submission, 'key')).not.toHaveProperty('smsMessage')
  })
})

describe('display status and summary', () => {
  it('shows an unpaid fee past its due date as overdue', () => {
    expect(displayStatus(fee({ dueDate: '2026-12-01' }), '2026-12-09')).toBe('Overdue')
    expect(displayStatus(fee({ dueDate: '2026-12-09' }), '2026-12-09')).toBe('Sent')
    expect(displayStatus(fee({ status: 'Paid', dueDate: '2026-12-01' }), '2026-12-09')).toBe('Paid')
  })

  it('totals unpaid, overdue and paid, leaving void out', () => {
    expect(summarize([
      fee({ totalAmount: 1000, dueDate: '2026-12-01' }),
      fee({ totalAmount: 2000, status: 'Paid' }),
      fee({ totalAmount: 4000, status: 'Void' }),
    ], '2026-12-09')).toEqual({ count: 3, unpaid: 1000, overdue: 1, paid: 2000 })
  })
})

describe('delivery', () => {
  it('names the failed channel and its fix', () => {
    const failures = deliveryFailures(fee({ smsDeliveryStatus: 'Failed', smsDeliveryFailureCode: 'BillingNotReady' }))
    expect(failures).toEqual([{ channel: 'sms', label: 'SMS', reason: expect.stringContaining('残高') }])
  })

  it('treats a sent fee as complete and a draft as needing fulfilment', () => {
    const sms = { sendEmail: false, sendSms: true }
    expect(fulfillmentIssue(fee(), sms)).toBeUndefined()
    expect(needsInitialFulfillment(fee(), sms)).toBe(false)
    expect(needsInitialFulfillment(fee({ status: 'Draft', smsDeliveryStatus: 'Pending', paymentLinkStatus: null, paymentLinkUrl: null }), sms)).toBe(true)
    expect(needsInitialFulfillment(fee({ status: 'Paid' }), sms)).toBe(false)
    expect(fulfillmentIssue(fee({ paymentLinkUrl: null }), sms)).toContain('支払いリンク')
  })

  it('resends by the channels used plus an email added later', () => {
    expect(resendChannels(fee())).toEqual({ sendEmail: false, sendSms: true })
    expect(resendChannels(fee({ clientEmail: 'a@example.com' }))).toEqual({ sendEmail: true, sendSms: true })
  })
})

describe('misc', () => {
  it('makes lowercase UUID keys', () => {
    expect(newIdempotencyKey()).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('treats paid and void as closed', () => {
    expect(isOpen('Sent')).toBe(true)
    expect(isOpen('Paid')).toBe(false)
    expect(isOpen('Void')).toBe(false)
  })
})

describe('isTestAddress', () => {
  it('accepts only addresses that belong to no one', () => {
    expect(isTestAddress('taro@example.com')).toBe(true)
    expect(isTestAddress('Taro@Mail.Example.COM')).toBe(true)
    expect(isTestAddress('a@shop.test')).toBe(true)
    expect(isTestAddress('a@gmail.com')).toBe(false)
    expect(isTestAddress('a@example.com.evil.jp')).toBe(false)
    expect(isTestAddress('a@notexample.com')).toBe(false)
    expect(isTestAddress('example.com')).toBe(false)
  })
})
