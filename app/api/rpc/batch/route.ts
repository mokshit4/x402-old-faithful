import { NextRequest, NextResponse } from 'next/server'
import { getEnv } from '@/lib/env'
import { isAllowedMethod, isHeavyCall } from '@/lib/pricing'
import { negotiateOrVerifyPayment } from '@/lib/x402'
import {
  PASS_COOKIE,
  ONESHOT_COOKIE,
  consumeOneShot,
  decrementPassCredits,
  getPassSession,
  getPassFromCookie,
  decrementPassToken,
} from '@/lib/pass-store'

type RpcItem = { method?: string; params?: unknown[] } & Record<string, unknown>

async function callUpstreamJsonRpc(url: string, item: RpcItem) {
  const upstream = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(item),
  })
  const text = await upstream.text()
  const upstreamContentType = upstream.headers.get('content-type') || ''
  if (upstreamContentType.includes('application/json')) {
    try {
      return JSON.parse(text)
    } catch {
      return { id: (item as any)?.id ?? null, error: { code: -32700, message: 'Parse error' }, jsonrpc: '2.0' }
    }
  }
  return { id: (item as any)?.id ?? null, error: { code: -32000, message: 'Upstream returned non-JSON', data: text }, jsonrpc: '2.0' }
}

export async function POST(request: NextRequest) {
  const env = getEnv()

  let items: RpcItem[]
  const contentType = request.headers.get('content-type') || ''
  try {
    if (contentType.startsWith('application/json')) {
      items = await request.json()
    } else {
      const form = await request.formData()
      const json = form.get('json')
      items = JSON.parse(String(json || '[]'))
    }
    if (!Array.isArray(items)) throw new Error('not_array')
  } catch {
    return NextResponse.json({ error: 'invalid_json_array' }, { status: 400 })
  }

  if (items.length === 0) {
    return NextResponse.json({ error: 'empty_batch' }, { status: 400 })
  }

  if (items.length > env.sessionMaxCalls) {
    return NextResponse.json(
      { error: 'batch_limit_exceeded', max: env.sessionMaxCalls },
      { status: 400 },
    )
  }

  for (const item of items) {
    const method = String(item.method ?? '')
    if (!isAllowedMethod(method)) {
      return NextResponse.json({ error: 'method_not_allowed', method }, { status: 400 })
    }
  }

  const anyHeavy = items.some((i) => isHeavyCall(String(i.method ?? ''), (i.params as unknown[]) ?? []))
  // gate with x402 based on aggregate tier

  // One-shot: allow a single paid batch call immediately after settlement
  const oneShot = request.cookies.get(ONESHOT_COOKIE)?.value
  if (consumeOneShot(oneShot, request.nextUrl.pathname)) {
    if (!env.oldFaithfulUrl) {
      return NextResponse.json({ error: 'OLD_FAITHFUL_URL not configured' }, { status: 500 })
    }
    const results = await Promise.all(items.map((it) => callUpstreamJsonRpc(env.oldFaithfulUrl!, it)))
    return NextResponse.json(results, { status: 200 })
  }

  // Pass session: if cookie present and enough credits for the whole batch, consume and proxy
  const passCookieVal = request.cookies.get(PASS_COOKIE)?.value
  const pass = getPassFromCookie(passCookieVal) || getPassSession(passCookieVal)
  if (pass && pass.remainingCredits >= items.length) {
    const decToken = passCookieVal ? decrementPassToken(passCookieVal, items.length) : { ok: false as const }
    if (decToken.ok || decrementPassCredits(pass.id, items.length).ok) {
      if (!env.oldFaithfulUrl) {
        return NextResponse.json({ error: 'OLD_FAITHFUL_URL not configured' }, { status: 500 })
      }
      const results = await Promise.all(items.map((it) => callUpstreamJsonRpc(env.oldFaithfulUrl!, it)))
      const res = NextResponse.json(results, { status: 200 })
      const remaining = decToken.ok ? decToken.remaining ?? 0 : getPassSession(pass.id)?.remainingCredits ?? 0
      res.headers.set('X-Pass-Remaining', String(remaining))
      if (decToken.ok && decToken.token) {
        res.cookies.set(PASS_COOKIE, decToken.token, {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          maxAge: 60 * 60 * 24 * 7,
        })
      }
      return res
    }
  }

  const gate = await negotiateOrVerifyPayment(request, {
    tier: anyHeavy ? 'heavy' : 'simple',
    description: `RPC Batch (${items.length}) ${anyHeavy ? 'Heavy' : 'Simple'}`,
  })
  if (gate.status === 402) return gate

  if (!env.oldFaithfulUrl) {
    return NextResponse.json({ error: 'OLD_FAITHFUL_URL not configured' }, { status: 500 })
  }
  const results = await Promise.all(items.map((it) => callUpstreamJsonRpc(env.oldFaithfulUrl!, it)))
  return NextResponse.json(results, { status: 200 })
}

export async function GET(request: NextRequest) {
  // Serve paywall HTML via GET for top-level navigation
  const gate = await negotiateOrVerifyPayment(request, {
    tier: 'simple',
    description: 'RPC Batch (GET) Simple',
  })
  return gate
}


