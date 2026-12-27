import type { AgeTier } from './profiles'

/** Live realtime server. Override at build time with VITE_ROOMRISE_WS_URL. */
export const DEFAULT_WS_URL = 'wss://roomrise-server.fly.dev/ws'
export const QUICK_CHAT_IDS = ['hello', 'good-game', 'follow-me', 'over-here', 'thanks', 'yes', 'no', 'help', 'nice-work', 'bye'] as const
export const EMOTE_IDS = ['wave', 'happy', 'laugh', 'clap', 'dance', 'thumbs-up', 'heart'] as const
export type QuickChatId = typeof QUICK_CHAT_IDS[number]
export type EmoteId = typeof EMOTE_IDS[number]
export type ServerTier = 'youth' | 'standard'

export type Vec3 = { x: number; y: number; z: number }
export type Outfit = { body: 'default' | 'round' | 'block'; color: string; accessory: 'none' | 'cap' | 'visor' | 'antenna' }
export type RemotePlayer = { id: string; username: string; ageTier: ServerTier; position: Vec3; rotation: Vec3; outfit: Outfit; revision: number }

export type NetStatus = 'idle' | 'connecting' | 'connected' | 'in-room' | 'closed'
export type NetEvent =
  | { type: 'status'; status: NetStatus }
  | { type: 'room'; roomCode: string; selfId: string; players: RemotePlayer[]; lobbyType: 'public' | 'private'; lobbyStatus: 'waiting-for-players' | 'players-present'; maxPlayers: number }
  | { type: 'players'; players: RemotePlayer[] }
  | { type: 'chat'; playerId: string; id: string }
  | { type: 'emote'; playerId: string; id: string }
  | { type: 'error'; code: string }

/** Junior (under-9) profiles are offline-only; other local labels map to server tiers. */
export function serverTier(tier: AgeTier | undefined): ServerTier | null {
  if (tier === '9-12') return 'youth'
  if (tier === '13+') return 'standard'
  return null
}

export function normalizeRoomCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

export function outfitColor(username: string): string {
  let hash = 0
  for (const char of username) hash = (hash * 31 + char.charCodeAt(0)) | 0
  const colors = ['#168bdf', '#12a6a2', '#7552d6', '#e05c82', '#e17a32', '#4d7bd1']
  return colors[Math.abs(hash) % colors.length]
}

type SocketLike = Pick<WebSocket, 'send' | 'close' | 'readyState'> & {
  onopen: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onerror: ((event: Event) => void) | null
}

export class RoomClient {
  status: NetStatus = 'idle'
  roomCode = ''
  selfId = ''
  readonly players = new Map<string, RemotePlayer>()
  private socket?: SocketLike
  private pending?: Record<string, unknown>
  private revision = 0
  private listeners = new Set<(event: NetEvent) => void>()

  constructor(
    private readonly url: string = (import.meta.env?.VITE_ROOMRISE_WS_URL as string | undefined) || DEFAULT_WS_URL,
    private readonly makeSocket: (url: string) => SocketLike = url => new WebSocket(url),
  ) {}

  on(listener: (event: NetEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  createRoom(username: string, tier: ServerTier): void {
    this.join({ type: 'room.create', username, ageTier: tier, outfit: this.outfit(username) })
  }

  playOnline(username: string, tier: ServerTier): void {
    this.join({ type: 'matchmaking.play', username, ageTier: tier, outfit: this.outfit(username) })
  }

  joinRoom(code: string, username: string, tier: ServerTier): void {
    this.join({ type: 'room.join', roomCode: normalizeRoomCode(code), username, ageTier: tier, outfit: this.outfit(username) })
  }

  quickChat(id: QuickChatId): void { this.send({ type: 'chat.quick', id }) }
  emote(id: EmoteId): void { this.send({ type: 'player.emote', id }) }
  pose(position: Vec3, rotation: Vec3): void { this.send({ type: 'player.pose', position, rotation, revision: ++this.revision }) }

  leave(): void {
    if (this.status === 'in-room') this.send({ type: 'room.leave' })
    this.disconnect()
  }

  disconnect(): void {
    const socket = this.socket
    this.socket = undefined
    this.pending = undefined
    this.resetRoom()
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
      try { socket.close(1000, 'leave') } catch { /* already closed */ }
    }
    this.setStatus('idle')
  }

  /** Name of a player in the current room, for chat/emote feeds. */
  nameOf(id: string): string { return this.players.get(id)?.username ?? '?' }

  private outfit(username: string): Outfit { return { body: 'default', color: outfitColor(username), accessory: 'none' } }

  private join(message: Record<string, unknown>): void {
    if (this.status === 'in-room') return
    this.pending = message
    if (this.socket && this.status === 'connected') { this.flushPending(); return }
    if (this.socket) return
    this.setStatus('connecting')
    let socket: SocketLike
    try { socket = this.makeSocket(this.url) } catch { this.fail('CONNECT_FAILED'); return }
    this.socket = socket
    socket.onopen = () => { this.setStatus('connected'); this.flushPending() }
    socket.onmessage = event => this.receive(event.data)
    socket.onerror = () => { /* onclose follows and reports the failure */ }
    socket.onclose = () => {
      const wasActive = this.status !== 'idle'
      this.socket = undefined
      this.pending = undefined
      this.resetRoom()
      if (wasActive) { this.setStatus('closed'); this.emit({ type: 'error', code: 'CONNECTION_LOST' }) }
    }
  }

  private flushPending(): void {
    if (!this.pending) return
    const message = this.pending
    this.pending = undefined
    this.send(message)
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket && this.socket.readyState === 1) this.socket.send(JSON.stringify(message))
  }

  private receive(raw: unknown): void {
    let message: Record<string, unknown>
    try { message = JSON.parse(String(raw)) } catch { return }
    if (!message || typeof message !== 'object') return
    switch (message.type) {
      case 'room.joined': {
        this.roomCode = String(message.roomCode ?? '')
        this.selfId = String(message.playerId ?? '')
        this.players.clear()
        for (const player of (message.players as RemotePlayer[] | undefined) ?? []) this.players.set(player.id, player)
        this.revision = 0
        this.setStatus('in-room')
        this.emit({
          type: 'room', roomCode: this.roomCode, selfId: this.selfId, players: this.list(),
          lobbyType: message.lobbyType === 'public' ? 'public' : 'private',
          lobbyStatus: message.lobbyStatus === 'waiting-for-players' ? 'waiting-for-players' : 'players-present',
          maxPlayers: Number.isSafeInteger(message.maxPlayers) ? Number(message.maxPlayers) : 16,
        })
        break
      }
      case 'player.joined': {
        const player = message.player as RemotePlayer | undefined
        if (player?.id) { this.players.set(player.id, player); this.emit({ type: 'players', players: this.list() }) }
        break
      }
      case 'player.left': {
        if (this.players.delete(String(message.playerId))) this.emit({ type: 'players', players: this.list() })
        break
      }
      case 'player.pose': {
        const player = this.players.get(String(message.playerId))
        if (player && Number(message.revision) > player.revision) {
          player.position = message.position as Vec3
          player.rotation = message.rotation as Vec3
          player.revision = Number(message.revision)
        }
        break
      }
      case 'player.outfit': {
        const player = this.players.get(String(message.playerId))
        if (player) { player.outfit = message.outfit as Outfit; this.emit({ type: 'players', players: this.list() }) }
        break
      }
      case 'chat.quick': this.emit({ type: 'chat', playerId: String(message.playerId), id: String(message.id) }); break
      case 'player.emote': this.emit({ type: 'emote', playerId: String(message.playerId), id: String(message.id) }); break
      case 'error': {
        const code = String(message.code ?? 'UNKNOWN')
        this.emit({ type: 'error', code })
        // A failed create/join leaves an idle socket open; close it so the next attempt starts clean.
        if (this.status !== 'in-room') this.disconnect()
        break
      }
    }
  }

  private list(): RemotePlayer[] { return [...this.players.values()] }

  private resetRoom(): void {
    this.roomCode = ''
    this.selfId = ''
    this.players.clear()
  }

  private fail(code: string): void {
    this.socket = undefined
    this.setStatus('closed')
    this.emit({ type: 'error', code })
  }

  private setStatus(status: NetStatus): void {
    if (this.status === status) return
    this.status = status
    this.emit({ type: 'status', status })
  }

  private emit(event: NetEvent): void { for (const listener of this.listeners) listener(event) }
}
