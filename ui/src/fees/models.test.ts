import { describe, expect, it } from 'vitest'
import { createFeeRequestBody, isOpen, newIdempotencyKey, normalizePhone, validateNewFee, type NewFeeInput } from './models'

const base: NewFeeInput = {
  name: '山田 太郎',
  phone: '090-1234-5678',
  email: '',
  amount: 5000,
  description: 'キャンセル料',
  dueDate: '2026-12-15',
  notes: '',
  sendSms: true,
  sendEmail: false,
}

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

  it('needs a phone for SMS and an email for email', () => {
    expect(validateNewFee({ ...base, phone: '' })).toContain('SMSで送るには電話番号が必要です。')
    expect(validateNewFee({ ...base, sendEmail: true })).toContain('メールで送るにはメールアドレスが必要です。')
  })

  it('needs at least one channel and a positive whole amount', () => {
    expect(validateNewFee({ ...base, sendSms: false })).toContain('SMSかメールのどちらかを選んでください。')
    expect(validateNewFee({ ...base, amount: 0 })).toContain('金額は1円以上の整数で入力してください。')
  })
})

describe('createFeeRequestBody', () => {
  it('builds the Field cancellation-fee body without empty fields', () => {
    expect(createFeeRequestBody(base, 'key')).toEqual({
      idempotencyKey: 'key',
      billTo: { name: '山田 太郎', phone: '+819012345678' },
      lineItems: [{ description: 'キャンセル料', quantity: 1, unitPrice: 5000 }],
      dueDate: '2026-12-15',
      currency: 'JPY',
      createPaymentLink: true,
      paymentLinkProvider: 'stripe',
      sendEmail: false,
      sendSms: true,
    })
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
