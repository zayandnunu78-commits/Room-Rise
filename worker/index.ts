import { DurableObject } from 'cloudflare:workers'

export type AgeTier = 'junior' | 'youth' | 'standard'

type Claims = {
  sub: string
  iss: string
  aud: string | string[]
  exp: number
  iat?: number
  age_tier: AgeTier
  preferred_username?: string
}

type Env = {
  ROOMS: DurableObjectNamespace<RoomLobby>
  AUTH_TOKEN_SECRET: string
  AUTH_ISSUER: string
  AUTH_AUDIENCE: string
  ALLOWED_ORIGINS?: string
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> }
}

type Player = {
  id: string
  subject: string
  username: string
  tier: 'youth' | 'standard'
  position: { x: number; y: number; z: number }
  rotation: { x: number; y: number; z: number }
  outfit: { body: string; color: string; accessory: string }
  revision: number
}

type SocketAttachment = {
  authenticated: boolean
  player?: Player
  messageTimes?: number[]
}

type RoomRecord = { code: string; tier: 'youth' | 'standard'; createdAt: number; expiresAt: number }

const PROTOCOL = 'roomrise-ws-v1'
const WS_PATH = '/ws'
const ROOM_CODE = /^[A-HJ-NP-Z2-9]{6}$/
const MAX_BYTES = 4096
const MAX_PLAYERS = 12
const MAX_UNAUTHENTICATED_SOCKETS = 4
const ROOM_TTL_MS = 24 * 60 * 60 * 1000
const QUICK_CHAT = new Set(['hello', 'good-game', 'follow-me', 'over-here', 'thanks', 'yes', 'no', 'help', 'nice-work', 'bye'])
const EMOTES = new Set(['wave', 'happy', 'laugh', 'clap', 'dance', 'thumbs-up', 'heart'])

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
}

function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)
  const binary = atob(padded)
  return Uint8Array.from(binary, c => c.charCodeAt(0))
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function verifyToken(request: Request, env: Env): Promise<Claims | null> {
  const header = request.headers.get('authorization')
  const match = header?.match(/^Bearer ([A-Za-z0-9._~-]+)$/)
  if (!match || !env.AUTH_TOKEN_SECRET || !env.AUTH_ISSUER || !env.AUTH_AUDIENCE) return null
  const parts = match[1].split('.')
  if (parts.length !== 3) return null
  try {
    const [encodedHeader, encodedClaims, encodedSignature] = parts
    const jwtHeader = JSON.parse(new TextDecoder().decode(decodeBase64Url(encodedHeader))) as { alg?: string; typ?: string }
    if (jwtHeader.alg !== 'HS256' || (jwtHeader.typ && jwtHeader.typ !== 'JWT')) return null
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.AUTH_TOKEN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${encodedHeader}.${encodedClaims}`)))
    const expected = btoa(String.fromCharCode(...signed)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
    if (!safeEqual(expected, encodedSignature)) return null
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(encodedClaims))) as Claims
    const now = Math.floor(Date.now() / 1000)
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 200 || claims.iss !== env.AUTH_ISSUER || !audiences.includes(env.AUTH_AUDIENCE) || !Number.isSafeInteger(claims.exp) || claims.exp <= now) return null
    if (claims.iat !== undefined && (!Number.isSafeInteger(claims.iat) || claims.iat > now + 60)) return null
    if (!['junior', 'youth', 'standard'].includes(claims.age_tier)) return null
    return claims
  } catch {
    return null
  }
}

function usernameFrom(claims: Claims): string {
  const value = claims.preferred_username ?? `Player-${claims.sub.slice(0, 6)}`
  return value.replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 20) || 'Player'
}

function allowedOrigin(request: Request, env: Env): boolean {
  const configured = (env.ALLOWED_ORIGINS ?? '').split(',').map(v => v.trim()).filter(Boolean)
  if (!configured.length) return false
  const origin = request.headers.get('origin')
  return Boolean(origin && configured.includes(origin))
}

function roomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(bytes, b => chars[b % chars.length]).join('')
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'room-rise-server', protocol: PROTOCOL })
    }

    if (request.method === 'POST' && url.pathname === '/rooms') {
      const claims = await verifyToken(request, env)
      if (!claims) return json({ error: 'AUTH_REQUIRED' }, 401)
      if (claims.age_tier === 'junior') return json({ error: 'JUNIOR_OFFLINE_ONLY' }, 403)
      const code = roomCode()
      const id = env.ROOMS.idFromName(`room:${code}`)
      const stub = env.ROOMS.get(id)
      const response = await stub.fetch('https://room.internal/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, tier: claims.age_tier }),
      })
      if (!response.ok) return json({ error: 'ROOM_CREATE_FAILED' }, 503)
      return json({ roomCode: code, tier: claims.age_tier, websocketPath: `${WS_PATH}?roomCode=${code}` }, 201)
    }

    if (url.pathname === WS_PATH && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      if (!allowedOrigin(request, env)) return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403)
      const code = (url.searchParams.get('roomCode') ?? '').toUpperCase()
      if (!ROOM_CODE.test(code)) return json({ error: 'INVALID_ROOM_CODE' }, 400)
      const id = env.ROOMS.idFromName(`room:${code}`)
      return env.ROOMS.get(id).fetch(request)
    }

    if (url.pathname === WS_PATH) return json({ error: 'WEBSOCKET_UPGRADE_REQUIRED' }, 426)
    return json({ error: 'NOT_FOUND' }, 404)
  },
} satisfies ExportedHandler<Env>

export class RoomLobby extends DurableObject<Env> {
  private room: RoomRecord | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'POST' && url.pathname === '/create') {
      const body = await request.json().catch(() => null) as { code?: string; tier?: string } | null
      if (!body || !body.code || !ROOM_CODE.test(body.code) || !['youth', 'standard'].includes(body.tier ?? '')) return json({ error: 'INVALID_ROOM' }, 400)
      const existing = await this.ctx.storage.get<RoomRecord>('room')
      if (existing && existing.expiresAt > Date.now()) return json({ error: 'ROOM_EXISTS' }, 409)
      this.room = { code: body.code, tier: body.tier as RoomRecord['tier'], createdAt: Date.now(), expiresAt: Date.now() + ROOM_TTL_MS }
      await this.ctx.storage.put('room', this.room)
      await this.ctx.storage.setAlarm(this.room.expiresAt)
      return json({ ok: true })
    }

    if (request.method !== 'GET' || url.pathname !== WS_PATH || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return json({ error: 'WEBSOCKET_UPGRADE_REQUIRED' }, 426)
    }
    const room = await this.getRoom()
    if (!room) return json({ error: 'ROOM_NOT_FOUND_OR_EXPIRED' }, 404)
    const sockets = this.ctx.getWebSockets()
    const unauthenticated = sockets.filter(socket => {
      const attachment = socket.deserializeAttachment() as SocketAttachment | null
      return !attachment?.authenticated
    }).length
    if (unauthenticated >= MAX_UNAUTHENTICATED_SOCKETS || sockets.length >= MAX_PLAYERS + MAX_UNAUTHENTICATED_SOCKETS) {
      return json({ error: 'ROOM_CONNECTION_LIMIT' }, 429)
    }
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ authenticated: false, messageTimes: [] } satisfies SocketAttachment)
    server.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL, roomCode: room.code, tier: room.tier, authRequired: true }))
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const attachment = (ws.deserializeAttachment() as SocketAttachment | null) ?? { authenticated: false, messageTimes: [] }
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
    if (text.length > MAX_BYTES) { ws.close(1009, 'Message too large'); return }
    let message: Record<string, unknown>
    try { message = JSON.parse(text) as Record<string, unknown> } catch { ws.close(1007, 'Invalid JSON'); return }
    if (!message || typeof message.type !== 'string') { ws.close(1007, 'Invalid message'); return }

    const now = Date.now()
    attachment.messageTimes = (attachment.messageTimes ?? []).filter(t => now - t < 1000)
    if (attachment.messageTimes.length >= 30) { this.send(ws, { type: 'error', code: 'RATE_LIMIT' }); ws.serializeAttachment(attachment); return }
    attachment.messageTimes.push(now)

    if (!attachment.authenticated) {
      if (message.type !== 'auth' || typeof message.token !== 'string') { ws.close(1008, 'Authentication required'); return }
      const token = new Request('https://auth.invalid/', { headers: { authorization: `Bearer ${message.token}` } })
      const claims = await verifyToken(token, this.env)
      const room = await this.getRoom()
      if (!claims || !room) { ws.close(1008, 'Invalid authentication'); return }
      if (claims.age_tier === 'junior') { ws.close(1008, 'Junior mode is offline-only'); return }
      if (claims.age_tier !== room.tier) { ws.close(1008, 'Age tier does not match this room'); return }
      const sockets = this.ctx.getWebSockets()
      const players = sockets.map(s => s.deserializeAttachment() as SocketAttachment | null).filter((a): a is SocketAttachment => Boolean(a?.authenticated && a.player)).map(a => a.player!)
      if (players.length >= MAX_PLAYERS) { ws.close(1013, 'Room is full'); return }
      if (players.some(p => p.subject === claims.sub)) { ws.close(1008, 'Account already in room'); return }
      const player: Player = {
        id: crypto.randomUUID(), subject: claims.sub, username: usernameFrom(claims), tier: room.tier,
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
        outfit: { body: 'default', color: '#7c5cff', accessory: 'none' }, revision: 0,
      }
      attachment.authenticated = true
      attachment.player = player
      ws.serializeAttachment(attachment)
      this.send(ws, { type: 'room.joined', roomCode: room.code, playerId: player.id, tier: room.tier, players })
      this.broadcast({ type: 'player.joined', player }, ws)
      return
    }

    const player = attachment.player
    if (!player) { ws.close(1008, 'No room seat'); return }
    if (message.type === 'player.pose') {
      if (!this.vector(message.position, 1000) || !this.vector(message.rotation, Math.PI * 1000)) { this.send(ws, { type: 'error', code: 'INVALID_POSE' }); return }
      const revision = Number(message.revision)
      if (!Number.isSafeInteger(revision) || revision <= player.revision) return
      player.position = this.copyVector(message.position as Player['position'])
      player.rotation = this.copyVector(message.rotation as Player['rotation'])
      player.revision = revision
      ws.serializeAttachment(attachment)
      this.broadcast({ type: 'player.pose', playerId: player.id, revision, position: player.position, rotation: player.rotation }, ws)
      return
    }

    if (message.type === 'player.outfit') {
      const outfit = message.outfit as Record<string, unknown> | null
      const color = typeof outfit?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(outfit.color) ? outfit.color : '#7c5cff'
      player.outfit = {
        body: ['default', 'round', 'block'].includes(String(outfit?.body)) ? String(outfit?.body) : 'default',
        color,
        accessory: ['none', 'cap', 'visor', 'antenna'].includes(String(outfit?.accessory)) ? String(outfit?.accessory) : 'none',
      }
      ws.serializeAttachment(attachment)
      this.broadcast({ type: 'player.outfit', playerId: player.id, outfit: player.outfit }, ws)
      return
    }

    if (message.type === 'chat.quick') {
      if (!QUICK_CHAT.has(String(message.id))) { this.send(ws, { type: 'error', code: 'INVALID_QUICK_CHAT' }); return }
      this.broadcast({ type: 'chat.quick', playerId: player.id, id: message.id, at: now })
      return
    }

    if (message.type === 'player.emote') {
      if (!EMOTES.has(String(message.id))) { this.send(ws, { type: 'error', code: 'INVALID_EMOTE' }); return }
      this.broadcast({ type: 'player.emote', playerId: player.id, id: message.id, at: now })
      return
    }

    if (message.type === 'chat.text') {
      if (player.tier !== 'standard') { this.send(ws, { type: 'error', code: 'TEXT_CHAT_NOT_ALLOWED' }); return }
      const text = typeof message.text === 'string' ? message.text.trim() : ''
      if (!text || text.length > 240 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) { this.send(ws, { type: 'error', code: 'INVALID_TEXT' }); return }
      if (!this.env.AI) { this.send(ws, { type: 'error', code: 'TEXT_MODERATION_UNAVAILABLE' }); return }
      try {
        const result = await this.env.AI.run('@cf/meta/llama-guard-3-8b', {
          messages: [{ role: 'user', content: text }], max_tokens: 32, temperature: 0,
        }) as { response?: string } | string
        const verdict = typeof result === 'string' ? result.trim().toLowerCase() : result?.response?.trim().toLowerCase() ?? ''
        if (!verdict.startsWith('safe')) { this.send(ws, { type: 'error', code: 'TEXT_REJECTED' }); return }
        this.broadcast({ type: 'chat.text', playerId: player.id, text, at: now })
      } catch {
        this.send(ws, { type: 'error', code: 'TEXT_MODERATION_UNAVAILABLE' })
      }
      return
    }

    this.send(ws, { type: 'error', code: 'UNKNOWN_MESSAGE' })
  }

  webSocketClose(ws: WebSocket): void {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null
    if (attachment?.authenticated && attachment.player) this.broadcast({ type: 'player.left', playerId: attachment.player.id }, ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null
    if (attachment?.authenticated && attachment.player) this.broadcast({ type: 'player.left', playerId: attachment.player.id }, ws)
    ws.close(1011, 'Socket error')
  }

  async alarm(): Promise<void> {
    const room = await this.getRoom()
    if (!room) return
    if (room.expiresAt <= Date.now()) {
      for (const ws of this.ctx.getWebSockets()) ws.close(1001, 'Room expired')
      await this.ctx.storage.deleteAll()
      this.room = null
    } else {
      await this.ctx.storage.setAlarm(room.expiresAt)
    }
  }

  private async getRoom(): Promise<RoomRecord | null> {
    if (this.room && this.room.expiresAt > Date.now()) return this.room
    const room = await this.ctx.storage.get<RoomRecord>('room')
    if (!room || room.expiresAt <= Date.now()) return null
    this.room = room
    return room
  }

  private send(ws: WebSocket, message: unknown): void {
    try { ws.send(JSON.stringify(message)) } catch { ws.close(1011, 'Send failed') }
  }

  private broadcast(message: unknown, except?: WebSocket): void {
    const data = JSON.stringify(message)
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue
      const attachment = socket.deserializeAttachment() as SocketAttachment | null
      if (attachment?.authenticated && socket.readyState === WebSocket.OPEN) {
        try { socket.send(data) } catch { socket.close(1011, 'Send failed') }
      }
    }
  }

  private vector(value: unknown, limit: number): value is { x: number; y: number; z: number } {
    if (!value || typeof value !== 'object') return false
    const v = value as Record<string, unknown>
    return ['x', 'y', 'z'].every(k => typeof v[k] === 'number' && Number.isFinite(v[k]) && Math.abs(v[k] as number) <= limit)
  }

  private copyVector(value: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    return { x: value.x, y: value.y, z: value.z }
  }
}
