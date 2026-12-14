import { describe, expect, it } from 'vitest'
import { parsePath, routePath } from './navigate'

describe('tenant in the URL', () => {
  it('reads the tenant and the route from a scoped path', () => {
    expect(parsePath('/t/tn_01abc/fees/inv_01')).toEqual({ tenantId: 'tn_01abc', route: 'fees/inv_01' })
    expect(parsePath('/t/tn_01abc')).toEqual({ tenantId: 'tn_01abc', route: '' })
    expect(parsePath('/t/tn_01abc/')).toEqual({ tenantId: 'tn_01abc', route: '' })
  })

  it('treats a path without a tenant as a route alone', () => {
    expect(parsePath('/fees/inv_01')).toEqual({ tenantId: null, route: 'fees/inv_01' })
    expect(parsePath('/')).toEqual({ tenantId: null, route: '' })
    expect(parsePath('/demo/pay/inv_demo_0001')).toEqual({ tenantId: null, route: 'demo/pay/inv_demo_0001' })
  })

  it('puts the tenant in front of every screen', () => {
    expect(routePath('fees/inv_01', 'tn_01abc')).toBe('/t/tn_01abc/fees/inv_01')
    expect(routePath('', 'tn_01abc')).toBe('/t/tn_01abc')
    expect(routePath('new', null)).toBe('/new')
  })

  it('keeps the public demo pages outside any tenant', () => {
    expect(routePath('demo/pay/inv_demo_0001', 'demo')).toBe('/demo/pay/inv_demo_0001')
    expect(routePath('demo', 'tn_01abc')).toBe('/demo')
    expect(routePath('demo/outbox', 'demo')).toBe('/t/demo/demo/outbox')
  })

  it('round-trips a route through its path', () => {
    for (const route of ['', 'new', 'fees/inv_01', 'templates']) {
      expect(parsePath(routePath(route, 'tn_01abc'))).toEqual({ tenantId: 'tn_01abc', route })
    }
  })
})
