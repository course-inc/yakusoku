import { fieldApiJson } from '../api'
import { createFeeRequestBody, newIdempotencyKey, type FeeInvoice, type FeeList, type NewFeeInput } from './models'

const BASE = '/v1/cancellation-fees'
const feePath = (id: string, suffix = '') => `${BASE}/${encodeURIComponent(id)}${suffix}`

export function listFees(status?: string) {
  const query = new URLSearchParams({ limit: '200' })
  if (status) query.set('status', status)
  return fieldApiJson<FeeList>(`${BASE}?${query}`)
}

export function getFee(id: string) {
  return fieldApiJson<FeeInvoice>(feePath(id))
}

/** `idempotencyKey` is fixed per form so a retried press lands on the same invoice. */
export function createFee(input: NewFeeInput, idempotencyKey: string) {
  return fieldApiJson<FeeInvoice>(BASE, {
    method: 'POST',
    body: JSON.stringify(createFeeRequestBody(input, idempotencyKey)),
  })
}

export function sendFee(id: string, channels: { sendSms: boolean; sendEmail: boolean }) {
  return fieldApiJson<FeeInvoice>(feePath(id, '/send'), {
    method: 'POST',
    body: JSON.stringify({ idempotencyKey: newIdempotencyKey(), ...channels }),
  })
}

/** Marks a fee paid that was settled outside the payment link (cash, transfer). */
export function fulfillFee(id: string) {
  return fieldApiJson<FeeInvoice>(feePath(id, '/fulfill'), { method: 'POST', body: '{}' })
}

export function voidFee(id: string, reason: string) {
  const idempotencyKey = newIdempotencyKey()
  return fieldApiJson<FeeInvoice>(feePath(id, '/void'), {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ reason }),
  })
}
