import { describe, expect, it } from 'vitest'
import worker, { parseRange } from './index'

const env = (type = 'video/mp4') => ({
  ASSETS: {
    fetch: async () =>
      new Response('0123456789', { headers: { 'content-type': type, etag: '"a"' } }),
  },
})
const get = (headers: Record<string, string> = {}, type?: string) =>
  worker.fetch(new Request('https://example.com/guide/send.mp4', { headers }), env(type))

describe('parseRange', () => {
  it.each([
    ['bytes=2-4', { start: 2, end: 4 }],
    ['bytes=4-', { start: 4, end: 9 }],
    ['bytes=-3', { start: 7, end: 9 }],
    ['bytes=8-99', { start: 8, end: 9 }],
    ['bytes=10-', 'unsatisfiable'],
    ['bytes=-0', 'unsatisfiable'],
    ['bytes=4-2', null],
    ['bytes=0-1,3-4', null],
    ['bytes=-', null],
    [null, null],
  ])('%s', (header, expected) => {
    expect(parseRange(header, 10)).toEqual(expected)
  })
})

describe('guide videos', () => {
  it('returns only the requested bytes', async () => {
    const response = await get({ range: 'bytes=2-4' })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 2-4/10')
    expect(await response.text()).toBe('234')
  })

  it('returns the whole file without a range, and says ranges work', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(await response.text()).toBe('0123456789')
  })

  it('returns the whole file when the caller holds an older version', async () => {
    const response = await get({ range: 'bytes=2-4', 'if-range': '"old"' })
    expect(response.status).toBe(200)
  })

  it('rejects a range past the end', async () => {
    const response = await get({ range: 'bytes=10-' })
    expect(response.status).toBe(416)
    expect(response.headers.get('content-range')).toBe('bytes */10')
  })

  it('leaves the app page alone', async () => {
    const response = await get({ range: 'bytes=2-4' }, 'text/html')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('0123456789')
  })
})
