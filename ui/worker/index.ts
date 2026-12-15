/**
 * Serves the user guide videos with byte ranges.
 *
 * Static Assets answers every request with the whole file, and Chrome then
 * refuses to seek. wrangler.toml sends only /guide/* here; everything else
 * still goes straight to Static Assets.
 */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
}

/** The bytes a single-range header asks for; null when there is none to honour. */
export function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!match || (!match[1] && !match[2])) return null
  const [, first, last] = match
  if (!first) {
    const length = Math.min(Number(last), size)
    return length > 0 ? { start: size - length, end: size - 1 } : 'unsatisfiable'
  }
  const start = Number(first)
  if (last && Number(last) < start) return null
  if (start >= size) return 'unsatisfiable'
  return { start, end: last ? Math.min(Number(last), size - 1) : size - 1 }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const asset = await env.ASSETS.fetch(request)
    // A missing file falls back to the app's HTML, which needs no ranges.
    if (asset.status !== 200 || !asset.headers.get('content-type')?.startsWith('video/')) {
      return asset
    }
    const headers = new Headers(asset.headers)
    headers.set('accept-ranges', 'bytes')
    const wanted = request.headers.get('range')
    const condition = request.headers.get('if-range')
    const stale = condition !== null && condition !== headers.get('etag')
    if (request.method !== 'GET' || !wanted || stale) {
      return new Response(asset.body, { status: 200, headers })
    }

    const body = await asset.arrayBuffer()
    const range = parseRange(wanted, body.byteLength)
    if (range === null) return new Response(body, { status: 200, headers })
    if (range === 'unsatisfiable') {
      headers.delete('content-length')
      headers.set('content-range', `bytes */${body.byteLength}`)
      return new Response(null, { status: 416, headers })
    }
    headers.set('content-range', `bytes ${range.start}-${range.end}/${body.byteLength}`)
    headers.set('content-length', String(range.end - range.start + 1))
    return new Response(body.slice(range.start, range.end + 1), { status: 206, headers })
  },
}
