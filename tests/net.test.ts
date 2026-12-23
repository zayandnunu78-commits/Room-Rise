import { describe, expect, it } from 'vitest'
import { RoomClient, normalizeRoomCode, serverTier, type NetEvent } from '../src/engine/net'

class FakeSocket {
  readyState = 0
  sent: Record<string, unknown>[] = []
  onopen: ((e: Event) => void) | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  onclose: ((e: CloseEvent) => void) | null = null
  onerror: ((e: Event) => void) | null = null
  send(data: string) { this.sent.push(JSON.parse(data)) }
  close() { this.readyState = 3 }
  open() { this.readyState = 1; this.onopen?.({} as Event) }
  push(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent) }
}

function setup() {
  const sockets: FakeSocket[] = []
  const client = new RoomClient('wss://test/ws', () => { const s = new FakeSocket(); sockets.push(s); return s })
  const events: NetEvent[] = []
  client.on(e => events.push(e))
  return { client, sockets, events }
}

describe('RoomClient', () => {
  it('keeps Junior profiles offline and maps the other tiers', () => {
    expect(serverTier('under-9')).toBeNull()
    expect(serverTier(undefined)).toBeNull()
    expect(serverTier('9-12')).toBe('youth')
    expect(serverTier('13+')).toBe('standard')
  })

  it('normalizes room codes', () => {
    expect(normalizeRoomCode(' ab-c12 3x ')).toBe('ABC123')
  })

  it('joins a public age-tier lobby through matchmaking on Play', () => {
    const { client, sockets, events } = setup()
    client.playOnline('Zay', 'youth')
    sockets[0].open()
    expect(sockets[0].sent[0]).toMatchObject({ type: 'matchmaking.play', username: 'Zay', ageTier: 'youth' })
    sockets[0].push({ type: 'room.joined', roomCode: 'ABC123', playerId: 'p1', lobbyType: 'public', lobbyStatus: 'waiting-for-players', maxPlayers: 16, players: [{ id: 'p1', username: 'Zay', ageTier: 'youth', outfit: { color: '#168bdf' }, revision: 0 }] })
    expect(client.status).toBe('in-room')
    expect(events.at(-1)).toMatchObject({ type: 'room', lobbyType: 'public', lobbyStatus: 'waiting-for-players', maxPlayers: 16 })
  })

  it('creates a room once connected and tracks players, chat, and leaving', () => {
    const { client, sockets, events } = setup()
    client.createRoom('Zay', 'standard')
    expect(client.status).toBe('connecting')
    sockets[0].open()
    expect(sockets[0].sent[0]).toMatchObject({ type: 'room.create', username: 'Zay', ageTier: 'standard' })
    sockets[0].push({ type: 'room.joined', roomCode: 'ABC123', playerId: 'p1', players: [{ id: 'p1', username: 'Zay', outfit: { color: '#168bdf' }, revision: 0 }] })
    expect(client.status).toBe('in-room')
    expect(client.roomCode).toBe('ABC123')
    sockets[0].push({ type: 'player.joined', player: { id: 'p2', username: 'Nunu', outfit: { color: '#12a6a2' }, revision: 0 } })
    expect(client.players.size).toBe(2)
    sockets[0].push({ type: 'chat.quick', playerId: 'p2', id: 'hello' })
    expect(events.at(-1)).toEqual({ type: 'chat', playerId: 'p2', id: 'hello' })
    expect(client.nameOf('p2')).toBe('Nunu')
    client.quickChat('thanks')
    expect(sockets[0].sent.at(-1)).toEqual({ type: 'chat.quick', id: 'thanks' })
    sockets[0].push({ type: 'player.left', playerId: 'p2' })
    expect(client.players.size).toBe(1)
    client.leave()
    expect(sockets[0].sent.at(-1)).toEqual({ type: 'room.leave' })
    expect(client.status).toBe('idle')
  })

  it('reports join errors and resets so the player can retry', () => {
    const { client, sockets, events } = setup()
    client.joinRoom('zzz999', 'Nunu', 'youth')
    sockets[0].open()
    expect(sockets[0].sent[0]).toMatchObject({ type: 'room.join', roomCode: 'ZZZ999', ageTier: 'youth' })
    sockets[0].push({ type: 'error', code: 'ROOM_NOT_FOUND' })
    expect(events).toContainEqual({ type: 'error', code: 'ROOM_NOT_FOUND' })
    expect(client.status).toBe('idle')
    client.createRoom('Nunu', 'youth')
    expect(sockets).toHaveLength(2)
  })

  it('reports a lost connection', () => {
    const { client, sockets, events } = setup()
    client.createRoom('Zay', 'standard')
    sockets[0].onclose?.({} as CloseEvent)
    expect(client.status).toBe('closed')
    expect(events).toContainEqual({ type: 'error', code: 'CONNECTION_LOST' })
  })
})
