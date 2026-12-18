export { PuzzleSession } from "./session.js";

function cors(resp) {
  resp.headers.set("Access-Control-Allow-Origin", "*");
  resp.headers.set("Access-Control-Allow-Headers", "Content-Type");
  resp.headers.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  return resp;
}

function sessionView(session, nickname) {
  const mySlot = session.slot_a_nickname === nickname ? "a" : "b";
  const partnerNickname = mySlot === "a" ? session.slot_b_nickname : session.slot_a_nickname;
  return {
    sessionId: session.id,
    imageId: session.image_id,
    mySlot,
    partnerNickname: partnerNickname || null,
    waiting: !session.slot_b_nickname,
    myProgress: mySlot === "a" ? session.slot_a_progress : session.slot_b_progress,
    myDone: !!(mySlot === "a" ? session.slot_a_done : session.slot_b_done),
    partnerDone: !!(mySlot === "a" ? session.slot_b_done : session.slot_a_done),
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));

    if (url.pathname === "/api/images" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, name, data_url, added_by, created_at FROM images ORDER BY id"
      ).all();
      return cors(Response.json(results));
    }

    if (url.pathname === "/api/images" && request.method === "POST") {
      const { name, dataUrl, nickname } = await request.json();
      if (!name || !dataUrl || !nickname) return cors(new Response("bad request", { status: 400 }));
      const result = await env.DB.prepare(
        "INSERT INTO images (name, data_url, added_by, created_at) VALUES (?, ?, ?, ?)"
      ).bind(name, dataUrl, nickname, Date.now()).run();
      return cors(Response.json({ id: result.meta.last_row_id }));
    }

    if (url.pathname === "/api/compendium" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        `SELECT compendium.id, compendium.nickname_a, compendium.nickname_b, compendium.completed_at,
                images.id as image_id, images.name, images.data_url
         FROM compendium JOIN images ON images.id = compendium.image_id
         ORDER BY compendium.completed_at DESC`
      ).all();
      return cors(Response.json(results));
    }

    if (url.pathname === "/api/pick" && request.method === "POST") {
      const { imageId, nickname } = await request.json();
      if (!imageId || !nickname) return cors(new Response("bad request", { status: 400 }));

      let session = await env.DB.prepare(
        "SELECT * FROM sessions WHERE image_id = ? AND (slot_a_nickname = ? OR slot_b_nickname = ?) ORDER BY id DESC LIMIT 1"
      ).bind(imageId, nickname, nickname).first();

      if (!session) {
        session = await env.DB.prepare(
          "SELECT * FROM sessions WHERE image_id = ? AND room_id IS NULL AND slot_b_nickname IS NULL AND slot_a_nickname != ? ORDER BY id LIMIT 1"
        ).bind(imageId, nickname).first();
        if (session) {
          await env.DB.prepare("UPDATE sessions SET slot_b_nickname = ? WHERE id = ?").bind(nickname, session.id).run();
          session = await env.DB.prepare("SELECT * FROM sessions WHERE id = ?").bind(session.id).first();
          const id = env.SESSION.idFromName(String(session.id));
          await env.SESSION.get(id).fetch("https://do/partner-joined", {
            method: "POST",
            body: JSON.stringify({ nickname }),
          });
        }
      }

      if (!session) {
        const result = await env.DB.prepare(
          "INSERT INTO sessions (image_id, slot_a_nickname, created_at) VALUES (?, ?, ?)"
        ).bind(imageId, nickname, Date.now()).run();
        session = await env.DB.prepare("SELECT * FROM sessions WHERE id = ?").bind(result.meta.last_row_id).first();
      }

      return cors(Response.json(sessionView(session, nickname)));
    }

    // Used by an external caller (healing-village's server) that already knows the exact pair of
    // nicknames and wants them matched into one session regardless of the public image gallery's
    // "same image" matching — identified by a caller-chosen roomId instead of image_id.
    if (url.pathname === "/api/cave-pick" && request.method === "POST") {
      const { roomId, imageId, nickname } = await request.json();
      if (!roomId || !imageId || !nickname) return cors(new Response("bad request", { status: 400 }));

      // Atomic upsert: two near-simultaneous cave-pick calls for the same roomId (the two players
      // joining at once) both race SELECT-then-INSERT, so without this they'd each create their
      // own session instead of landing in the same one. ON CONFLICT makes the "claim slot b"
      // step a single statement instead of separate check-then-write steps.
      await env.DB.prepare(
        `INSERT INTO sessions (image_id, slot_a_nickname, room_id, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(room_id) DO UPDATE SET slot_b_nickname = excluded.slot_a_nickname
         WHERE sessions.slot_b_nickname IS NULL AND sessions.slot_a_nickname != excluded.slot_a_nickname`
      ).bind(imageId, nickname, roomId, Date.now()).run();

      const session = await env.DB.prepare("SELECT * FROM sessions WHERE room_id = ?").bind(roomId).first();
      if (session.slot_a_nickname && session.slot_b_nickname) {
        const id = env.SESSION.idFromName(String(session.id));
        await env.SESSION.get(id).fetch("https://do/partner-joined", {
          method: "POST",
          body: JSON.stringify({ nickname: session.slot_a_nickname === nickname ? session.slot_b_nickname : session.slot_a_nickname }),
        });
      }

      return cors(Response.json(sessionView(session, nickname)));
    }

    if (url.pathname === "/api/ws") {
      const sessionId = url.searchParams.get("sessionId");
      const slot = url.searchParams.get("slot");
      if (!sessionId || (slot !== "a" && slot !== "b")) return new Response("bad request", { status: 400 });
      const id = env.SESSION.idFromName(String(sessionId));
      return env.SESSION.get(id).fetch(request);
    }

    return cors(new Response("not found", { status: 404 }));
  },
};
