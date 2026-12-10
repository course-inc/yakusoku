import { describe, expect, it } from 'vitest'
import { customerDistinguisher, customerSearchParameter, customerSearchPath } from './customers'

describe('customer search', () => {
  it('routes the box onto email, phone or name', () => {
    expect(customerSearchParameter('a@example.com')).toBe('email')
    expect(customerSearchParameter('090-1234-5678')).toBe('phone')
    expect(customerSearchParameter('０９０１２３４')).toBe('phone')
    expect(customerSearchParameter('山田 太郎')).toBe('name')
    expect(customerSearchParameter('山田1')).toBe('name')
    expect(customerSearchParameter('  ')).toBeNull()
  })

  it('builds an encoded, limited Field query and nothing for an empty box', () => {
    expect(customerSearchPath('山田 太郎')).toBe('/v1/storekit/customers?name=%E5%B1%B1%E7%94%B0+%E5%A4%AA%E9%83%8E&limit=10')
    expect(customerSearchPath('')).toBeNull()
  })

  it('shows what tells two people with the same name apart', () => {
    expect(customerDistinguisher({ id: 'c', name: '本田', nameKana: 'ホンダ', phone: '090' })).toBe('ホンダ · 090')
    expect(customerDistinguisher({ id: 'c', name: '本田' })).toBeNull()
  })
})
