import { describe, expect, it } from 'vitest'
import { createFeeRequestBody, displayStatus, fulfillmentIssue, needsInitialFulfillment, type FeeInvoice } from '../fees/models'
import { handleDemoRequest, memoryStore, payDemoFee, seedState, summarizeDemo, weeklyDigestPreview, type DemoState } from './field'

const NOW = new Date('2026-12-10T05:00:00Z')
const ORIGIN = 'https://yakusoku.txcloud.app'

function setup() {
  const store = memoryStore(seedState(NOW, ORIGIN))
  const call = <T>(path: string, init: RequestInit = {}) => handleDemoRequest(store, path, init, NOW, ORIGIN) as T
  const state = () => store.load() as DemoState
  return { store, call, state }
}

const submission = {
  billTo: { name: '見本 花子', phone: '+819000000199', email: 'mihon@example.com' },
  recipientName: '見本 花子',
  clientEmail: 'mihon@example.com',
  clientPhone: '+819000000199',
  dueDate: '2026-12-24',
  taxAmount: 0,
  notes: 'キャンセル料のご請求です。',
  description: 'キャンセル料 (1組4名)',
  amount: 12000,
  sendEmail: true,
  sendSms: true,
  reservation: '1組4名',
  smsMessage: '{company}\nキャンセル料 {amount}円\n{url}',
  emailTemplate: { subject: '【{company}】キャンセル料', body: '{customerName} 様\n{reservation}\n{url}' },
}

describe('demo sample data', () => {
  it('has fees in every state the screens show', () => {
    const { fees } = seedState(NOW, ORIGIN)
    const shown = new Set(fees.map(fee => displayStatus(fee, '2026-12-10')))
    expect(shown).toEqual(new Set(['Paid', 'Sent', 'Overdue', 'Void', 'SendFailed']))
  })

  it('links every sent fee to the demo payment page, never to Stripe', () => {
    for (const fee of seedState(NOW, ORIGIN).fees) {
      expect(fee.paymentLinkUrl).toBe(`${ORIGIN}/demo/pay/${fee.id}`)
    }
  })

  it('only uses example addresses', () => {
    const state = seedState(NOW, ORIGIN)
    for (const message of state.outbox.filter(item => item.channel === 'email')) {
      expect(message.to.endsWith('@example.com')).toBe(true)
    }
    expect(state.digest.recipients.every(address => address.endsWith('@example.com'))).toBe(true)
  })
})

describe('the demo Field API', () => {
  it('creates, sends to the outbox, and replays the same key', () => {
    const { call, state } = setup()
    const body = JSON.stringify(createFeeRequestBody(submission, '0b6f5d1e-3c2a-4b1d-9e8f-123456789abc'))
    const created = call<FeeInvoice>('/v1/cancellation-fees', { method: 'POST', body })
    expect(created.status).toBe('Sent')
    expect(needsInitialFulfillment(created, { sendEmail: true, sendSms: true })).toBe(false)
    expect(fulfillmentIssue(created, { sendEmail: true, sendSms: true })).toBeUndefined()
    const sent = state().outbox.filter(message => message.feeId === created.id)
    expect(sent.map(message => message.channel).sort()).toEqual(['email', 'sms'])
    expect(sent.find(message => message.channel === 'sms')!.body).toContain(created.paymentLinkUrl!)
    expect(sent.find(message => message.channel === 'email')!.body).toContain('1組4名')
    // The same words the create form previewed before sending.
    expect(sent.find(message => message.channel === 'sms')!.body)
      .toBe(`デモ ゴルフ倶楽部\nキャンセル料 12000円\n${created.paymentLinkUrl}`)
    expect(sent.find(message => message.channel === 'email')!.subject).toBe('【デモ ゴルフ倶楽部】キャンセル料')

    const again = call<FeeInvoice>('/v1/cancellation-fees', { method: 'POST', body })
    expect(again.id).toBe(created.id)
    expect(state().outbox.filter(message => message.feeId === created.id)).toHaveLength(2)
  })

  it('numbers invoices one after another, apart from the messages', () => {
    const { call, state } = setup()
    const numbers = state().fees.map(fee => fee.invoiceNumber).sort()
    expect(numbers).toEqual(numbers.map((_, index) => `CF-2026-${String(index + 1).padStart(4, '0')}`))
    const body = JSON.stringify(createFeeRequestBody(submission, '0b6f5d1e-3c2a-4b1d-9e8f-000000000001'))
    const created = call<FeeInvoice>('/v1/cancellation-fees', { method: 'POST', body })
    expect(created.invoiceNumber).toBe(`CF-2026-${String(numbers.length + 1).padStart(4, '0')}`)
    const ids = state().outbox.map(message => message.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('resends a failed SMS and sends once per key', () => {
    const { call, state } = setup()
    const failed = state().fees.find(fee => fee.status === 'SendFailed')!
    const init = { method: 'POST', body: JSON.stringify({ idempotencyKey: 'k1', sendEmail: false, sendSms: true }) }
    const resent = call<FeeInvoice>(`/v1/cancellation-fees/${failed.id}/send`, init)
    call(`/v1/cancellation-fees/${failed.id}/send`, init)
    expect(resent.status).toBe('Sent')
    expect(resent.smsDeliveryStatus).toBe('Sent')
    expect(state().outbox.filter(message => message.feeId === failed.id)).toHaveLength(2)
  })

  it('marks paid from the payment page and refuses to void a paid fee', () => {
    const { call, store, state } = setup()
    const open = state().fees.find(fee => fee.status === 'Sent')!
    const current = state()
    payDemoFee(current, open.id, NOW)
    store.save(current)
    expect(call<FeeInvoice>(`/v1/cancellation-fees/${open.id}`).status).toBe('Paid')
    expect(() => call(`/v1/cancellation-fees/${open.id}/void`, { method: 'POST', body: '{"reason":"x"}' })).toThrow(/取り消せません/)
  })

  it('pages the list and answers 404 for what Field would not relay', () => {
    const { call } = setup()
    const first = call<{ items: FeeInvoice[] }>('/v1/cancellation-fees?limit=5&offset=0')
    const rest = call<{ items: FeeInvoice[] }>('/v1/cancellation-fees?limit=5&offset=5')
    expect(first.items).toHaveLength(5)
    expect(rest.items.length).toBeGreaterThan(0)
    expect(() => call('/v1/invoices')).toThrow()
  })

  it('finds customers by name, kana and phone', () => {
    const { call } = setup()
    const byName = call<{ items: { name: string }[] }>('/v1/storekit/customers?name=山田&limit=10')
    const byKana = call<{ items: { name: string }[] }>('/v1/storekit/customers?name=スズキ&limit=10')
    const byPhone = call<{ items: { name: string }[] }>('/v1/storekit/customers?phone=090-0000-0103&limit=10')
    expect(byName.items.map(item => item.name)).toEqual(['山田 太郎'])
    expect(byKana.items.map(item => item.name)).toEqual(['鈴木 一郎'])
    expect(byPhone.items.map(item => item.name)).toEqual(['高橋 花子'])
  })

  it('saves the weekly email settings and the logo', () => {
    const { call } = setup()
    const saved = call<{ recipients: string[] }>('/v1/cancellation-fees/digest-settings', {
      method: 'PUT', body: JSON.stringify({ enabled: true, recipients: ['a@example.com'], weekday: 3 }),
    })
    expect(saved.recipients).toEqual(['a@example.com'])
    const sent = call<{ sent: string[] }>('/v1/cancellation-fees/digest-settings/send', { method: 'POST', body: '{}' })
    expect(sent.sent).toEqual(['a@example.com'])
    const logo = { filename: 'l.png', contentType: 'image/png', dataBase64: 'AA==' }
    call('/v1/cancellation-fees/logo', { method: 'PUT', body: JSON.stringify(logo) })
    expect(call<{ logo: unknown }>('/v1/cancellation-fees/logo').logo).toEqual({ ...logo, updatedAt: NOW.toISOString() })
    call('/v1/cancellation-fees/logo', { method: 'DELETE' })
    expect(call<{ logo: unknown }>('/v1/cancellation-fees/logo').logo).toBeNull()
  })
})

describe('demo monthly results and weekly email', () => {
  it('counts each fee in the month it was sent and leaves voided fees out', () => {
    const state = seedState(NOW, ORIGIN)
    const summary = summarizeDemo(state, 12, NOW)
    expect(summary.months).toHaveLength(12)
    expect(summary.months[0]!.month).toBe('2026-12')
    const total = summary.months.reduce((sum, month) => sum + month.billedAmount, 0)
    const expected = state.fees.filter(fee => fee.sentAt && fee.status !== 'Void').reduce((sum, fee) => sum + fee.totalAmount, 0)
    expect(total).toBe(expected)
    for (const month of summary.months) {
      expect(month.collectedAmount + month.unpaidAmount).toBe(month.billedAmount)
    }
  })

  it('lists unpaid fees in the weekly email', () => {
    const state = seedState(NOW, ORIGIN)
    const preview = weeklyDigestPreview(state, NOW)
    expect(preview.subject).toContain('デモ ゴルフ倶楽部')
    expect(preview.body).toContain('山本 さくら様')
    expect(preview.body).toContain('（期限超過）')
  })
})

describe('demo templates', () => {
  const write = '/v1/cancellation-fees/templates'
  const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })

  it('saves, lists, changes and removes a template per channel', () => {
    const { call } = setup()
    const created = call<{ id: string }>(`${write}?channel=sms`, post({ name: '雨天中止', subject: '', body: '{company}\n{url}', isDefault: true }))
    expect(call<{ items: { name: string }[] }>('/v1/cancellation-fees/templates?channel=sms').items.map(item => item.name)).toEqual(['雨天中止'])
    expect(call<{ items: unknown[] }>('/v1/cancellation-fees/templates?channel=email').items).toEqual([])

    call(`${write}/${created.id}?channel=sms`, { method: 'PUT', body: JSON.stringify({ name: '雨天中止', subject: '', body: '中止です {url}', isDefault: false }) })
    expect(call<{ items: { body: string; isDefault: boolean }[] }>('/v1/cancellation-fees/templates?channel=sms').items[0]).toMatchObject({ body: '中止です {url}', isDefault: false })

    call(`${write}/${created.id}?channel=sms`, { method: 'DELETE' })
    expect(call<{ items: unknown[] }>('/v1/cancellation-fees/templates?channel=sms').items).toEqual([])
  })

  it('refuses what Field refuses', () => {
    const { call } = setup()
    expect(() => call(`${write}?channel=quotation`, post({ name: 'x', subject: '', body: 'x' }))).toThrow()
    expect(() => call(`${write}?channel=sms`, post({ name: 'x', subject: '', body: '{customerName}' }))).toThrow('customerName')
    call(`${write}?channel=sms`, post({ name: '同じ', subject: '', body: 'a' }))
    expect(() => call(`${write}?channel=sms`, post({ name: '同じ', subject: '', body: 'b' }))).toThrow('already exists')
  })
})
