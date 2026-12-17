import { afterEach, describe, expect, it, vi } from 'vitest'
import { fieldApiJson } from '../api'
import {
  applyDigestChange,
  collectionRate,
  digestReceivers,
  monthLabel,
  saveDigestSettings,
  totalOf,
  type MonthSummary,
} from './results'

vi.mock('../api', () => ({ fieldApiJson: vi.fn() }))

afterEach(() => vi.clearAllMocks())

const month = (values: Partial<MonthSummary>): MonthSummary => ({
  month: '2026-12',
  sentCount: 0,
  billedAmount: 0,
  paidCount: 0,
  collectedAmount: 0,
  unpaidCount: 0,
  unpaidAmount: 0,
  ...values,
})

describe('monthLabel', () => {
  it('reads a Field month in Japanese', () => {
    expect(monthLabel('2026-01')).toBe('2026年1月')
    expect(monthLabel('2026-12')).toBe('2026年12月')
  })

  it('leaves anything else as it came', () => {
    expect(monthLabel('2026/12')).toBe('2026/12')
  })
})

describe('collectionRate', () => {
  it('is the collected share of what was billed, rounded down', () => {
    expect(collectionRate(month({ billedAmount: 30000, collectedAmount: 20000 }))).toBe(66)
    expect(collectionRate(month({ billedAmount: 5000, collectedAmount: 5000 }))).toBe(100)
  })

  it('is empty for a month with nothing billed', () => {
    expect(collectionRate(month({}))).toBeNull()
  })
})

describe('totalOf', () => {
  it('adds up every month shown', () => {
    const total = totalOf([
      month({ sentCount: 2, billedAmount: 10000, paidCount: 1, collectedAmount: 5000, unpaidCount: 1, unpaidAmount: 5000 }),
      month({ month: '2026-11', sentCount: 1, billedAmount: 3000, paidCount: 1, collectedAmount: 3000 }),
    ])
    expect(total).toEqual({
      sentCount: 3,
      billedAmount: 13000,
      paidCount: 2,
      collectedAmount: 8000,
      unpaidCount: 1,
      unpaidAmount: 5000,
    })
  })
})

describe('saveDigestSettings', () => {
  it('has the email link to yakusoku', () => {
    saveDigestSettings({ enabled: true, recipients: ['keiri@example.com'], weekday: 1 })
    const [path, init] = vi.mocked(fieldApiJson).mock.calls[0]!
    expect(path).toBe('/v1/cancellation-fees/digest-settings')
    expect(JSON.parse(String(init?.body))).toEqual({
      enabled: true, recipients: ['keiri@example.com'], weekday: 1, linkApp: 'yakusoku',
    })
  })
})

describe('applyDigestChange', () => {
  const on = { enabled: true, recipients: ['keiri@example.com'], weekday: 1 }

  it('adds the signed-in user and keeps everyone else', () => {
    expect(applyDigestChange(on, { me: 'Front@Example.com', receive: true, removed: [] })).toEqual({
      enabled: true, recipients: ['keiri@example.com', 'front@example.com'], weekday: 1,
    })
  })

  it('does not add the same user twice', () => {
    expect(applyDigestChange(on, { me: 'keiri@example.com', receive: true, removed: [], weekday: 3 })).toEqual({
      enabled: true, recipients: ['keiri@example.com'], weekday: 3,
    })
  })

  it('stops only the signed-in user while someone else gets it', () => {
    const both = { ...on, recipients: ['front@example.com', 'keiri@example.com'] }
    expect(applyDigestChange(both, { me: 'front@example.com', receive: false, removed: [] })).toEqual(on)
  })

  it('turns the email off when nobody is left', () => {
    expect(applyDigestChange(on, { me: 'front@example.com', receive: false, removed: ['keiri@example.com'] })).toEqual({
      enabled: false, recipients: [], weekday: 1,
    })
  })

  it('does not start sending to addresses kept while the email was off', () => {
    const off = { ...on, enabled: false }
    expect(digestReceivers(off)).toEqual([])
    expect(applyDigestChange(off, { me: 'front@example.com', receive: true, removed: [] }).recipients).toEqual(['front@example.com'])
  })
})
