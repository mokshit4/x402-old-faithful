export type PassSession = {
  id: string
  remainingCredits: number
  createdAt: number
  updatedAt: number
  // optional expiration semantics for hackathon
  // expiresAt?: number
}

const store = new Map<string, PassSession>()

export const PASS_COOKIE = 'x402_pass_session'
export const ONESHOT_COOKIE = 'x402_single_use'

// Signed cookie helpers to persist pass sessions across stateless runtimes
// Token format: base64url(payload).base64url(hmac)
// payload: { id, remainingCredits, iat }
import { createHmac } from 'crypto'
const PASS_SECRET = process.env.PASS_SECRET || 'dev-secret'

function base64url(input: string | Buffer): string {
  return Buffer.isBuffer(input)
    ? input.toString('base64url')
    : Buffer.from(input).toString('base64url')
}

function fromBase64url(input: string): string {
  return Buffer.from(input, 'base64url').toString()
}

function signPayload(b64: string): string {
  return createHmac('sha256', PASS_SECRET).update(b64).digest('base64url')
}

export function encodePassCookie(session: PassSession): string {
  const payload = JSON.stringify({
    id: session.id,
    remainingCredits: session.remainingCredits,
    iat: session.updatedAt,
  })
  const b64 = base64url(payload)
  const sig = signPayload(b64)
  return `${b64}.${sig}`
}

export function getPassFromCookie(token: string | undefined): PassSession | undefined {
  if (!token) return undefined
  const parts = token.split('.')
  if (parts.length !== 2) return undefined
  const [b64, sig] = parts
  if (sig !== signPayload(b64)) return undefined
  try {
    const decoded = JSON.parse(fromBase64url(b64)) as {
      id: string
      remainingCredits: number
      iat: number
    }
    return {
      id: decoded.id,
      remainingCredits: Number(decoded.remainingCredits) || 0,
      createdAt: decoded.iat,
      updatedAt: decoded.iat,
    }
  } catch {
    return undefined
  }
}

export function decrementPassToken(
  token: string,
  amount: number,
): { ok: boolean; remaining?: number; token?: string } {
  const sess = getPassFromCookie(token)
  if (!sess) return { ok: false }
  if (sess.remainingCredits < amount) return { ok: false, remaining: sess.remainingCredits }
  const updated: PassSession = {
    ...sess,
    remainingCredits: sess.remainingCredits - amount,
    updatedAt: Date.now(),
  }
  return {
    ok: true,
    remaining: updated.remainingCredits,
    token: encodePassCookie(updated),
  }
}

type OneShot = {
  id: string
  path: string
  createdAt: number
  // expire after 2 minutes
  expiresAt: number
  consumed: boolean
}

const oneshots = new Map<string, OneShot>()

export function createPassSession(credits: number): PassSession {
  const id = crypto.randomUUID()
  const now = Date.now()
  const session: PassSession = {
    id,
    remainingCredits: Math.max(0, Math.floor(credits)),
    createdAt: now,
    updatedAt: now,
  }
  store.set(id, session)
  return session
}

export function getPassSession(id: string | undefined): PassSession | undefined {
  if (!id) return undefined
  return store.get(id)
}

export function decrementPassCredits(id: string, amount: number): { ok: boolean; remaining?: number } {
  const sess = store.get(id)
  if (!sess) return { ok: false }
  if (sess.remainingCredits < amount) return { ok: false, remaining: sess.remainingCredits }
  sess.remainingCredits -= amount
  sess.updatedAt = Date.now()
  store.set(id, sess)
  return { ok: true, remaining: sess.remainingCredits }
}

export function createOneShot(path: string): OneShot {
  const id = crypto.randomUUID()
  const now = Date.now()
  const shot: OneShot = {
    id,
    path,
    createdAt: now,
    expiresAt: now + 2 * 60 * 1000,
    consumed: false,
  }
  oneshots.set(id, shot)
  return shot
}

export function consumeOneShot(id: string | undefined, path: string): boolean {
  if (!id) return false
  const shot = oneshots.get(id)
  if (!shot) return false
  if (shot.consumed) return false
  if (Date.now() > shot.expiresAt) {
    oneshots.delete(id)
    return false
  }
  if (shot.path !== path) return false
  shot.consumed = true
  oneshots.set(id, shot)
  return true
}


