/**
 * A stand-in for Field's cancellation-fee API that lives in the browser.
 *
 * The demo (`/demo`) runs every screen against this instead of Field: no
 * login, no tenant, nothing leaves the browser. SMS and email are written to
 * an outbox the demo shows instead of being sent, and the payment link opens
 * the demo's own payment page, which marks the fee paid without a card.
 *
 * It answers the same paths and shapes the screens use against Field, so the
 * screens need no demo branches of their own.
 */
import { BUILTIN_TEMPLATES, renderSubject, renderTemplate as renderNotice, templateProblems, type PreviewValues } from '../fees/templates'
import type { FeeInvoice, FeeStatus } from '../fees/models'
import { addDays, CANCELLATION_FEE_MARKER, TIME_ZONE } from '../fees/models'
import type { DigestSettings, FeeSummary, MonthSummary } from '../fees/results'
import { LOGO_PATH, type StorefrontLogo } from '../fees/logo'

export const DEMO_TENANT = { id: 'demo', name: 'デモ ゴルフ倶楽部', platformId: 'demo' } as const
export const DEMO_USER = { id: 'demo', name: 'デモ担当者', email: 'demo@example.com' }

export type DemoMessage = {
  id: string
  /** Empty for the weekly email, which is about no single fee. */
  feeId: string
  invoiceNumber: string
  channel: 'sms' | 'email'
  to: string
  subject?: string
  body: string
  sentAt: string
  failed?: boolean
}

type Wording = { smsMessage?: string; email?: { subject: string; body: string }; reservation?: string }

export type DemoTemplate = { id: string; channel: 'sms' | 'email'; name: string; subject: string; body: string; isDefault: boolean }

export type DemoCustomer = { id: string; name: string; name_kana: string; phone: string; email: string }

type DemoProfile = {
  displayName: string
  phoneNumber?: string | null
  contactEmail?: string | null
  logo?: StorefrontLogo | null
}

export type DemoState = {
  version: 2
  /** The last invoice number used. Messages are numbered apart from it. */
  seq: number
  fees: FeeInvoice[]
  wording: Record<string, Wording>
  outbox: DemoMessage[]
  /** Idempotency keys already used, to the result they gave. */
  keys: Record<string, string>
  digest: DigestSettings
  /** Saved SMS and email templates. Absent in a state saved before templates could be edited. */
  templates?: DemoTemplate[]
  profile: DemoProfile
  customers: DemoCustomer[]
}

export class DemoApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'DemoApiError'
  }
}

// --- storage ------------------------------------------------------------------

export const DEMO_STATE_KEY = 'yakusoku.demo.state.v2'

export type DemoStore = { load(): DemoState | undefined; save(state: DemoState): void; clear(): void }

let memory: DemoState | undefined

/** localStorage, so the payment page opened in another tab sees the same fees. */
export const browserStore: DemoStore = {
  load() {
    try {
      const raw = localStorage.getItem(DEMO_STATE_KEY)
      if (!raw) return memory
      const parsed = JSON.parse(raw) as DemoState
      return parsed.version === 2 ? parsed : undefined
    } catch {
      return memory
    }
  },
  save(state) {
    memory = state
    try {
      localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(state))
    } catch {
      // Private mode: the demo lasts for this tab.
    }
  },
  clear() {
    memory = undefined
    try {
      localStorage.removeItem(DEMO_STATE_KEY)
    } catch {
      // Nothing stored.
    }
  },
}

export function memoryStore(initial?: DemoState): DemoStore {
  let state = initial
  return {
    load: () => state,
    save: next => {
      state = next
    },
    clear: () => {
      state = undefined
    },
  }
}

// --- the sample data ----------------------------------------------------------

const CUSTOMERS: DemoCustomer[] = [
  { id: 'cus_demo_01', name: '山田 太郎', name_kana: 'ヤマダ タロウ', phone: '+819000000101', email: 'yamada@example.com' },
  { id: 'cus_demo_02', name: '鈴木 一郎', name_kana: 'スズキ イチロウ', phone: '+819000000102', email: 'suzuki@example.com' },
  { id: 'cus_demo_03', name: '高橋 花子', name_kana: 'タカハシ ハナコ', phone: '+819000000103', email: 'takahashi@example.com' },
  { id: 'cus_demo_04', name: '田中 健', name_kana: 'タナカ ケン', phone: '+819000000104', email: 'tanaka@example.com' },
  { id: 'cus_demo_05', name: '伊藤 美咲', name_kana: 'イトウ ミサキ', phone: '+819000000105', email: 'ito@example.com' },
  { id: 'cus_demo_06', name: '渡辺 誠', name_kana: 'ワタナベ マコト', phone: '+819000000106', email: 'watanabe@example.com' },
  { id: 'cus_demo_07', name: '山本 さくら', name_kana: 'ヤマモト サクラ', phone: '+819000000107', email: 'yamamoto@example.com' },
  { id: 'cus_demo_08', name: '中村 大輔', name_kana: 'ナカムラ ダイスケ', phone: '+819000000108', email: 'nakamura@example.com' },
  { id: 'cus_demo_09', name: '小林 直子', name_kana: 'コバヤシ ナオコ', phone: '+819000000109', email: 'kobayashi@example.com' },
  { id: 'cus_demo_10', name: '加藤 翔', name_kana: 'カトウ ショウ', phone: '+819000000110', email: 'kato@example.com' },
  { id: 'cus_demo_11', name: '吉田 恵', name_kana: 'ヨシダ メグミ', phone: '+819000000111', email: 'yoshida@example.com' },
]

type Seed = {
  customer: number
  daysAgo: number
  amount: number
  reservation: string
  /** Days after sending it was paid. */
  paidAfter?: number
  void?: string
  smsFails?: boolean
  email?: boolean
}

/** About five months of fees: mostly paid, one overdue, one voided, one that did not reach. */
const SEEDS: Seed[] = [
  { customer: 1, daysAgo: 150, amount: 8800, reservation: '1組4名 平日プレー', paidAfter: 3 },
  { customer: 2, daysAgo: 130, amount: 16500, reservation: '2組8名 土曜プレー', paidAfter: 6, email: true },
  { customer: 3, daysAgo: 101, amount: 5500, reservation: '1名 平日プレー', paidAfter: 1 },
  { customer: 4, daysAgo: 95, amount: 22000, reservation: 'コンペ 3組12名', void: '天候不良のため請求を取り消し' },
  { customer: 5, daysAgo: 70, amount: 13200, reservation: '1組4名 日曜プレー', paidAfter: 9 },
  { customer: 6, daysAgo: 60, amount: 7700, reservation: '1組3名 平日プレー', email: true },
  { customer: 7, daysAgo: 40, amount: 19800, reservation: '2組7名 土曜プレー', paidAfter: 2 },
  { customer: 8, daysAgo: 20, amount: 11000, reservation: '1組4名 祝日プレー', paidAfter: 4 },
  { customer: 9, daysAgo: 12, amount: 6600, reservation: '1組2名 平日プレー' },
  { customer: 10, daysAgo: 5, amount: 9900, reservation: '1組3名 土曜プレー', smsFails: true },
  { customer: 0, daysAgo: 2, amount: 14300, reservation: '1組4名 日曜プレー', email: true },
]

const DUE_DAYS = 14

function jstDate(instant: Date) {
  return instant.toLocaleDateString('sv-SE', { timeZone: TIME_ZONE })
}

function jstMonth(iso: string) {
  return jstDate(new Date(iso)).slice(0, 7)
}

function daysBefore(now: Date, days: number, hour = 10) {
  const date = new Date(now.getTime() - days * 86_400_000)
  date.setUTCHours(hour - 9, 0, 0, 0)
  return date
}

function demoOrigin() {
  return typeof location === 'undefined' ? 'https://yakusoku.txcloud.app' : location.origin
}

export function demoPaymentUrl(id: string, origin = demoOrigin()) {
  return `${origin}/demo/pay/${encodeURIComponent(id)}`
}

export function seedState(now = new Date(), origin = demoOrigin()): DemoState {
  const state: DemoState = {
    version: 2,
    seq: 0,
    fees: [],
    wording: {},
    outbox: [],
    keys: {},
    digest: { enabled: true, recipients: [DEMO_USER.email], weekday: 1 },
    profile: {
      displayName: DEMO_TENANT.name,
      phoneNumber: '0120-000-000',
      contactEmail: 'info@example.com',
      logo: null,
    },
    customers: CUSTOMERS.map(customer => ({ ...customer })),
  }
  for (const seed of SEEDS) {
    const customer = CUSTOMERS[seed.customer]!
    const sentAt = daysBefore(now, seed.daysAgo)
    const fee = newFee(state, {
      name: customer.name,
      phone: customer.phone,
      email: seed.email ? customer.email : undefined,
      clientId: customer.id,
      amount: seed.amount,
      dueDate: addDays(jstDate(sentAt), DUE_DAYS),
      reservation: seed.reservation,
      reason: '前日のキャンセル',
      createdAt: sentAt.toISOString(),
    })
    deliver(state, fee, { sendSms: true, sendEmail: Boolean(seed.email) }, sentAt, origin, seed.smsFails)
    if (seed.paidAfter !== undefined) {
      fee.status = 'Paid'
      fee.paidAt = new Date(sentAt.getTime() + seed.paidAfter * 86_400_000 + 3 * 3_600_000).toISOString()
      fee.updatedAt = fee.paidAt
    }
    if (seed.void) {
      fee.status = 'Void'
      fee.notes = `${fee.notes}\n取消理由: ${seed.void}`
      fee.updatedAt = new Date(sentAt.getTime() + 86_400_000).toISOString()
    }
  }
  return state
}

// --- the fees -----------------------------------------------------------------

type NewFeeFields = {
  name: string
  phone?: string
  email?: string
  clientId?: string
  amount: number
  taxAmount?: number
  dueDate: string
  reservation?: string
  reason?: string
  notes?: string
  description?: string
  createdAt: string
}

function nextNumber(state: DemoState) {
  state.seq += 1
  return state.seq
}

function newFee(state: DemoState, fields: NewFeeFields): FeeInvoice {
  const seq = nextNumber(state)
  const id = `inv_demo_${String(seq).padStart(4, '0')}`
  const tax = fields.taxAmount ?? 0
  const notes = fields.notes ?? [
    CANCELLATION_FEE_MARKER,
    'キャンセル料のご請求です。',
    fields.reservation ? `対象: ${fields.reservation}` : null,
    fields.reason ? `理由: ${fields.reason}` : null,
  ].filter(Boolean).join('\n')
  const fee: FeeInvoice = {
    id,
    invoiceNumber: `CF-${fields.createdAt.slice(0, 4)}-${String(seq).padStart(4, '0')}`,
    clientId: fields.clientId ?? null,
    clientName: fields.name,
    clientEmail: fields.email ?? null,
    clientPhone: fields.phone ?? null,
    billTo: { kind: 'snapshot', snapshot: { name: fields.name, phone: fields.phone ?? null, email: fields.email ?? null } },
    lineItems: [{
      description: fields.description ?? (fields.reservation ? `キャンセル料 (${fields.reservation})` : 'キャンセル料'),
      quantity: 1,
      unitPrice: fields.amount,
      amount: fields.amount,
    }],
    dueDate: fields.dueDate,
    status: 'Draft',
    currency: 'JPY',
    subtotalAmount: fields.amount,
    taxAmount: tax,
    totalAmount: fields.amount + tax,
    paymentLinkUrl: null,
    paymentLinkStatus: 'Pending',
    emailDeliveryStatus: null,
    smsDeliveryStatus: null,
    notes,
    issuerName: state.profile.displayName,
    sentAt: null,
    paidAt: null,
    createdAt: fields.createdAt,
    updatedAt: fields.createdAt,
  }
  state.fees.unshift(fee)
  if (fields.reservation) state.wording[id] = { reservation: fields.reservation }
  return fee
}

function japaneseDate(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  return `${year}年${month}月${day}日`
}

function previewValues(fee: FeeInvoice, state: Pick<DemoState, 'profile' | 'wording'>): PreviewValues {
  return {
    company: state.profile.displayName,
    customerName: fee.clientName ?? fee.billTo?.snapshot?.name ?? '',
    amount: String(fee.totalAmount),
    dueDate: fee.dueDate,
    reservation: state.wording[fee.id]?.reservation ?? '',
    url: fee.paymentLinkUrl ?? undefined,
  }
}

/**
 * Fills a template exactly as the create form's preview does, so the outbox
 * shows the same words the user saw before sending.
 */
export function renderTemplate(
  template: { channel: 'sms' | 'email'; body: string },
  fee: FeeInvoice,
  state: Pick<DemoState, 'profile' | 'wording'>,
) {
  const contact = state.profile.phoneNumber ?? state.profile.contactEmail ?? state.profile.displayName
  return renderNotice(template, previewValues(fee, state), { invoiceNumber: fee.invoiceNumber, contact })
}

export function renderDemoSubject(subject: string, fee: FeeInvoice, state: Pick<DemoState, 'profile' | 'wording'>) {
  return renderSubject(subject, previewValues(fee, state))
}

const builtin = (id: string) => BUILTIN_TEMPLATES.find(template => template.id === id)!

/**
 * Makes the payment link and "sends" by the chosen channels: each message goes
 * to the outbox. A domestic number that is too short fails as Field's SMS
 * would, so the failed-send screens can be shown.
 */
function deliver(
  state: DemoState,
  fee: FeeInvoice,
  channels: { sendEmail: boolean; sendSms: boolean },
  at: Date,
  origin: string,
  forceSmsFailure = false,
) {
  fee.paymentLinkUrl ??= demoPaymentUrl(fee.id, origin)
  fee.paymentLinkStatus = 'Ready'
  const wording = state.wording[fee.id] ?? {}
  const sentAt = at.toISOString()
  const reminder = fee.sentAt !== null && fee.sentAt !== undefined
  if (channels.sendSms) {
    const phone = fee.clientPhone ?? ''
    const failed = forceSmsFailure || !/^\+[1-9]\d{10,14}$/.test(phone)
    const body = renderTemplate(
      { channel: 'sms', body: wording.smsMessage ?? builtin(reminder ? 'sms-reminder' : 'sms-initial').body },
      fee,
      state,
    )
    state.outbox.unshift({ id: `msg_${state.outbox.length + 1}`, feeId: fee.id, invoiceNumber: fee.invoiceNumber, channel: 'sms', to: phone || '（番号なし）', body, sentAt, failed })
    fee.smsDeliveryStatus = failed ? 'Failed' : 'Sent'
    fee.smsDeliveryFailureCode = !failed ? null
      : forceSmsFailure ? 'ProviderRequestFailed'
      : phone ? 'InvalidDestination' : 'MissingDestination'
  }
  if (channels.sendEmail) {
    const email = fee.clientEmail?.trim() ?? ''
    const failed = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith('.invalid')
    const template = wording.email ?? builtin(reminder ? 'email-reminder' : 'email-initial')
    state.outbox.unshift({
      id: `msg_${state.outbox.length + 1}`,
      feeId: fee.id,
      invoiceNumber: fee.invoiceNumber,
      channel: 'email',
      to: email || '（アドレスなし）',
      subject: renderDemoSubject(template.subject, fee, state),
      body: renderTemplate({ channel: 'email', body: template.body }, fee, state),
      sentAt,
      failed,
    })
    fee.emailDeliveryStatus = failed ? 'Failed' : 'Sent'
    fee.emailDeliveryFailureCode = failed ? (email ? 'InvalidDestination' : 'MissingDestination') : null
  }
  const asked = [channels.sendSms && fee.smsDeliveryStatus, channels.sendEmail && fee.emailDeliveryStatus].filter(Boolean)
  const anySent = asked.includes('Sent')
  if (fee.status === 'Draft' || fee.status === 'SendFailed') {
    fee.status = asked.length === 0 || anySent ? 'Sent' : 'SendFailed'
  }
  if (anySent || asked.length === 0) fee.sentAt ??= sentAt
  fee.updatedAt = sentAt
}

function findFee(state: DemoState, id: string) {
  const fee = state.fees.find(item => item.id === id)
  if (!fee) throw new DemoApiError('請求が見つかりません。', 404)
  return fee
}

function isOpenStatus(status: FeeStatus) {
  return status !== 'Paid' && status !== 'Void'
}

/** The demo payment page's button: paid by card, without a card. */
export function payDemoFee(state: DemoState, id: string, now = new Date()) {
  const fee = findFee(state, id)
  if (fee.status === 'Void') throw new DemoApiError('この請求は取り消されています。', 409)
  if (fee.status !== 'Paid') {
    fee.status = 'Paid'
    fee.paidAt = now.toISOString()
    fee.updatedAt = fee.paidAt
  }
  return fee
}

// --- monthly results and the weekly email ------------------------------------

function monthsBack(now: Date, count: number) {
  const [year, month] = jstDate(now).split('-').map(Number)
  const months: string[] = []
  for (let index = 0; index < count; index += 1) {
    const date = new Date(Date.UTC(year!, month! - 1 - index, 1))
    months.push(date.toISOString().slice(0, 7))
  }
  return months
}

export function summarizeDemo(state: DemoState, months: number, now = new Date()): FeeSummary {
  const rows = new Map<string, MonthSummary>(monthsBack(now, months).map(month => [month, {
    month, sentCount: 0, billedAmount: 0, paidCount: 0, collectedAmount: 0, unpaidCount: 0, unpaidAmount: 0,
  }]))
  for (const fee of state.fees) {
    if (!fee.sentAt || fee.status === 'Void') continue
    const row = rows.get(jstMonth(fee.sentAt))
    if (!row) continue
    row.sentCount += 1
    row.billedAmount += fee.totalAmount
    if (fee.status === 'Paid') {
      row.paidCount += 1
      row.collectedAmount += fee.totalAmount
    } else {
      row.unpaidCount += 1
      row.unpaidAmount += fee.totalAmount
    }
  }
  return { currency: 'JPY', months: [...rows.values()] }
}

/** What the weekly email would say this week: the last 7 days and what is still unpaid. */
export function weeklyDigestPreview(state: DemoState, now = new Date()) {
  const since = now.getTime() - 7 * 86_400_000
  const recent = state.fees.filter(fee => fee.sentAt && new Date(fee.sentAt).getTime() >= since && fee.status !== 'Void')
  const paidThisWeek = state.fees.filter(fee => fee.paidAt && new Date(fee.paidAt).getTime() >= since)
  const unpaid = state.fees.filter(fee => fee.sentAt && isOpenStatus(fee.status))
  const businessDate = jstDate(now)
  const yenText = (amount: number) => `${amount.toLocaleString('ja-JP')}円`
  const sum = (fees: FeeInvoice[]) => fees.reduce((total, fee) => total + fee.totalAmount, 0)
  const lines = [
    `${state.profile.displayName} ご担当者様`,
    '',
    `キャンセル料の今週のご案内状況です（${japaneseDate(addDays(businessDate, -6))}〜${japaneseDate(businessDate)}）。`,
    '',
    `・案内を送った件数　${recent.length}件（${yenText(sum(recent))}）`,
    `・入金があった件数　${paidThisWeek.length}件（${yenText(sum(paidThisWeek))}）`,
    `・まだ入金がない件数　${unpaid.length}件（${yenText(sum(unpaid))}）`,
    '',
    ...(unpaid.length > 0
      ? ['入金がない請求', ...unpaid.map(fee =>
        `・${fee.invoiceNumber}　${fee.clientName ?? ''}様　${yenText(fee.totalAmount)}　期限 ${japaneseDate(fee.dueDate)}${fee.dueDate < businessDate ? '（期限超過）' : ''}`), '']
      : []),
    'このメールは TACHYON Field から毎週お送りしています。',
  ]
  return { subject: `【${state.profile.displayName}】キャンセル料 今週のご案内状況`, body: lines.join('\n') }
}

// --- the API --------------------------------------------------------------------

type Json = Record<string, unknown>

function parseBody(init: RequestInit): Json {
  if (!init.body) return {}
  try {
    return JSON.parse(String(init.body)) as Json
  } catch {
    throw new DemoApiError('リクエストの形が正しくありません。', 400)
  }
}

function header(init: RequestInit, name: string) {
  return new Headers(init.headers).get(name) ?? undefined
}

const FEES = '/v1/cancellation-fees'
const TEMPLATES = `${FEES}/templates`

/**
 * Answers one Field request against the demo state and saves what changed.
 * Same paths, bodies and answers as the screens expect from Field.
 */
export function handleDemoRequest(
  store: DemoStore,
  path: string,
  init: RequestInit = {},
  now = new Date(),
  origin = demoOrigin(),
): unknown {
  const state = store.load() ?? seedState(now, origin)
  const method = (init.method ?? 'GET').toUpperCase()
  const url = new URL(path, 'https://demo.invalid')
  const route = url.pathname
  const answer = <T>(value: T) => {
    store.save(state)
    return structuredClone(value)
  }

  if (route === FEES && method === 'GET') {
    const limit = Number(url.searchParams.get('limit') ?? 100)
    const offset = Number(url.searchParams.get('offset') ?? 0)
    return answer({ items: state.fees.slice(offset, offset + limit) })
  }
  if (route === FEES && method === 'POST') return answer(createFee(state, parseBody(init), now, origin))
  if (route === `${FEES}/summary` && method === 'GET') {
    const months = Math.min(36, Math.max(1, Number(url.searchParams.get('months') ?? 12)))
    return answer(summarizeDemo(state, months, now))
  }
  if (route === `${FEES}/digest-settings/send` && method === 'POST') {
    if (state.digest.recipients.length === 0) throw new DemoApiError('送り先を保存してから送ってください。', 400)
    const email = weeklyDigestPreview(state, now)
    const sentAt = now.toISOString()
    for (const to of state.digest.recipients) {
      state.outbox.unshift({
        id: `msg_${state.outbox.length + 1}`, feeId: '', invoiceNumber: '週次メール',
        channel: 'email', to, subject: email.subject, body: email.body, sentAt,
      })
    }
    return answer({ sent: state.digest.recipients, failed: [] })
  }
  if (route === `${FEES}/digest-settings`) {
    if (method === 'PUT') {
      const body = parseBody(init) as Partial<DigestSettings>
      state.digest = {
        enabled: Boolean(body.enabled),
        recipients: Array.isArray(body.recipients) ? body.recipients.map(String) : [],
        weekday: Number(body.weekday ?? 1),
      }
    }
    return answer(state.digest)
  }
  if (route === TEMPLATES && method === 'GET') {
    const channel = url.searchParams.get('channel')
    const items = (state.templates ?? [])
      .filter(item => item.channel === channel)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
      .map(({ channel: _, ...item }) => item)
    return answer({ items })
  }
  if (route === TEMPLATES || route.startsWith(`${TEMPLATES}/`)) {
    return answer(writeDemoTemplate(state, method, route, url.searchParams.get('channel'), init))
  }
  if (route === LOGO_PATH) {
    if (method === 'DELETE') {
      state.profile.logo = null
      return answer(undefined)
    }
    if (method === 'PUT') {
      const body = parseBody(init) as Omit<StorefrontLogo, 'updatedAt'>
      state.profile.logo = { ...body, updatedAt: now.toISOString() }
    }
    return answer({ logo: state.profile.logo ?? null })
  }
  if (route === '/v1/storekit/customers' && method === 'GET') return answer({ items: searchCustomers(state, url.searchParams) })

  const match = route.match(/^\/v1\/cancellation-fees\/([^/]+)(\/(send|fulfill|void))?$/)
  if (match) {
    const fee = findFee(state, decodeURIComponent(match[1]!))
    const action = match[3]
    if (!action && method === 'GET') return answer(fee)
    if (!action && method === 'PATCH') {
      if (!isOpenStatus(fee.status)) throw new DemoApiError('支払い済み・取り消し済みの請求は変更できません。', 409)
      const body = parseBody(init) as { notes?: string; clientEmail?: string }
      if (body.notes !== undefined) fee.notes = body.notes
      if (body.clientEmail !== undefined) {
        fee.clientEmail = body.clientEmail.trim() || null
        if (fee.billTo?.snapshot) fee.billTo.snapshot.email = fee.clientEmail
      }
      fee.updatedAt = now.toISOString()
      return answer(fee)
    }
    if (action === 'fulfill' && method === 'POST') {
      if (isOpenStatus(fee.status) && (fee.status === 'Draft' || fee.paymentLinkStatus !== 'Ready')) {
        deliver(state, fee, {
          sendSms: fee.smsDeliveryStatus === 'Pending',
          sendEmail: fee.emailDeliveryStatus === 'Pending',
        }, now, origin)
      }
      return answer(fee)
    }
    if (action === 'send' && method === 'POST') {
      if (!isOpenStatus(fee.status)) throw new DemoApiError('支払い済み・取り消し済みの請求には送れません。', 409)
      const body = parseBody(init) as { idempotencyKey?: string; sendEmail?: boolean; sendSms?: boolean }
      const key = body.idempotencyKey ? `send:${body.idempotencyKey}` : undefined
      if (!key || !state.keys[key]) {
        deliver(state, fee, { sendEmail: Boolean(body.sendEmail), sendSms: Boolean(body.sendSms) }, now, origin)
        if (key) state.keys[key] = fee.id
      }
      return answer(fee)
    }
    if (action === 'void' && method === 'POST') {
      if (fee.status === 'Paid') throw new DemoApiError('入金済の請求は取り消せません。', 409)
      const reason = String(parseBody(init).reason ?? '').trim()
      const key = header(init, 'Idempotency-Key')
      if (fee.status !== 'Void') {
        fee.status = 'Void'
        if (reason) fee.notes = `${fee.notes ?? ''}\n取消理由: ${reason}`.trim()
        fee.updatedAt = now.toISOString()
      }
      if (key) state.keys[`void:${key}`] = fee.id
      return answer({ invoice: fee })
    }
  }
  throw new DemoApiError('デモでは使えない操作です。', 404)
}

function createFee(state: DemoState, body: Json, now: Date, origin: string) {
  const key = String(body.idempotencyKey ?? '')
  if (!key) throw new DemoApiError('idempotencyKey が必要です。', 400)
  const replay = state.keys[`create:${key}`]
  if (replay) return findFee(state, replay)
  const billTo = (body.billTo ?? {}) as { name?: string; phone?: string; email?: string }
  const lines = (body.lineItems ?? []) as { description?: string; unitPrice?: number }[]
  const amount = Number(lines[0]?.unitPrice ?? 0)
  const taxAmount = Number(body.taxAmount ?? 0)
  if (!billTo.name?.trim()) throw new DemoApiError('請求先の名前が必要です。', 400)
  if (amount + taxAmount < 50) throw new DemoApiError('合計は 50 円以上にしてください。', 400)
  const template = body.notificationTemplate as { email?: { subject: string; body: string }; reservation?: string } | undefined
  const fee = newFee(state, {
    name: billTo.name.trim(),
    phone: billTo.phone,
    email: billTo.email,
    amount,
    taxAmount,
    dueDate: String(body.dueDate),
    notes: typeof body.notes === 'string' ? body.notes : undefined,
    description: lines[0]?.description,
    createdAt: now.toISOString(),
  })
  state.wording[fee.id] = {
    ...(typeof body.smsMessage === 'string' ? { smsMessage: body.smsMessage } : {}),
    ...(template?.email ? { email: template.email } : {}),
    ...(template?.reservation ? { reservation: template.reservation } : {}),
  }
  state.keys[`create:${key}`] = fee.id
  // Field makes the link and sends the first notice when the invoice is made.
  deliver(state, fee, { sendEmail: Boolean(body.sendEmail), sendSms: Boolean(body.sendSms) }, now, origin)
  return fee
}

function searchCustomers(state: DemoState, params: URLSearchParams) {
  const limit = Number(params.get('limit') ?? 10)
  const name = params.get('name')?.trim()
  const phone = params.get('phone')?.replace(/\D/g, '')
  const email = params.get('email')?.trim().toLowerCase()
  return state.customers.filter(customer => {
    if (name) return customer.name.replace(/\s/g, '').includes(name.replace(/\s/g, ''))
      || customer.name_kana.replace(/\s/g, '').includes(name.replace(/\s/g, ''))
    if (phone) {
      const local = phone.startsWith('0') ? `81${phone.slice(1)}` : phone
      return customer.phone.replace(/\D/g, '').includes(local)
    }
    if (email) return customer.email === email
    return false
  }).slice(0, limit)
}

/** Field's template writes, kept in the demo state. */
function writeDemoTemplate(state: DemoState, method: string, route: string, requested: string | null, init: RequestInit) {
  const channel = requested === 'sms' || requested === 'email' ? requested : null
  if (!channel) throw new DemoApiError('channel must be email or sms', 400)
  const templates = (state.templates ??= [])
  const id = route === TEMPLATES ? null : decodeURIComponent(route.slice(TEMPLATES.length + 1))
  if (method === 'DELETE' && id) {
    const index = templates.findIndex(item => item.id === id && item.channel === channel)
    if (index < 0) throw new DemoApiError('email template not found', 404)
    templates.splice(index, 1)
    return undefined
  }
  if (!(method === 'POST' && !id) && !(method === 'PUT' && id)) throw new DemoApiError('Not found', 404)
  const body = parseBody(init) as { name?: string; subject?: string; body?: string; isDefault?: boolean }
  const draft = { channel, name: String(body.name ?? ''), subject: String(body.subject ?? ''), body: String(body.body ?? ''), isDefault: body.isDefault === true } as const
  const problem = templateProblems(draft)[0]
  if (problem) throw new DemoApiError(problem, 400)
  const name = draft.name.trim()
  if (templates.some(item => item.channel === channel && item.name === name && item.id !== id)) {
    throw new DemoApiError('an email template with this name already exists', 409)
  }
  const existing = id ? templates.find(item => item.id === id && item.channel === channel) : undefined
  if (id && !existing) throw new DemoApiError('email template not found', 404)
  if (draft.isDefault) for (const item of templates) if (item.channel === channel) item.isDefault = false
  const saved: DemoTemplate = { id: id ?? `qemtpl_demo_${Date.now().toString(36)}`, channel, name, subject: draft.subject.trim(), body: draft.body, isDefault: draft.isDefault }
  if (existing) Object.assign(existing, saved)
  else templates.push(saved)
  const { channel: _, ...answer } = saved
  return answer
}
