export type VerifiedIdentity = { subject: string; issuer: string; audience: string }
export type AuthEnv = {
  AUTH_JWKS_URL: string
  AUTH_ISSUER: string
  AUTH_AUDIENCE: string
  MOCK_AUTH_ENABLED?: string
  MOCK_AUTH_SECRET?: string
  MOCK_AUTH_ISSUER?: string
  MOCK_AUTH_AUDIENCE?: string
}

type JwtClaims = { sub?: unknown; iss?: unknown; aud?: unknown; exp?: unknown; iat?: unknown }
type JwtHeader = { alg?: unknown; typ?: unknown; kid?: unknown }
type SupabaseJwk = JsonWebKey & { kid?: string; alg?: string; use?: string; crv?: string; kty?: string }
type JsonWebKeySet = { keys?: SupabaseJwk[] }
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
const jwksCache = new Map<string, { expiresAt: number; keys: SupabaseJwk[] }>()
const JWKS_CACHE_TTL_MS = 10 * 60 * 1000

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4)
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0))
}
function signatureBuffer(value: string): ArrayBuffer {
  const bytes = decodeBase64Url(value)
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}
function asAudience(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value
  return []
}
function parseParts(token: string): { headerPart: string; claimsPart: string; signaturePart: string; header: JwtHeader; claims: JwtClaims } | null {
  const parts = token.split('.')
  if (parts.length !== 3 || parts.some(part => !part)) return null
  try {
    const [headerPart, claimsPart, signaturePart] = parts
    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(headerPart))) as JwtHeader
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(claimsPart))) as JwtClaims
    return { headerPart, claimsPart, signaturePart, header, claims }
  } catch { return null }
}
function validClaims(claims: JwtClaims, issuer: string, audience: string, now: number): VerifiedIdentity | null {
  const audiences = asAudience(claims.aud)
  if (typeof claims.sub !== 'string' || claims.sub.length === 0 || claims.sub.length > 200) return null
  if (claims.iss !== issuer || !audiences.includes(audience)) return null
  if (typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || claims.exp <= now) return null
  if (claims.iat !== undefined && (typeof claims.iat !== 'number' || !Number.isSafeInteger(claims.iat) || claims.iat > now + 60)) return null
  return { subject: claims.sub, issuer, audience }
}
async function loadJwks(url: string, fetcher: Fetcher): Promise<SupabaseJwk[]> {
  const cached = jwksCache.get(url)
  if (cached && cached.expiresAt > Date.now()) return cached.keys
  const response = await fetcher(url, { headers: { accept: 'application/json' }, cf: { cacheTtl: 600 } } as RequestInit)
  if (!response.ok) throw new Error(`JWKS request failed: ${response.status}`)
  const document = await response.json() as JsonWebKeySet
  const keys = (document.keys ?? []).filter(key => key.kty === 'EC' && key.crv === 'P-256' && key.alg === 'ES256' && key.use === 'sig')
  jwksCache.set(url, { keys, expiresAt: Date.now() + JWKS_CACHE_TTL_MS })
  return keys
}

async function verifyLocalMock(parts: NonNullable<ReturnType<typeof parseParts>>, env: AuthEnv, now: number): Promise<VerifiedIdentity | null> {
  if (env.MOCK_AUTH_ENABLED !== 'true' || !env.MOCK_AUTH_SECRET || parts.header.alg !== 'HS256' || parts.header.typ !== 'JWT') return null
  const issuer = env.MOCK_AUTH_ISSUER || 'http://roomrise.local/auth/v1'
  const audience = env.MOCK_AUTH_AUDIENCE || 'authenticated'
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.MOCK_AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const valid = await crypto.subtle.verify('HMAC', key, signatureBuffer(parts.signaturePart), new TextEncoder().encode(`${parts.headerPart}.${parts.claimsPart}`))
  return valid ? validClaims(parts.claims, issuer, audience, now) : null
}

/** Verify production Supabase ES256 tokens, or explicitly enabled local mock tokens. */
export async function verifySupabaseAccessToken(token: string, env: AuthEnv, now = Math.floor(Date.now() / 1000), fetcher: Fetcher = fetch): Promise<VerifiedIdentity | null> {
  if (!env.AUTH_ISSUER || !env.AUTH_AUDIENCE) return null
  try {
    const parts = parseParts(token)
    if (!parts) return null
    if (parts.header.alg === 'HS256') return verifyLocalMock(parts, env, now)
    if (!env.AUTH_JWKS_URL || parts.header.alg !== 'ES256' || parts.header.typ !== 'JWT' || typeof parts.header.kid !== 'string' || !parts.header.kid) return null
    const jwk = (await loadJwks(env.AUTH_JWKS_URL, fetcher)).find(key => key.kid === parts.header.kid)
    if (!jwk) return null
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const validSignature = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signatureBuffer(parts.signaturePart), new TextEncoder().encode(`${parts.headerPart}.${parts.claimsPart}`))
    return validSignature ? validClaims(parts.claims, env.AUTH_ISSUER, env.AUTH_AUDIENCE, now) : null
  } catch { return null }
}

export function bearerToken(request: Request): string | null {
  const value = request.headers.get('authorization')
  const match = value?.match(/^Bearer\s+([^\s]+)$/i)
  return match?.[1] ?? null
}
