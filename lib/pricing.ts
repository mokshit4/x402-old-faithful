type Json = Record<string, unknown>

// RPC methods we allow through our proxy
export const ALLOWLIST_METHODS = new Set<string>([
  'getBlock',
  'getTransaction',
  'getSignaturesForAddress',
])

// Methods that can become heavy based on params
const HEAVY_METHODS = new Set<string>(['getBlock', 'getSignaturesForAddress'])

export function isAllowedMethod(method: string): boolean {
  return ALLOWLIST_METHODS.has(method)
}

/**
 * Heuristic: treat as heavy if:
 * - getBlock without a small 'maxSupportedTransactionVersion' or with 'transactionDetails' = 'full'
 * - getSignaturesForAddress with limit > 100 or a large before/until window
 */
export function isHeavyCall(method: string, params: unknown[] = []): boolean {
  if (!HEAVY_METHODS.has(method)) return false

  if (method === 'getBlock') {
    // params: [slot, { transactionDetails?: 'none' | 'signatures' | 'full', ... }]
    const options = (params?.[1] ?? {}) as Json
    const details = String(options['transactionDetails'] ?? 'full')
    // full transaction details is heavier
    if (details === 'full') return true
    return false
  }

  if (method === 'getSignaturesForAddress') {
    // params: [address, { limit?: number, before?: string, until?: string }]
    const opts = (params?.[1] ?? {}) as Json
    const limit = Number(opts['limit'] ?? 100)
    if (Number.isFinite(limit) && limit > 100) return true
    // If caller specifies both before & until, assume broad range (heavy)
    if (opts['before'] && opts['until']) return true
    return false
  }

  return false
}


