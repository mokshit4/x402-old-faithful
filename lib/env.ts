export type EnvConfig = {
  receiverAddress: string
  network: string
  facilitatorUrl: string
  oldFaithfulUrl?: string
  // pricing/session
  priceSimpleUsd: number
  priceHeavyUsd: number
  passPriceUsd: number
  passCredits: number
  sessionMaxCalls: number
  // optional onramp/paywall
  cdpClientKey?: string
}

function readNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

export function getEnv(): EnvConfig {
  return {
    receiverAddress: process.env.NEXT_PUBLIC_RECEIVER_ADDRESS || '',
    network: process.env.NEXT_PUBLIC_NETWORK || 'solana-devnet',
    facilitatorUrl:
      process.env.NEXT_PUBLIC_FACILITATOR_URL || 'https://x402.org/facilitator',
    oldFaithfulUrl: process.env.OLD_FAITHFUL_URL,
    priceSimpleUsd: readNumberEnv('PRICE_SIMPLE', 0.01),
    priceHeavyUsd: readNumberEnv('PRICE_HEAVY', 0.05),
    passPriceUsd: readNumberEnv('PASS_PRICE', 0.1),
    passCredits: readNumberEnv('PASS_CREDITS', 20),
    sessionMaxCalls: readNumberEnv('SESSION_MAX_CALLS', 5),
    cdpClientKey: process.env.NEXT_PUBLIC_CDP_CLIENT_KEY,
  }
}


