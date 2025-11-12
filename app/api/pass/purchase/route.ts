import { NextRequest, NextResponse } from 'next/server'
import { getEnv } from '@/lib/env'
import { decodePayment } from 'x402/schemes'
import { useFacilitator } from 'x402/verify'
import { getPaywallHtml } from 'x402/paywall'
import {
  processPriceToAtomicAmount,
  toJsonSafe,
  safeBase64Encode,
} from 'x402/shared'
import type { FacilitatorConfig, PaymentRequirements, Resource, Network } from 'x402/types'
import { PASS_COOKIE, createPassSession, encodePassCookie, getPassFromCookie } from '@/lib/pass-store'

export async function POST(request: NextRequest) {
  const env = getEnv()
  const { verify, settle, supported } = useFacilitator({ url: env.facilitatorUrl } as FacilitatorConfig)

  const priceUsd = env.passPriceUsd
  const price = `$${priceUsd.toFixed(2)}`
  const network = env.network as Network
  const payTo = env.receiverAddress as unknown as Resource

  const atomic = processPriceToAtomicAmount(price, network)
  if ('error' in atomic) {
    return NextResponse.json({ error: atomic.error }, { status: 500 })
  }
  const { maxAmountRequired, asset } = atomic

  // Normalize resource to be stable between GET (?html=1) and POST (no query)
  const resourceUrl = (() => {
    const u = new URL(request.url)
    u.searchParams.delete('html')
    u.hash = ''
    return u.toString()
  })()
  const method = 'POST'

  let paymentRequirements: PaymentRequirements[] = []
  const kinds = await supported()
  let feePayer: string | undefined
  for (const kind of kinds.kinds) {
    if (kind.network === network && kind.scheme === 'exact') {
      feePayer = (kind as any)?.extra?.feePayer as string | undefined
      break
    }
  }
  if (!feePayer) {
    return NextResponse.json(
      { error: `Facilitator missing fee payer for network ${network}` },
      { status: 500 },
    )
  }

  paymentRequirements.push({
    scheme: 'exact',
    network,
    maxAmountRequired,
    resource: resourceUrl,
    description: `Prepaid Pass: $${priceUsd.toFixed(2)} for ${env.passCredits} credits`,
    mimeType: 'application/json',
    payTo,
    maxTimeoutSeconds: 60,
    asset: asset.address,
    outputSchema: {
      input: { type: 'http', method, discoverable: true },
    },
    extra: { feePayer },
  })

  const paymentHeader = request.headers.get('X-PAYMENT')
  if (!paymentHeader) {
    const accept = request.headers.get('Accept') || ''
    if (accept.includes('text/html')) {
      const html = getPaywallHtml({
        amount: priceUsd,
        paymentRequirements: toJsonSafe(paymentRequirements) as any,
        currentUrl: request.url,
        testnet: true,
        cdpClientKey: env.cdpClientKey,
        appLogo: '/logos/x402-examples.png',
        appName: 'x402 RPC',
        sessionTokenEndpoint: '/api/x402/session-token',
      })
      return new NextResponse(html, { status: 402, headers: { 'Content-Type': 'text/html' } })
    }
    return NextResponse.json(
      { x402Version: 1, error: 'X-PAYMENT header is required', accepts: paymentRequirements },
      { status: 402 },
    )
  }

  let decoded
  try {
    decoded = decodePayment(paymentHeader)
    ;(decoded as any).x402Version = 1
  } catch (error) {
    return NextResponse.json(
      { x402Version: 1, error: error instanceof Error ? error.message : 'Invalid payment', accepts: paymentRequirements },
      { status: 402 },
    )
  }

  const verification = await verify(decoded, paymentRequirements[0])
  if (!verification.isValid) {
    return NextResponse.json(
      {
        x402Version: 1,
        error: verification.invalidReason,
        accepts: paymentRequirements,
        payer: verification.payer,
      },
      { status: 402 },
    )
  }

  const settlement = await settle(decoded, paymentRequirements[0])
  if (!settlement.success) {
    return NextResponse.json(
      { x402Version: 1, error: 'Settlement failed', accepts: paymentRequirements },
      { status: 402 },
    )
  }

  // Create pass session and set cookie
  const session = createPassSession(env.passCredits)
  const token = encodePassCookie(session)
  const accept = request.headers.get('Accept') || ''
  const wantsHtml = accept.includes('text/html') || new URL(request.url).searchParams.get('html') === '1'
  const paymentResponse = safeBase64Encode(
    JSON.stringify({
      success: true,
      transaction: settlement.transaction,
      network: settlement.network,
      payer: settlement.payer,
    }),
  )

  if (wantsHtml) {
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Payment Successful</title>
    <style>
      body { font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; padding: 24px; }
      .card { max-width: 560px; margin: 40px auto; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px; }
      h1 { margin: 0 0 12px; font-size: 20px; }
      p { margin: 8px 0 0; color: #374151; }
      .small { color: #6b7280; font-size: 12px; margin-top: 16px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Pass purchased ✅</h1>
      <p>Remaining credits: <strong>${session.remainingCredits}</strong></p>
      <p class="small">This tab will close automatically.</p>
    </div>
    <script>
      try {
        window.opener && window.opener.postMessage(
          { type: 'x402-pass-purchased', remainingCredits: ${session.remainingCredits} },
          '*'
        );
      } catch (e) {}
      setTimeout(() => { window.close(); }, 600);
    </script>
  </body>
</html>`
    const res = new NextResponse(html, { status: 200, headers: { 'Content-Type': 'text/html' } })
    res.cookies.set(PASS_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    })
    res.headers.set('X-PAYMENT-RESPONSE', paymentResponse)
    res.headers.set('Access-Control-Expose-Headers', 'X-PAYMENT-RESPONSE')
    return res
  } else {
    const res = NextResponse.json({
      ok: true,
      sessionId: session.id,
      remainingCredits: session.remainingCredits,
    })
    res.cookies.set(PASS_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    })
    res.headers.set('X-PAYMENT-RESPONSE', paymentResponse)
    res.headers.set('Access-Control-Expose-Headers', 'X-PAYMENT-RESPONSE')
    return res
  }
}

export async function GET(request: NextRequest) {
  // Serve paywall HTML at a top-level origin for wallet injection (no body needed)
  const env = getEnv()
  const { supported, verify, settle } = useFacilitator({ url: env.facilitatorUrl } as FacilitatorConfig)
  const priceUsd = env.passPriceUsd
  const price = `$${priceUsd.toFixed(2)}`
  const network = env.network as Network
  const payTo = env.receiverAddress as unknown as Resource

  const atomic = processPriceToAtomicAmount(price, network)
  if ('error' in atomic) {
    return NextResponse.json({ error: atomic.error }, { status: 500 })
  }
  const { maxAmountRequired, asset } = atomic

  const resourceUrl = (() => {
    const u = new URL(request.url)
    u.searchParams.delete('html')
    u.hash = ''
    return u.toString()
  })()

  // If a valid pass cookie already exists, show success and auto-close
  const existingToken = request.cookies.get(PASS_COOKIE)?.value
  const existingPass = getPassFromCookie(existingToken)
  if (existingPass && existingPass.remainingCredits > 0) {
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Pass Active</title>
    <style>
      body { font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; padding: 24px; }
      .card { max-width: 560px; margin: 40px auto; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px; }
      h1 { margin: 0 0 12px; font-size: 20px; }
      p { margin: 8px 0 0; color: #374151; }
      .small { color: #6b7280; font-size: 12px; margin-top: 16px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Pass already active ✅</h1>
      <p>Remaining credits: <strong>${existingPass.remainingCredits}</strong></p>
      <p class="small">This tab will close automatically.</p>
    </div>
    <script>
      try {
        window.opener && window.opener.postMessage(
          { type: 'x402-pass-purchased', remainingCredits: ${existingPass.remainingCredits} },
          '*'
        );
      } catch (e) {}
      setTimeout(() => { window.close(); }, 600);
    </script>
  </body>
</html>`
    return new NextResponse(html, { status: 200, headers: { 'Content-Type': 'text/html' } })
  }

  const kinds = await supported()
  let feePayer: string | undefined
  for (const kind of kinds.kinds) {
    if (kind.network === network && kind.scheme === 'exact') {
      feePayer = (kind as any)?.extra?.feePayer as string | undefined
      break
    }
  }
  if (!feePayer) {
    return NextResponse.json(
      { error: `Facilitator missing fee payer for network ${network}` },
      { status: 500 },
    )
  }

  // Build payment requirements for this resource (HTTP POST is the intended input)
  const paymentRequirements: PaymentRequirements[] = [
    {
      scheme: 'exact',
      network,
      maxAmountRequired,
      resource: resourceUrl,
      description: `Prepaid Pass: $${priceUsd.toFixed(2)} for ${env.passCredits} credits`,
      mimeType: 'application/json',
      payTo,
      maxTimeoutSeconds: 60,
      asset: asset.address,
      outputSchema: {
        input: { type: 'http', method: 'POST', discoverable: true },
      },
      extra: { feePayer },
    },
  ]

  // If the wallet sends settlement to the GET URL (e.g., currentUrl with ?html=1), accept it here as well
  const paymentHeader = request.headers.get('X-PAYMENT')
  if (paymentHeader) {
    try {
      const decoded = decodePayment(paymentHeader)
      ;(decoded as any).x402Version = 1
      const verification = await verify(decoded, paymentRequirements[0])
      if (!verification.isValid) {
        return NextResponse.json(
          {
            x402Version: 1,
            error: verification.invalidReason,
            accepts: paymentRequirements,
            payer: verification.payer,
          },
          { status: 402 },
        )
      }
      const settlement = await settle(decoded, paymentRequirements[0])
      if (!settlement.success) {
        return NextResponse.json(
          { x402Version: 1, error: 'Settlement failed', accepts: paymentRequirements },
          { status: 402 },
        )
      }
      const session = createPassSession(env.passCredits)
      const token = encodePassCookie(session)
      const paymentResponse = safeBase64Encode(
        JSON.stringify({
          success: true,
          transaction: settlement.transaction,
          network: settlement.network,
          payer: settlement.payer,
        }),
      )
      const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Payment Successful</title>
    <style>
      body { font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; padding: 24px; }
      .card { max-width: 560px; margin: 40px auto; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px; }
      h1 { margin: 0 0 12px; font-size: 20px; }
      p { margin: 8px 0 0; color: #374151; }
      .small { color: #6b7280; font-size: 12px; margin-top: 16px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Pass purchased ✅</h1>
      <p>Remaining credits: <strong>${session.remainingCredits}</strong></p>
      <p class="small">This tab will close automatically.</p>
    </div>
    <script>
      try {
        window.opener && window.opener.postMessage(
          { type: 'x402-pass-purchased', remainingCredits: ${session.remainingCredits} },
          '*'
        );
      } catch (e) {}
      setTimeout(() => { window.close(); }, 600);
    </script>
  </body>
</html>`
      const res = new NextResponse(html, { status: 200, headers: { 'Content-Type': 'text/html' } })
      res.cookies.set(PASS_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7,
      })
      res.headers.set('X-PAYMENT-RESPONSE', paymentResponse)
      res.headers.set('Access-Control-Expose-Headers', 'X-PAYMENT-RESPONSE')
      return res
    } catch (error) {
      return NextResponse.json(
        {
          x402Version: 1,
          error: error instanceof Error ? error.message : 'Invalid payment',
          accepts: paymentRequirements,
        },
        { status: 402 },
      )
    }
  }

  const html = getPaywallHtml({
    amount: priceUsd,
    paymentRequirements: toJsonSafe(paymentRequirements) as any,
    currentUrl: request.url,
    testnet: true,
    cdpClientKey: env.cdpClientKey,
    appLogo: '/logos/x402-examples.png',
    appName: 'x402 RPC',
    sessionTokenEndpoint: '/api/x402/session-token',
  })
  return new NextResponse(html, { status: 402, headers: { 'Content-Type': 'text/html' } })
}


