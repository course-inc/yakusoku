/**
 * What has to survive a lost response or a reload so a retry can never bill
 * twice or send twice.
 *
 * - A create is saved, with its idempotency key and frozen body, before it is
 *   sent. Replaying the same key returns the invoice Field already made.
 * - A delivery (`/fulfill` or `/send`) is saved before it is sent and cleared
 *   on any HTTP answer, so a retry after a timeout reuses the same operation
 *   and key instead of starting a second delivery.
 *
 * Kept in sessionStorage per tenant: the tab that started the work finishes it.
 */
import { ApiError } from '../api'
import type { Delivery, Submission } from './models'

export type CreateRecovery = {
  key: string
  submission: Submission
  /** Set once the create has an answer; from then on only delivery is retried. */
  invoiceId?: string
}

export type DeliveryOperation = Delivery & {
  invoiceId: string
  type: 'fulfill' | 'send'
  key: string
}

const CREATE_PREFIX = 'yakusoku:fee-create'
const DELIVERY_PREFIX = 'yakusoku:fee-delivery'

function read<T>(key: string, valid: (value: unknown) => value is T): T | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    return valid(value) ? value : null
  } catch {
    return null
  }
}

/** False when storage is unavailable: the caller must not send what it cannot replay. */
function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value))
    return sessionStorage.getItem(key) !== null
  } catch {
    return false
  }
}

function remove(key: string) {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isSubmission(value: unknown): value is Submission {
  if (!isObject(value) || !isObject(value.billTo)) return false
  return typeof value.billTo.name === 'string'
    && typeof value.recipientName === 'string'
    && typeof value.dueDate === 'string'
    && typeof value.notes === 'string'
    && typeof value.description === 'string'
    && Number.isFinite(value.amount)
    && Number.isFinite(value.taxAmount)
    && typeof value.sendEmail === 'boolean'
    && typeof value.sendSms === 'boolean'
}

function isCreateRecovery(value: unknown): value is CreateRecovery {
  return isObject(value)
    && typeof value.key === 'string'
    && isSubmission(value.submission)
    && (value.invoiceId === undefined || typeof value.invoiceId === 'string')
}

function isDeliveryOperation(value: unknown): value is DeliveryOperation {
  return isObject(value)
    && typeof value.invoiceId === 'string'
    && (value.type === 'fulfill' || value.type === 'send')
    && typeof value.key === 'string'
    && typeof value.sendEmail === 'boolean'
    && typeof value.sendSms === 'boolean'
}

const createKey = (tenantId: string) => `${CREATE_PREFIX}:${tenantId}`
const deliveryKey = (tenantId: string, invoiceId: string) => `${DELIVERY_PREFIX}:${tenantId}:${invoiceId}`

export function loadCreateRecovery(tenantId: string) {
  return read(createKey(tenantId), isCreateRecovery)
}

export function saveCreateRecovery(tenantId: string, recovery: CreateRecovery) {
  return write(createKey(tenantId), recovery)
}

export function clearCreateRecovery(tenantId: string) {
  remove(createKey(tenantId))
}

export function loadDeliveryOperation(tenantId: string, invoiceId: string) {
  return read(deliveryKey(tenantId, invoiceId), isDeliveryOperation)
}

export function saveDeliveryOperation(tenantId: string, operation: DeliveryOperation) {
  return write(deliveryKey(tenantId, operation.invoiceId), operation)
}

export function clearDeliveryOperation(tenantId: string, invoiceId: string) {
  remove(deliveryKey(tenantId, invoiceId))
}

/**
 * Whether Field may have applied a request whose answer was not a clear
 * refusal: no response, a timeout, a conflict, throttling or a server error.
 */
export function isUncertain(reason: unknown) {
  if (!(reason instanceof ApiError)) return true
  return reason.status < 400 || reason.status === 408 || reason.status === 409
    || reason.status === 429 || reason.status >= 500
}

export const PERSISTENCE_ERROR =
  '請求内容を安全に保存できないため、処理を止めました。ブラウザの保存領域を有効にしてから、もう一度試してください。'
