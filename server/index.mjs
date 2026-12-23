import { createServer } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'

const PORT = Number(process.env.PORT ?? 10000)
const HOST = process.env.HOST ?? '0.0.0.0'
const WS_PATH = process.env.WS_PATH ?? '/ws'
const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 500)
const MAX_PLAYERS_PER_ROOM = Number(process.env.MAX_PLAYERS_PER_ROOM ?? 16)
const MAX_MESSAGE_BYTES = 8 * 1024
const CLIENT_MESSAGES_PER_SECOND = 30
const HEARTBEAT_MS = 25_000
const QUICK_CHAT = new Set([
  'hello', 'good-game', 'follow-me', 'over-here', 'thanks', 'yes', 'no', 'help', 'nice-work', 'bye',
])
const EMOTES = new Set(['wave', 'happy', 'laugh', 'clap', 'dance', 'thumbs-up', 'heart'])
const AGE_TIERS = new Set(['youth', 'standard'])
const rooms = new Map()

function send(ws, type, payload = {}) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...payload }))
}

function safeString(value, max = 24) {
  if (typeof value !== 'string') return ''
  return value.replace(/[<>\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
}

function validVector(value, limit = 10_000) {
  return value && typeof value === 'object' && ['x', 'y', 'z'].every(key =>
    Number.isFinite(value[key]) && Math.abs(value[key]) <= limit,
  )
}

function normalizedOutfit(value) {
  if (!value || typeof value !== 'object') return { body: 'default', color: '#7c5cff', accessory: 'none' }
  const color = typeof value.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.color) ? value.color : '#7c5cff'
  const allowed = (v, choices) => choices.includes(v) ? v : choices[0]
  return {
    body: allowed(value.body, ['default', 'round', 'block']),
    color,
    accessory: allowed(value.accessory, ['none', 'cap', 'visor', 'antenna']),
  }
}

function publicPlayer(player) {
  return {
    id: player.id,
    username: player.username,
    ageTier: player.ageTier,
    position: player.position,
    rotation: player.rotation,
    outfit: player.outfit,
    revision: player.revision,
  }
}

function snapshot(room) {
  return [...room.players.values()].map(publicPlayer)
}

function broadcast(room, type, payload, exceptId = undefined) {
  const data = JSON.stringify({ type, roomCode: room.code, ...payload })
  for (const player of room.players.values()) {
    if (player.id !== exceptId && player.ws.readyState === WebSocket.OPEN) player.ws.send(data)
  }
}

function removePlayer(ws) {
  const room = ws.room
  if (!room || !ws.playerId) return
  const player = room.players.get(ws.playerId)
  if (player?.ws === ws) {
    room.players.delete(ws.playerId)
    broadcast(room, 'player.left', { playerId: ws.playerId })
  }
  ws.room = undefined
  ws.playerId = undefined
  if (room.players.size === 0) rooms.delete(room.code)
}

function roomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(randomBytes(6), b => alphabet[b % alphabet.length]).join('')
}

function createRoom(ageTier, visibility = 'private') {
  if (rooms.size >= MAX_ROOMS) return null
  let code
  do { code = roomCode() } while (rooms.has(code))
  const room = { code, ageTier, visibility, players: new Map(), createdAt: Date.now() }
  rooms.set(code, room)
  return room
}

function findPublicLobby(ageTier) {
  return [...rooms.values()]
    .filter(room => room.visibility === 'public' && room.ageTier === ageTier && room.players.size < MAX_PLAYERS_PER_ROOM)
    .sort((a, b) => a.createdAt - b.createdAt)[0] ?? null
}

function fail(ws, code, message) {
  send(ws, 'error', { code, message })
}

function parseMessage(data) {
  let text
  try { text = typeof data === 'string' ? data : data.toString('utf8') } catch { return null }
  if (Buffer.byteLength(text, 'utf8') > MAX_MESSAGE_BYTES) return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch { return null }
}

const httpServer = createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url === '/health' || req.url === '/healthz')) {
    const body = JSON.stringify({ ok: true, service: 'roomrise-realtime', protocol: 'roomrise-ws-v1', rooms: rooms.size, publicLobbies: [...rooms.values()].filter(room => room.visibility === 'public').length })
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(body)
    return
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('not found')
})

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_MESSAGE_BYTES,
  perMessageDeflate: false,
})

httpServer.on('upgrade', (req, socket, head) => {
  let path
  try { path = new URL(req.url ?? '/', 'http://localhost').pathname } catch { path = '' }
  if (path !== WS_PATH) {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
    socket.destroy()
    return
  }
  // Configure an exact comma-separated allowlist for the production web origins.
  const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map(v => v.trim()).filter(Boolean)
  const origin = req.headers.origin
  if (allowedOrigins.length && (!origin || !allowedOrigins.includes(origin))) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    socket.destroy()
    return
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
})

wss.on('connection', ws => {
  ws.isAlive = true
  ws.messageTimes = []
  ws.on('pong', () => { ws.isAlive = true })

  send(ws, 'hello', {
    protocol: 'roomrise-ws-v1',
    heartbeatMs: HEARTBEAT_MS,
    limits: { maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM, maxMessageBytes: MAX_MESSAGE_BYTES },
    capabilities: ['rooms', 'pose-sync', 'avatar-outfit', 'quick-chat', 'emotes', 'reconnect'],
    notice: 'Prototype service: no persistent accounts or verified age claims. Do not use as a production service for minors.',
  })

  ws.on('message', raw => {
    const now = Date.now()
    ws.messageTimes = ws.messageTimes.filter(time => now - time < 1000)
    if (ws.messageTimes.length >= CLIENT_MESSAGES_PER_SECOND) {
      fail(ws, 'RATE_LIMIT', 'Too many messages; slow down.')
      return
    }
    ws.messageTimes.push(now)
    const message = parseMessage(raw)
    if (!message || typeof message.type !== 'string') {
      fail(ws, 'INVALID_MESSAGE', 'Message must be a small JSON object with a type.')
      return
    }

    if (message.type === 'matchmaking.play' || message.type === 'room.create' || message.type === 'room.join') {
      if (ws.room) { fail(ws, 'ALREADY_IN_ROOM', 'Leave the current room before joining another.'); return }
      const ageTier = message.ageTier
      // Under-9 mode is explicitly offline-safe and is never admitted to online rooms.
      if (ageTier === 'junior' || ageTier === 'under-9') {
        fail(ws, 'JUNIOR_OFFLINE_ONLY', 'Junior mode is offline-safe and cannot join online rooms.')
        return
      }
      if (!AGE_TIERS.has(ageTier)) {
        fail(ws, 'AGE_TIER_REQUIRED', 'Choose Youth or Standard. This prototype cannot verify age or identity.')
        return
      }
      let room
      if (message.type === 'matchmaking.play') {
        room = findPublicLobby(ageTier) ?? createRoom(ageTier, 'public')
        if (!room) { fail(ws, 'SERVER_FULL', 'Lobby capacity is temporarily full.'); return }
      } else if (message.type === 'room.create') {
        room = createRoom(ageTier, 'private')
        if (!room) { fail(ws, 'SERVER_FULL', 'Room capacity is temporarily full.'); return }
      } else {
        const code = safeString(message.roomCode, 8).toUpperCase()
        room = rooms.get(code)
        if (!room) { fail(ws, 'ROOM_NOT_FOUND', 'That room code is not active.'); return }
        if (room.ageTier !== ageTier) { fail(ws, 'AGE_TIER_MISMATCH', 'This lobby is reserved for a different age tier.'); return }
      }
      if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
        if (message.type === 'room.create') rooms.delete(room.code)
        fail(ws, 'ROOM_FULL', 'That room is full.')
        return
      }
      const id = randomUUID()
      const username = safeString(message.username, 20) || `Guest-${id.slice(0, 4)}`
      const player = {
        id,
        username,
        ageTier,
        ws,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        outfit: normalizedOutfit(message.outfit),
        revision: 0,
      }
      room.players.set(id, player)
      ws.room = room
      ws.playerId = id
      send(ws, 'room.joined', { roomCode: room.code, playerId: id, players: snapshot(room), lobbyType: room.visibility, lobbyStatus: room.players.size === 1 ? 'waiting-for-players' : 'players-present', maxPlayers: MAX_PLAYERS_PER_ROOM })
      broadcast(room, 'player.joined', { player: publicPlayer(player) }, id)
      return
    }

    if (message.type === 'room.leave') {
      if (!ws.room) { fail(ws, 'NOT_IN_ROOM', 'Join a room first.'); return }
      const code = ws.room.code
      removePlayer(ws)
      send(ws, 'room.left', { roomCode: code })
      return
    }

    const room = ws.room
    const player = room && ws.playerId ? room.players.get(ws.playerId) : undefined
    if (!room || !player || player.ws !== ws) {
      fail(ws, 'NOT_IN_ROOM', 'Join a room before sending this message.')
      return
    }

    if (message.type === 'player.pose') {
      if (!validVector(message.position, 1000) || !validVector(message.rotation, Math.PI * 1000)) {
        fail(ws, 'INVALID_POSE', 'Position and rotation must contain finite x/y/z values within bounds.')
        return
      }
      const revision = Number(message.revision)
      if (!Number.isSafeInteger(revision) || revision <= player.revision) return
      player.position = { x: message.position.x, y: message.position.y, z: message.position.z }
      player.rotation = { x: message.rotation.x, y: message.rotation.y, z: message.rotation.z }
      player.revision = revision
      broadcast(room, 'player.pose', {
        playerId: player.id,
        revision,
        position: player.position,
        rotation: player.rotation,
      }, player.id)
      return
    }

    if (message.type === 'player.outfit') {
      player.outfit = normalizedOutfit(message.outfit)
      broadcast(room, 'player.outfit', { playerId: player.id, outfit: player.outfit }, player.id)
      return
    }

    if (message.type === 'chat.quick') {
      if (player.ageTier !== 'youth' && player.ageTier !== 'standard') {
        fail(ws, 'CHAT_NOT_ALLOWED', 'Quick chat is unavailable for this tier.')
        return
      }
      const id = safeString(message.id, 32)
      if (!QUICK_CHAT.has(id)) { fail(ws, 'INVALID_QUICK_CHAT', 'Use an approved quick-chat phrase.'); return }
      broadcast(room, 'chat.quick', { playerId: player.id, id, at: Date.now() })
      return
    }

    if (message.type === 'player.emote') {
      const id = safeString(message.id, 32)
      if (!EMOTES.has(id)) { fail(ws, 'INVALID_EMOTE', 'Use an approved emote.'); return }
      broadcast(room, 'player.emote', { playerId: player.id, id, at: Date.now() })
      return
    }

    if (message.type === 'ping') {
      send(ws, 'pong', { clientTime: Number.isFinite(message.clientTime) ? message.clientTime : null, serverTime: now })
      return
    }

    fail(ws, 'UNKNOWN_MESSAGE', 'Unsupported message type.')
  })

  ws.on('close', () => removePlayer(ws))
  ws.on('error', () => removePlayer(ws))
})

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue }
    ws.isAlive = false
    ws.ping()
  }
}, HEARTBEAT_MS)
heartbeat.unref()

httpServer.listen(PORT, HOST, () => {
  console.log(`RoomRise realtime prototype listening on ${HOST}:${PORT}; WebSocket path ${WS_PATH}`)
})

function shutdown() {
  clearInterval(heartbeat)
  for (const ws of wss.clients) ws.close(1001, 'Server shutting down')
  httpServer.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 5_000).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
