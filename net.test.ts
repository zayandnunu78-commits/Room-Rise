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

async function flush(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  await new Promise<void>(resolve => setTimeout(resolve, 0))
}

function setup() {
  const sockets: FakeSocket[] = []
  const fetcher = async () => Response.json({ roomCode: 'ABC123', tier: 'youth' }, { status: 201 })
  const client = new RoomClient('wss://test/ws', url => { const s = new FakeSocket(); sockets.push(s); expect(url).toContain('roomCode=ABC123'); return s }, async () => 'signed-access-token', fetcher)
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

  it('normalizes room codes', () => { expect(normalizeRoomCode(' ab-c12 3x ')).toBe('ABC123') })

  it('creates a room through HTTP and authenticates the WebSocket before joining', async () => {
    const { client, sockets, events } = setup()
    client.playOnline('Zay', 'youth')
    await flush()
    expect(client.status).toBe('connecting')
    sockets[0].open()
    expect(sockets[0].sent[0]).toEqual({ type: 'auth', token: 'signed-access-token' })
    sockets[0].push({ type: 'room.joined', roomCode: 'ABC123', playerId: 'p1', players: [{ id: 'p1', username: 'Player-abc123', ageTier: 'youth', outfit: { color: '#168bdf' }, revision: 0 }] })
    expect(client.status).toBe('in-room')
    expect(events).toContainEqual(expect.objectContaining({ type: 'room', lobbyType: 'private', maxPlayers: 12 }))
  })

  it('tracks two players, quick chat, emotes, pose messages, and leaving', async () => {
    const { client, sockets, events } = setup()
    client.createRoom('Zay', 'standard'); await flush(); sockets[0].open()
    sockets[0].push({ type: 'room.joined', roomCode: 'ABC123', playerId: 'p1', players: [{ id: 'p1', username: 'Zay', ageTier: 'youth', outfit: { color: '#168bdf' }, revision: 0 }] })
    sockets[0].push({ type: 'player.joined', player: { id: 'p2', username: 'Nunu', ageTier: 'youth', outfit: { color: '#12a6a2' }, revision: 0 } })
    expect(client.players.size).toBe(2)
    sockets[0].push({ type: 'chat.quick', playerId: 'p2', id: 'hello' })
    expect(events.at(-1)).toEqual({ type: 'chat', playerId: 'p2', id: 'hello' })
    client.quickChat('thanks'); client.emote('wave'); client.pose({ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })
    expect(sockets[0].sent.slice(-3)).toEqual([
      { type: 'chat.quick', id: 'thanks' },
      { type: 'player.emote', id: 'wave' },
      { type: 'player.pose', position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 1, z: 0 }, revision: 1 },
    ].slice(-3))
    sockets[0].push({ type: 'player.left', playerId: 'p2' }); expect(client.players.size).toBe(1)
    client.leave(); expect(client.status).toBe('idle')
  })

  it('joins an existing room with the token and rejects missing authentication locally', async () => {
    const { client, sockets } = setup()
    client.joinRoom('ABC123', 'Nunu', 'youth'); await flush(); sockets[0].open()
    expect(sockets[0].sent[0]).toEqual({ type: 'auth', token: 'signed-access-token' })
    const unauthenticated = new RoomClient('wss://test/ws', () => new FakeSocket())
    unauthenticated.joinRoom('ABC123', 'Nunu', 'youth'); await flush()
    expect(unauthenticated.status).toBe('closed')
  })

  it('reports a lost connection and enters reconnecting only after an established room', async () => {
    const { client, sockets, events } = setup()
    client.createRoom('Zay', 'standard'); await flush(); sockets[0].open()
    sockets[0].push({ type: 'room.joined', roomCode: 'ABC123', playerId: 'p1', players: [] })
    sockets[0].onclose?.({} as CloseEvent)
    expect(client.status).toBe('reconnecting')
    expect(events).toContainEqual({ type: 'status', status: 'reconnecting' })
  })
})
