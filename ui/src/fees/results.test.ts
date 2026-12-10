import { describe, expect, it } from 'vitest'
import {
  collectionRate,
  digestProblems,
  monthLabel,
  parseRecipients,
  totalOf,
  type MonthSummary,
} from './results'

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

describe('parseRecipients', () => {
  it('splits lines, commas and spaces, lower-cases and drops repeats', () => {
    expect(parseRecipients('Front@Example.com\nkeiri@example.com, front@example.com  \n\n')).toEqual([
      'front@example.com',
      'keiri@example.com',
    ])
  })

  it('is empty for an empty box', () => {
    expect(parseRecipients('  \n ')).toEqual([])
  })
})

describe('digestProblems', () => {
  it('accepts a turned-off email with nobody to send to', () => {
    expect(digestProblems({ enabled: false, recipients: [], weekday: 1 })).toEqual([])
  })

  it('needs a recipient to turn the email on', () => {
    expect(digestProblems({ enabled: true, recipients: [], weekday: 1 })).toEqual([
      '週次メールを送るには、送り先を 1 件以上入れてください。',
    ])
  })

  it('names addresses that are not email addresses', () => {
    expect(digestProblems({ enabled: true, recipients: ['front@example.com', 'keiri'], weekday: 1 })).toEqual([
      'メールアドレスの形になっていません: keiri',
    ])
  })

  it('refuses more than ten recipients and an unknown day', () => {
    const recipients = Array.from({ length: 11 }, (_, index) => `user${index}@example.com`)
    expect(digestProblems({ enabled: true, recipients, weekday: 8 })).toEqual([
      '送り先は 10 件までです。',
      '曜日を選んでください。',
    ])
  })
})
