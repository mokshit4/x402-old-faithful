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

// Phase 2 stub: this will proxy to Old Faithful after payment/session checks.
// For now, we only validate method scope and echo planned pricing tier for UI/debug.

export async function POST(request: NextRequest) {
  const env = getEnv()

  let body: { method?: string; params?: unknown[] }
  const contentType = request.headers.get('content-type') || ''
  try {
    if (contentType.startsWith('application/json')) {
      body = await request.json()
    } else {
      const form = await request.formData()
      const json = form.get('json')
      body = JSON.parse(String(json || '{}'))
    }
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 })
  }

  const method = String(body.method ?? '')
  if (!isAllowedMethod(method)) {
    return NextResponse.json({ error: 'method_not_allowed', method }, { status: 400 })
  }

  const heavy = isHeavyCall(method, (body.params as unknown[]) ?? [])

  // One-shot flow: if cookie indicates a just-paid single request for this path, consume it
  const oneShot = request.cookies.get(ONESHOT_COOKIE)?.value
  if (consumeOneShot(oneShot, request.nextUrl.pathname)) {
    if (!env.oldFaithfulUrl) {
      return NextResponse.json({ error: 'OLD_FAITHFUL_URL not configured' }, { status: 500 })
    }
    const upstream = await fetch(env.oldFaithfulUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const text = await upstream.text()
    const upstreamContentType = upstream.headers.get('content-type') || ''
    if (upstreamContentType.includes('application/json')) {
      try {
        return NextResponse.json(JSON.parse(text), { status: upstream.status })
      } catch {
        // fallthrough
      }
    }
    return new NextResponse(text, {
      status: upstream.status,
      headers: { 'Content-Type': upstreamContentType || 'text/plain' },
    })
  }

  // Pass session path: if cookie present and enough credits, consume and proxy without new payment
  const passCookieVal = request.cookies.get(PASS_COOKIE)?.value
  const pass = getPassFromCookie(passCookieVal) || getPassSession(passCookieVal)
  if (pass && pass.remainingCredits > 0) {
    const decToken = passCookieVal ? decrementPassToken(passCookieVal, 1) : { ok: false as const }
    if (decToken.ok || decrementPassCredits(pass.id, 1).ok) {
      if (!env.oldFaithfulUrl) {
        return NextResponse.json({ error: 'OLD_FAITHFUL_URL not configured' }, { status: 500 })
      }
      const upstream = await fetch(env.oldFaithfulUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const text = await upstream.text()
      const contentType = upstream.headers.get('content-type') || ''
      if (contentType.includes('application/json')) {
        try {
          const res = NextResponse.json(JSON.parse(text), { status: upstream.status })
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
        } catch {
          // fallthrough
        }
      }
      const res = new NextResponse(text, {
        status: upstream.status,
        headers: { 'Content-Type': contentType || 'text/plain' },
      })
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

  // 1) x402 negotiate/verify for this request and tier
  const gate = await negotiateOrVerifyPayment(request, {
    tier: heavy ? 'heavy' : 'simple',
    description: `RPC ${heavy ? 'Heavy' : 'Simple'}: ${method}`,
  })
  if (gate.status === 402) return gate

  // 2) Proxy to Old Faithful provider (JSON-RPC 2.0)
  if (!env.oldFaithfulUrl) {
    return NextResponse.json({ error: 'OLD_FAITHFUL_URL not configured' }, { status: 500 })
  }
  const upstream = await fetch(env.oldFaithfulUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await upstream.text()
  const upstreamContentType = upstream.headers.get('content-type') || ''
  if (upstreamContentType.includes('application/json')) {
    try {
      return NextResponse.json(JSON.parse(text), { status: upstream.status })
    } catch {
      // fallthrough to raw text
    }
  }
  return new NextResponse(text, { status: upstream.status, headers: { 'Content-Type': upstreamContentType || 'text/plain' } })
}

export async function GET(request: NextRequest) {
  // Serve paywall HTML via GET for top-level navigation
  const gate = await negotiateOrVerifyPayment(request, {
    tier: 'simple',
    description: 'RPC (GET) Simple',
  })
  return gate
}


