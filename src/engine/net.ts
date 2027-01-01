import type { AgeTier } from './profiles'

/** Production multiplayer runs on the Cloudflare Worker and its RoomLobby Durable Objects. */
export const DEFAULT_WS_URL = 'wss://room-rise-server.zayandnunu78.workers.dev/ws'
export const DEFAULT_HTTP_URL = 'https://room-rise-server.zayandnunu78.workers.dev'
export const QUICK_CHAT_IDS = ['hello', 'good-game', 'follow-me', 'over-here', 'thanks', 'yes', 'no', 'help', 'nice-work', 'bye'] as const
export const EMOTE_IDS = ['wave', 'happy', 'laugh', 'clap', 'dance', 'thumbs-up', 'heart'] as const
export type QuickChatId = typeof QUICK_CHAT_IDS[number]
export type EmoteId = typeof EMOTE_IDS[number]
export type ServerTier = 'youth' | 'standard'
export type Vec3 = { x: number; y: number; z: number }
export type Outfit = { body: 'default' | 'round' | 'block'; color: string; accessory: 'none' | 'cap' | 'visor' | 'antenna' }
export type RemotePlayer = { id: string; username: string; ageTier: ServerTier; position: Vec3; rotation: Vec3; outfit: Outfit; revision: number }
export type NetStatus = 'idle' | 'connecting' | 'connected' | 'in-room' | 'reconnecting' | 'closed'
export type NetEvent =
  | { type: 'status'; status: NetStatus }
  | { type: 'room'; roomCode: string; selfId: string; players: RemotePlayer[]; lobbyType: 'public' | 'private'; lobbyStatus: 'waiting-for-players' | 'players-present'; maxPlayers: number }
  | { type: 'players'; players: RemotePlayer[] }
  | { type: 'chat'; playerId: string; id: string }
  | { type: 'emote'; playerId: string; id: string }
  | { type: 'error'; code: string }

export function serverTier(tier: AgeTier | undefined): ServerTier | null {
  if (tier === '9-12') return 'youth'
  if (tier === '13+') return 'standard'
  return null
}
export function normalizeRoomCode(value: string): string { return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) }
export function outfitColor(username: string): string {
  let hash = 0
  for (const char of username) hash = (hash * 31 + char.charCodeAt(0)) | 0
  const colors = ['#168bdf', '#12a6a2', '#7552d6', '#e05c82', '#e17a32', '#4d7bd1']
  return colors[Math.abs(hash) % colors.length]
}

type SocketLike = Pick<WebSocket, 'send' | 'close' | 'readyState'> & { onopen: ((event: Event) => void) | null; onmessage: ((event: MessageEvent) => void) | null; onclose: ((event: CloseEvent) => void) | null; onerror: ((event: Event) => void) | null }
type TokenProvider = () => Promise<string | null>
type Fetcher = typeof fetch

export class RoomClient {
  status: NetStatus = 'idle'
  roomCode = ''
  selfId = ''
  readonly players = new Map<string, RemotePlayer>()
  private socket?: SocketLike
  private targetRoom = ''
  private token = ''
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private reconnectAttempts = 0
  private intentionalClose = false
  private revision = 0
  private listeners = new Set<(event: NetEvent) => void>()

  constructor(
    private readonly url: string = (import.meta.env?.VITE_ROOMRISE_WS_URL as string | undefined) || DEFAULT_WS_URL,
    private readonly makeSocket: (url: string) => SocketLike = url => new WebSocket(url),
    private readonly tokenProvider: TokenProvider = async () => null,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  on(listener: (event: NetEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener) }

  createRoom(_username: string, _tier: ServerTier): void { void this.startRoom('create') }
  playOnline(_username: string, _tier: ServerTier): void { void this.startRoom('create') }
  joinRoom(code: string, _username: string, _tier: ServerTier): void { void this.startRoom('join', normalizeRoomCode(code)) }
  quickChat(id: QuickChatId): void { this.send({ type: 'chat.quick', id }) }
  emote(id: EmoteId): void { this.send({ type: 'player.emote', id }) }
  pose(position: Vec3, rotation: Vec3): void { this.send({ type: 'player.pose', position, rotation, revision: ++this.revision }) }

  leave(): void {
    this.intentionalClose = true
    globalThis.clearTimeout(this.reconnectTimer)
    this.disconnectSocket()
    this.resetRoom()
    this.setStatus('idle')
  }

  disconnect(): void { this.leave() }
  nameOf(id: string): string { return this.players.get(id)?.username ?? '?' }

  private async startRoom(mode: 'create' | 'join', requestedCode = ''): Promise<void> {
    if (this.status === 'connecting' || this.status === 'reconnecting' || this.status === 'in-room') return
    this.intentionalClose = false
    this.reconnectAttempts = 0
    try {
      this.token = await this.tokenProvider() ?? ''
      if (!this.token) return this.fail('AUTH_REQUIRED')
      let code = requestedCode
      if (mode === 'create') {
        const response = await this.fetcher(`${this.httpUrl()}/rooms`, { method: 'POST', headers: { authorization: `Bearer ${this.token}` } })
        if (!response.ok) return this.fail((await response.json().catch(() => null) as { error?: string } | null)?.error ?? 'ROOM_CREATE_FAILED')
        code = normalizeRoomCode(String((await response.json() as { roomCode?: string }).roomCode ?? ''))
      }
      if (code.length !== 6) return this.fail('INVALID_ROOM_CODE')
      this.targetRoom = code
      this.openSocket()
    } catch { this.fail('CONNECT_FAILED') }
  }

  private httpUrl(): string {
    const configured = import.meta.env?.VITE_ROOMRISE_HTTP_URL as string | undefined
    return (configured || DEFAULT_HTTP_URL).replace(/\/$/, '')
  }

  private openSocket(): void {
    this.setStatus(this.reconnectAttempts ? 'reconnecting' : 'connecting')
    const socketUrl = new URL(this.url)
    socketUrl.searchParams.set('roomCode', this.targetRoom)
    let socket: SocketLike
    try { socket = this.makeSocket(socketUrl.toString()) } catch { this.fail('CONNECT_FAILED'); return }
    this.socket = socket
    socket.onopen = () => { this.setStatus('connected'); this.send({ type: 'auth', token: this.token }) }
    socket.onmessage = event => this.receive(event.data)
    socket.onerror = () => undefined
    socket.onclose = () => {
      const wasInRoom = this.status === 'in-room'
      this.socket = undefined
      if (!this.intentionalClose && wasInRoom && this.reconnectAttempts < 3) {
        this.reconnectAttempts += 1
        this.setStatus('reconnecting')
        this.reconnectTimer = globalThis.setTimeout(() => this.openSocket(), 1000 * this.reconnectAttempts)
      } else if (!this.intentionalClose) {
        this.setStatus('closed')
        this.emit({ type: 'error', code: 'CONNECTION_LOST' })
      }
    }
  }

  private disconnectSocket(): void {
    const socket = this.socket
    this.socket = undefined
    if (!socket) return
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
    try { socket.close(1000, 'leave') } catch { /* already closed */ }
  }

  private send(message: Record<string, unknown>): void { if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message)) }

  private receive(raw: unknown): void {
    let message: Record<string, unknown>
    try { message = JSON.parse(String(raw)) } catch { return }
    if (!message || typeof message !== 'object') return
    switch (message.type) {
      case 'hello': this.setStatus('connected'); break
      case 'room.joined': {
        this.roomCode = String(message.roomCode ?? this.targetRoom); this.selfId = String(message.playerId ?? '')
        this.players.clear(); for (const player of (message.players as RemotePlayer[] | undefined) ?? []) this.players.set(player.id, player)
        this.revision = 0; this.reconnectAttempts = 0; this.setStatus('in-room')
        this.emit({ type: 'room', roomCode: this.roomCode, selfId: this.selfId, players: this.list(), lobbyType: 'private', lobbyStatus: this.players.size < 2 ? 'waiting-for-players' : 'players-present', maxPlayers: 12 })
        break
      }
      case 'player.joined': { const player = message.player as RemotePlayer | undefined; if (player?.id) { this.players.set(player.id, player); this.emit({ type: 'players', players: this.list() }) }; break }
      case 'player.left': { if (this.players.delete(String(message.playerId))) this.emit({ type: 'players', players: this.list() }); break }
      case 'player.pose': { const player = this.players.get(String(message.playerId)); if (player && Number(message.revision) > player.revision) { player.position = message.position as Vec3; player.rotation = message.rotation as Vec3; player.revision = Number(message.revision) }; break }
      case 'player.outfit': { const player = this.players.get(String(message.playerId)); if (player) { player.outfit = message.outfit as Outfit; this.emit({ type: 'players', players: this.list() }) }; break }
      case 'chat.quick': this.emit({ type: 'chat', playerId: String(message.playerId), id: String(message.id) }); break
      case 'player.emote': this.emit({ type: 'emote', playerId: String(message.playerId), id: String(message.id) }); break
      case 'error': { this.emit({ type: 'error', code: String(message.code ?? 'UNKNOWN') }); if (this.status !== 'in-room') { this.intentionalClose = true; this.disconnectSocket(); this.resetRoom(); this.setStatus('idle') }; break }
    }
  }

  private list(): RemotePlayer[] { return [...this.players.values()] }
  private resetRoom(): void { this.roomCode = ''; this.selfId = ''; this.targetRoom = ''; this.players.clear() }
  private fail(code: string): void { this.intentionalClose = true; this.disconnectSocket(); this.setStatus('closed'); this.emit({ type: 'error', code }) }
  private setStatus(status: NetStatus): void { if (this.status !== status) { this.status = status; this.emit({ type: 'status', status }) } }
  private emit(event: NetEvent): void { for (const listener of this.listeners) listener(event) }
}
