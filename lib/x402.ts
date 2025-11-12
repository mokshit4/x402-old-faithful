import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { getEnv } from '@/lib/env'
import { decodePayment } from 'x402/schemes'
import {
  computeRoutePatterns, // types only; not used here but kept for future expansion
  findMatchingPaymentRequirements,
  processPriceToAtomicAmount,
  toJsonSafe,
  safeBase64Encode,
} from 'x402/shared'
import { getPaywallHtml } from 'x402/paywall'
import type { FacilitatorConfig, PaymentRequirements, Resource, Network } from 'x402/types'
import { useFacilitator } from 'x402/verify'
import { ONESHOT_COOKIE, createOneShot } from '@/lib/pass-store'

export type PriceTier = 'simple' | 'heavy'

function toUsdString(amount: number): string {
  return `$${amount.toFixed(2)}`
}

export async function negotiateOrVerifyPayment(
  request: NextRequest,
  {
    tier,
    description,
  }: {
    tier: PriceTier
    description: string
  },
) {
  const env = getEnv()
  const { verify, settle, supported } = useFacilitator({ url: env.facilitatorUrl } as FacilitatorConfig)

  const priceUsd = tier === 'heavy' ? env.priceHeavyUsd : env.priceSimpleUsd
  const price = toUsdString(priceUsd)
  const network = env.network as Network
  const payTo = env.receiverAddress as unknown as Resource

  const atomic = processPriceToAtomicAmount(price, network)
  if ('error' in atomic) {
    return NextResponse.json({ error: atomic.error }, { status: 500 })
  }
  const { maxAmountRequired, asset } = atomic

  const resourceUrl = request.url
  const method = request.method.toUpperCase()

  let paymentRequirements: PaymentRequirements[] = []
  // SVM flow (Solana)
  const kinds = await supported()
  let feePayer: string | undefined
  for (const kind of kinds.kinds) {
    if (kind.network === network && kind.scheme === 'exact') {
      // facilitator returns feePayer for SVM under extra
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
    description,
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
    const forceHtml = new URL(request.url).searchParams.get('html') === '1'
    if (accept.includes('text/html') || forceHtml) {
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

  const selected = findMatchingPaymentRequirements(paymentRequirements, decoded)
  if (!selected) {
    return NextResponse.json(
      {
        x402Version: 1,
        error: 'Unable to find matching payment requirements',
        accepts: toJsonSafe(paymentRequirements),
      },
      { status: 402 },
    )
  }

  const verification = await verify(decoded, selected)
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

  try {
    const settlement = await settle(decoded, selected)
    // Create a one-shot token bound to this path so the client can retry the RPC without re-paying.
    const shot = createOneShot(new URL(request.url).pathname)
    const res = NextResponse.json({ ok: true, oneShot: shot.id })
    res.cookies.set(ONESHOT_COOKIE, shot.id, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 2 * 60, // 2 minutes
    })
    if (settlement.success) {
      res.headers.set(
        'X-PAYMENT-RESPONSE',
        safeBase64Encode(
          JSON.stringify({
            success: true,
            transaction: settlement.transaction,
            network: settlement.network,
            payer: settlement.payer,
          }),
        ),
      )
    }
    return res
  } catch (error) {
    return NextResponse.json(
      { x402Version: 1, error: error instanceof Error ? error.message : 'Settlement failed', accepts: paymentRequirements },
      { status: 402 },
    )
  }
}


