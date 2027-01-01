import { DurableObject } from 'cloudflare:workers'
import { bearerToken, verifySupabaseAccessToken, type VerifiedIdentity } from './auth'

type Env = {
  ROOMS: DurableObjectNamespace<RoomLobby>
  ASSETS: { fetch(request: Request): Promise<Response> }
  AUTH_JWKS_URL: string
  AUTH_ISSUER: string
  AUTH_AUDIENCE: string
  MOCK_AUTH_ENABLED?: string
  MOCK_AUTH_SECRET?: string
  MOCK_AUTH_ISSUER?: string
  MOCK_AUTH_AUDIENCE?: string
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

function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  const responseHeaders = new Headers(headers)
  responseHeaders.set('cache-control', 'no-store')
  return Response.json(data, { status, headers: responseHeaders })
}

async function verifyRequest(request: Request, env: Env): Promise<VerifiedIdentity | null> {
  const token = bearerToken(request)
  return token ? verifySupabaseAccessToken(token, env) : null
}

function usernameFrom(identity: VerifiedIdentity): string {
  return `Player-${identity.subject.slice(0, 6)}`
}

function allowedOrigin(request: Request, env: Env): boolean {
  const configured = (env.ALLOWED_ORIGINS ?? '').split(',').map(v => v.trim()).filter(Boolean)
  const origin = request.headers.get('origin')
  return Boolean(origin && configured.includes(origin))
}

function corsHeaders(request: Request, env: Env): HeadersInit {
  const origin = request.headers.get('origin')
  if (!origin || !allowedOrigin(request, env)) return {}
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '86400',
    'vary': 'Origin',
  }
}

function roomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(bytes, b => chars[b % chars.length]).join('')
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      if (!allowedOrigin(request, env)) return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403)
      return new Response(null, { status: 204, headers: corsHeaders(request, env) })
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'room-rise-server', protocol: PROTOCOL })
    }

    if (request.method === 'POST' && url.pathname === '/rooms') {
      const identity = await verifyRequest(request, env)
      if (!identity) return json({ error: 'AUTH_REQUIRED' }, 401, corsHeaders(request, env))
      const code = roomCode()
      const id = env.ROOMS.idFromName(`room:${code}`)
      const stub = env.ROOMS.get(id)
      const response = await stub.fetch('https://room.internal/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, tier: 'youth' }),
      })
      if (!response.ok) return json({ error: 'ROOM_CREATE_FAILED' }, 503, corsHeaders(request, env))
      return json({ roomCode: code, tier: 'youth', websocketPath: `${WS_PATH}?roomCode=${code}` }, 201, corsHeaders(request, env))
    }

    if (url.pathname === WS_PATH && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      if (!allowedOrigin(request, env)) return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403)
      const code = (url.searchParams.get('roomCode') ?? '').toUpperCase()
      if (!ROOM_CODE.test(code)) return json({ error: 'INVALID_ROOM_CODE' }, 400)
      const id = env.ROOMS.idFromName(`room:${code}`)
      return env.ROOMS.get(id).fetch(request)
    }

    if (url.pathname === WS_PATH) return json({ error: 'WEBSOCKET_UPGRADE_REQUIRED' }, 426)
    if (url.pathname === '/rooms' || url.pathname.startsWith('/rooms/')) return json({ error: 'NOT_FOUND' }, 404)
    return env.ASSETS.fetch(request)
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
      const identity = typeof message.token === 'string'
        ? await verifySupabaseAccessToken(message.token, this.env)
        : null
      const room = await this.getRoom()
      if (!identity || !room) { ws.close(1008, 'Invalid authentication'); return }
      const sockets = this.ctx.getWebSockets()
      const players = sockets.map(s => s.deserializeAttachment() as SocketAttachment | null).filter((a): a is SocketAttachment => Boolean(a?.authenticated && a.player)).map(a => a.player!)
      if (players.length >= MAX_PLAYERS) { ws.close(1013, 'Room is full'); return }
      if (players.some(p => p.subject === identity.subject)) { ws.close(1008, 'Account already in room'); return }
      const player: Player = {
        id: crypto.randomUUID(), subject: identity.subject, username: usernameFrom(identity), tier: room.tier,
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

    if (message.type === 'chat.text') { this.send(ws, { type: 'error', code: 'TEXT_CHAT_NOT_ALLOWED' }); return }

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
