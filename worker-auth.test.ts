import { beforeAll, describe, expect, it } from 'vitest'
import { verifySupabaseAccessToken, type AuthEnv } from '../worker/auth'

const env: AuthEnv = {
  AUTH_JWKS_URL: 'https://jwks.test/keys.json',
  AUTH_ISSUER: 'https://ctptaluforcucpqlvfdo.supabase.co/auth/v1',
  AUTH_AUDIENCE: 'authenticated',
}
const kid = 'test-es256-key'
let privateKey: CryptoKey
let publicJwk: JsonWebKey

function encode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  return btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

async function signedToken(claims: Record<string, unknown>, key = privateKey): Promise<string> {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid })
  const body = encode(claims)
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(`${header}.${body}`),
  )
  const encodedSignature = btoa(String.fromCharCode(...new Uint8Array(signature))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${header}.${body}.${encodedSignature}`
}

const fetchJwks = async () => Response.json({ keys: [{ ...publicJwk, alg: 'ES256', kid, use: 'sig' }] })
const baseClaims = () => ({ sub: 'account-123', iss: env.AUTH_ISSUER, aud: env.AUTH_AUDIENCE, exp: 2_000_000_000, iat: 1_900_000_000, age_tier: 'standard' })

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  privateKey = pair.privateKey
  publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
})

describe('Supabase access-token verification', () => {
  it('accepts a valid ES256 identity and ignores an untrusted age tier', async () => {
    await expect(verifySupabaseAccessToken(await signedToken(baseClaims()), env, 1_950_000_000, fetchJwks)).resolves.toEqual({ subject: 'account-123', issuer: env.AUTH_ISSUER, audience: env.AUTH_AUDIENCE })
  })

  it.each([
    ['wrong issuer', { ...baseClaims(), iss: 'https://attacker.example' }],
    ['wrong audience', { ...baseClaims(), aud: 'other-service' }],
    ['expired', { ...baseClaims(), exp: 1_000 }],
    ['missing subject', { ...baseClaims(), sub: '' }],
  ])('rejects %s', async (_name, claims) => {
    await expect(verifySupabaseAccessToken(await signedToken(claims), env, 1_950_000_000, fetchJwks)).resolves.toBeNull()
  })

  it('rejects a validly shaped token signed by a different key', async () => {
    const otherPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    await expect(verifySupabaseAccessToken(await signedToken(baseClaims(), otherPair.privateKey), env, 1_950_000_000, fetchJwks)).resolves.toBeNull()
  })
})
