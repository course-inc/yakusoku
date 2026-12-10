/**
 * Candidates from Field's customer ledger for a fee's recipient.
 *
 * Read only. The fee still bills a snapshot of the name and contact
 * (`billTo`); picking a customer only fills those fields in.
 */
import { fieldApiJson } from '../api'

export type Customer = {
  id: string
  name: string
  nameKana?: string | null
  email?: string | null
  phone?: string | null
}

/** Field's customer keys are snake_case. */
type FieldCustomer = {
  id: string
  name?: string | null
  name_kana?: string | null
  email?: string | null
  phone?: string | null
}

export const CUSTOMER_SEARCH_LIMIT = 10

const PHONE_DIGIT = /[0-9０-９]/u
const PHONE_CHARACTERS = /^[0-9０-９\s()+.‐‑‒–—―−ー－-]+$/u

/**
 * Route the single box onto Field's filters: an at-sign is an exact email,
 * digits with phone separators are a phone, anything else is a name (Field
 * also matches the kana reading).
 */
export function customerSearchParameter(query: string): 'name' | 'phone' | 'email' | null {
  const trimmed = query.trim()
  if (!trimmed) return null
  if (trimmed.includes('@')) return 'email'
  if (PHONE_DIGIT.test(trimmed) && PHONE_CHARACTERS.test(trimmed)) return 'phone'
  return 'name'
}

export function customerSearchPath(query: string): string | null {
  const trimmed = query.trim()
  const parameter = customerSearchParameter(trimmed)
  if (!parameter) return null
  const params = new URLSearchParams({ [parameter]: trimmed, limit: String(CUSTOMER_SEARCH_LIMIT) })
  return `/v1/storekit/customers?${params}`
}

/** What tells two people with the same name apart, shown beside each candidate. */
export function customerDistinguisher(customer: Customer): string | null {
  const parts = [customer.nameKana, customer.phone, customer.email]
    .map(part => part?.trim())
    .filter((part): part is string => Boolean(part))
  return parts.length > 0 ? parts.join(' · ') : null
}

export async function searchCustomers(query: string): Promise<Customer[]> {
  const path = customerSearchPath(query)
  if (!path) return []
  const list = await fieldApiJson<{ items: FieldCustomer[] }>(path)
  return (list.items ?? []).slice(0, CUSTOMER_SEARCH_LIMIT).map(item => ({
    id: item.id,
    name: item.name ?? '',
    nameKana: item.name_kana ?? null,
    email: item.email ?? null,
    phone: item.phone ?? null,
  }))
}
