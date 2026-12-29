import { describe, expect, it } from 'vitest'
import { wordingRequestFields } from './models'
import {
  initialTemplate,
  mergeTemplates,
  renderSubject,
  renderTemplate,
  type NotificationTemplate,
} from './templates'
import { isBuiltin, SAMPLE_PAYMENT_URL, smsPartCount, templateProblems, type TemplateDraft } from './templates'

const saved = (overrides: Partial<NotificationTemplate>): NotificationTemplate => ({
  id: 'tpl_1',
  channel: 'sms',
  name: '雨天中止',
  subject: '',
  body: '{company}です。\n{url}',
  ...overrides,
})

const values = {
  company: 'サンプルゴルフ場',
  amount: '5000',
  dueDate: '2026-12-15',
  customerName: '山田 太郎',
  reservation: 'RSV-1001',
}
const standIns = { invoiceNumber: '（発行時）', contact: 'サンプルゴルフ場' }

describe('mergeTemplates', () => {
  it('lists the built-in wordings, then the saved ones', () => {
    const merged = mergeTemplates('sms', [saved({})])
    expect(merged.map(template => template.name)).toEqual(['初回のご案内', '支払期限のご案内', '雨天中止'])
  })

  it('lets a saved template replace the built-in one of the same name', () => {
    const custom = saved({ name: '初回のご案内' })
    const merged = mergeTemplates('sms', [custom])
    expect(merged.filter(template => template.name === custom.name)).toEqual([custom])
  })

  it('keeps a facility’s own template even if it is named 短文', () => {
    const custom = saved({ name: '短文', isDefault: true })
    expect(initialTemplate(mergeTemplates('sms', [custom]))).toEqual(custom)
  })

  it('starts on the saved default when the facility set one', () => {
    const merged = mergeTemplates('sms', [saved({ isDefault: true })])
    expect(initialTemplate(merged)?.id).toBe('tpl_1')
    expect(initialTemplate(mergeTemplates('sms', []))?.id).toBe('sms-initial')
  })
})

describe('renderTemplate', () => {
  it('fills in the facility, amount, due date and link', () => {
    const text = renderTemplate(
      { channel: 'sms', body: '{company}\nキャンセル料 {amount}円を{dueDate}までに\n{url}' },
      values,
      standIns,
    )
    expect(text).toBe(`サンプルゴルフ場\nキャンセル料 5000円を2026-12-15までに\n${SAMPLE_PAYMENT_URL}`)
  })

  it('drops the facility line when the facility has no name, as Field does', () => {
    const text = renderTemplate({ channel: 'sms', body: '{company}\n{url}' }, { ...values, company: ' ' }, standIns)
    expect(text).toBe(SAMPLE_PAYMENT_URL)
  })

  it('always ends with the payment link', () => {
    expect(renderTemplate({ channel: 'sms', body: 'お支払いください' }, values, standIns))
      .toBe(`お支払いください\n${SAMPLE_PAYMENT_URL}`)
  })

  it('leaves an unknown placeholder visible', () => {
    expect(renderTemplate({ channel: 'email', body: '{foo} {url}' }, values, standIns))
      .toBe(`{foo} ${SAMPLE_PAYMENT_URL}`)
  })

  it('fills the email subject', () => {
    expect(renderSubject('【{company}】{customerName} 様', values)).toBe('【サンプルゴルフ場】山田 太郎 様')
  })
})

describe('wordingRequestFields', () => {
  const email = { subject: '【{company}】ご案内', body: '{customerName} 様\n{url}' }

  it('sends the SMS body as a template with a short link', () => {
    expect(wordingRequestFields({ sendEmail: false, sendSms: true, smsMessage: ' {company}\n{url} ' })).toEqual({
      smsMessage: '{company}\n{url}',
      notificationTemplate: { shortSmsLink: true },
    })
  })

  it('sends the email wording with the booking it names', () => {
    expect(wordingRequestFields({ sendEmail: true, sendSms: false, emailTemplate: email, reservation: 'RSV-1' })).toEqual({
      notificationTemplate: { email, reservation: 'RSV-1' },
    })
  })

  it('sends nothing for a channel that is not used, or with the standard email', () => {
    expect(wordingRequestFields({ sendEmail: false, sendSms: false, smsMessage: 'x', emailTemplate: email })).toEqual({})
    expect(wordingRequestFields({ sendEmail: true, sendSms: false, reservation: 'RSV-1' })).toEqual({})
  })
})

describe('smsPartCount', () => {
  it('bills 70 characters as one part and 67 per part beyond', () => {
    expect(smsPartCount('あ'.repeat(70))).toBe(1)
    expect(smsPartCount('あ'.repeat(71))).toBe(2)
    expect(smsPartCount('あ'.repeat(134))).toBe(2)
    expect(smsPartCount('あ'.repeat(135))).toBe(3)
    expect(smsPartCount('')).toBe(1)
  })
})

describe('templateProblems', () => {
  const draft = (overrides: Partial<TemplateDraft>): TemplateDraft => ({
    channel: 'sms', name: '雨天中止', subject: '', body: '{company}\n{url}', isDefault: false, ...overrides,
  })

  it('accepts what Field accepts', () => {
    expect(templateProblems(draft({}))).toEqual([])
    expect(templateProblems(draft({ channel: 'email', subject: '【{company}】', body: '{customerName} 様 {reservation} {contact}' }))).toEqual([])
  })

  it('names what Field would refuse', () => {
    expect(templateProblems(draft({ name: ' ' })).join()).toContain('名前')
    expect(templateProblems(draft({ body: '' })).join()).toContain('本文')
    expect(templateProblems(draft({ body: 'あ'.repeat(501) })).join()).toContain('500')
    expect(templateProblems(draft({ body: '{customerName}' })).join()).toContain('{customerName}')
    expect(templateProblems(draft({ body: '{nope}' })).join()).toContain('{nope}')
    expect(templateProblems(draft({ channel: 'email', subject: '' })).join()).toContain('件名')
    expect(templateProblems(draft({ channel: 'email', subject: 'a\nb' })).join()).toContain('件名')
  })

  it('tells built-in templates from saved ones', () => {
    expect(isBuiltin({ id: 'sms-initial' })).toBe(true)
    expect(isBuiltin({ id: 'qemtpl_01' })).toBe(false)
  })
})
