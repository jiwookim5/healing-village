// One Durable Object instance per puzzle session (addressed by session id). Holds the live
// WebSocket for each connected slot in memory; all persistent state (progress dumps, done
// flags, compendium) lives in D1 so it survives restarts/evictions.
export class PuzzleSession {
  constructor(state, env) {
    this.env = env;
    this.sockets = {};
    this.sessionId = null;
  }

  otherSlot(slot) {
    return slot === "a" ? "b" : "a";
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/partner-joined") {
      const { nickname } = await request.json();
      this.sockets.a?.send(JSON.stringify({ type: "partner-joined", nickname }));
      return new Response("ok");
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }

    const sessionId = url.searchParams.get("sessionId");
    const slot = url.searchParams.get("slot");
    this.sessionId = sessionId;

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.sockets[slot] = server;

    server.addEventListener("message", (event) => this.onMessage(slot, event.data));
    server.addEventListener("close", () => {
      if (this.sockets[slot] === server) delete this.sockets[slot];
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async onMessage(slot, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === "move") {
      const column = slot === "a" ? "slot_a_progress" : "slot_b_progress";
      await this.env.DB.prepare(`UPDATE sessions SET ${column} = ? WHERE id = ?`)
        .bind(JSON.stringify(msg.dump), this.sessionId)
        .run();
      this.sockets[this.otherSlot(slot)]?.send(JSON.stringify({ type: "progress", dump: msg.dump }));
      return;
    }

    if (msg.type === "solved") {
      const column = slot === "a" ? "slot_a_done" : "slot_b_done";
      await this.env.DB.prepare(`UPDATE sessions SET ${column} = 1 WHERE id = ?`).bind(this.sessionId).run();
      const session = await this.env.DB.prepare("SELECT * FROM sessions WHERE id = ?").bind(this.sessionId).first();
      this.sockets[this.otherSlot(slot)]?.send(JSON.stringify({ type: "partner-solved" }));

      if (session.slot_a_done && session.slot_b_done) {
        await this.env.DB.prepare(
          "INSERT INTO compendium (image_id, nickname_a, nickname_b, completed_at) VALUES (?, ?, ?, ?)"
        ).bind(session.image_id, session.slot_a_nickname, session.slot_b_nickname, Date.now()).run();
        for (const sock of Object.values(this.sockets)) sock.send(JSON.stringify({ type: "both-solved" }));
      }
      return;
    }

    if (msg.type === "get-partner-progress") {
      const session = await this.env.DB.prepare("SELECT * FROM sessions WHERE id = ?").bind(this.sessionId).first();
      const other = this.otherSlot(slot);
      const dump = other === "a" ? session.slot_a_progress : session.slot_b_progress;
      this.sockets[slot]?.send(JSON.stringify({ type: "partner-progress", dump: dump ? JSON.parse(dump) : null }));
    }
  }
}
