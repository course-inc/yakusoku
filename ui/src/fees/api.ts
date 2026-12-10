import { fieldApiJson } from '../api'
import { createFeeRequestBody, type Delivery, type FeeInvoice, type FeeList, type Submission } from './models'

const BASE = '/v1/cancellation-fees'
const feePath = (id: string, suffix = '') => `${BASE}/${encodeURIComponent(id)}${suffix}`
const PAGE_SIZE = 100

/**
 * Every fee, page by page. The status filter is applied afterwards on the
 * display status: a Sent fee past due is overdue here while Field still says Sent.
 */
export async function listAllFees() {
  const items: FeeInvoice[] = []
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await fieldApiJson<FeeList>(`${BASE}?limit=${PAGE_SIZE}&offset=${offset}`)
    items.push(...page.items)
    if (page.items.length < PAGE_SIZE) return items
  }
}

export function getFee(id: string) {
  return fieldApiJson<FeeInvoice>(feePath(id))
}

/** A retry with the same key and body returns the invoice Field already made. */
export function createFee(submission: Submission, idempotencyKey: string) {
  return fieldApiJson<FeeInvoice>(BASE, {
    method: 'POST',
    body: JSON.stringify(createFeeRequestBody(submission, idempotencyKey)),
  })
}

/** Makes the payment link and sends the first notice by the channels chosen at creation. */
export function fulfillFee(id: string) {
  return fieldApiJson<FeeInvoice>(feePath(id, '/fulfill'), { method: 'POST', body: '{}' })
}

/** Sends again. The same key delivers at most once. */
export function sendFee(id: string, idempotencyKey: string, channels: Delivery) {
  return fieldApiJson<FeeInvoice>(feePath(id, '/send'), {
    method: 'POST',
    body: JSON.stringify({ idempotencyKey, ...channels }),
  })
}

/** Only the recipient email and the notes can change after creation. */
export function updateFee(id: string, body: { notes?: string; clientEmail?: string }) {
  return fieldApiJson<FeeInvoice>(feePath(id), { method: 'PATCH', body: JSON.stringify(body) })
}

/** Voids an unpaid fee. A retry with the same key and reason replays the same void. */
export async function voidFee(id: string, idempotencyKey: string, reason: string) {
  const result = await fieldApiJson<{ invoice: FeeInvoice }>(feePath(id, '/void'), {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ reason }),
  })
  return result.invoice
}
