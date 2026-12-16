import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(request, env) {
    // Check if the incoming request is trying to open a WebSocket
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket connection", { status: 426 });
    }

    // Route everyone to a single shared room named "main-lobby"
    const id = env.GAME_ROOM.idFromName("main-lobby");
    const room = env.GAME_ROOM.get(id);

    return room.fetch(request);
  },
};

export class GameRoom extends DurableObject {
  async fetch(request) {
    const webSocketPair = new WebSocketPair();
    const [client, server] = Object.values(webSocketPair);

    // Accept the socket with hibernation enabled
    this.ctx.acceptWebSocket(server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  // Runs automatically when any connected client sends a message
  async webSocketMessage(ws, message) {
    for (const client of this.ctx.getWebSockets()) {
      // Send the message to everyone else in the room
      if (client !== ws) {
        client.send(message);
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    ws.close(code, reason);
  }
}
