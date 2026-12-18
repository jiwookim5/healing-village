import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import cors from "cors";
import Database from "better-sqlite3";

const app = express();
app.use(cors());
app.use(express.json({ limit: "15mb" })); // images come in as base64 data URLs
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" }, maxHttpBufferSize: 15 * 1024 * 1024 });

const db = new Database("data.db");
db.exec(`
  CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    data_url TEXT NOT NULL,
    added_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- A session is one image being split between exactly two people. slot_b stays NULL (waiting)
  -- until a second, different nickname picks the same image. Once both slots are filled they're
  -- locked in for good — see PROGRESS notes: if a partner disconnects, nobody else can take their
  -- slot, the session just waits for that exact nickname to come back.
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    image_id INTEGER NOT NULL,
    slot_a_nickname TEXT NOT NULL,
    slot_b_nickname TEXT,
    slot_a_progress TEXT,
    slot_b_progress TEXT,
    slot_a_done INTEGER NOT NULL DEFAULT 0,
    slot_b_done INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- One row per completed pair — the same image can appear many times here, once per distinct
  -- pair who finished it (see PROGRESS notes: re-solving an image is allowed and tracked
  -- separately each time, not deduplicated per image).
  CREATE TABLE IF NOT EXISTS compendium (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    image_id INTEGER NOT NULL,
    nickname_a TEXT NOT NULL,
    nickname_b TEXT NOT NULL,
    completed_at INTEGER NOT NULL
  );
`);

function listImages() {
  return db.prepare("SELECT id, name, data_url, added_by, created_at FROM images ORDER BY id").all();
}

function sessionRoom(id) {
  return `puzzle-session-${id}`;
}

// Which slot (if any) a nickname already occupies in a session row.
function slotFor(session, nickname) {
  if (session.slot_a_nickname === nickname) return "a";
  if (session.slot_b_nickname === nickname) return "b";
  return null;
}

function sessionView(session, nickname) {
  const mySlot = slotFor(session, nickname);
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

io.on("connection", (socket) => {
  socket.on("puzzle:list-images", () => {
    socket.emit("puzzle:images", listImages());
  });

  socket.on("puzzle:add-image", ({ name, dataUrl, nickname }) => {
    if (!name || !dataUrl || !nickname) return;
    const result = db
      .prepare("INSERT INTO images (name, data_url, added_by, created_at) VALUES (?, ?, ?, ?)")
      .run(name, dataUrl, nickname, Date.now());
    io.emit("puzzle:images", listImages());
    socket.emit("puzzle:image-added", { id: result.lastInsertRowid });
  });

  socket.on("puzzle:get-compendium", () => {
    const rows = db
      .prepare(
        `SELECT compendium.id, compendium.nickname_a, compendium.nickname_b, compendium.completed_at,
                images.id as image_id, images.name, images.data_url
         FROM compendium JOIN images ON images.id = compendium.image_id
         ORDER BY compendium.completed_at DESC`
      )
      .all();
    socket.emit("puzzle:compendium", rows);
  });

  // Resumes an existing session for this (image, nickname) pair if one exists; otherwise joins
  // an open (slot_b empty) session someone else started for this image; otherwise starts a new
  // one, waiting for a partner. Either way, the caller joins this session's room so they get
  // live puzzle:progress broadcasts even before they open the "watch partner" view.
  socket.on("puzzle:pick", ({ imageId, nickname }) => {
    if (!imageId || !nickname) return;

    let session = db
      .prepare(
        "SELECT * FROM sessions WHERE image_id = ? AND (slot_a_nickname = ? OR slot_b_nickname = ?) ORDER BY id DESC LIMIT 1"
      )
      .get(imageId, nickname, nickname);

    if (!session) {
      session = db
        .prepare("SELECT * FROM sessions WHERE image_id = ? AND slot_b_nickname IS NULL AND slot_a_nickname != ? ORDER BY id LIMIT 1")
        .get(imageId, nickname);
      if (session) {
        db.prepare("UPDATE sessions SET slot_b_nickname = ? WHERE id = ?").run(nickname, session.id);
        session = db.prepare("SELECT * FROM sessions WHERE id = ?").get(session.id);
      }
    }

    if (!session) {
      const result = db
        .prepare("INSERT INTO sessions (image_id, slot_a_nickname, created_at) VALUES (?, ?, ?)")
        .run(imageId, nickname, Date.now());
      session = db.prepare("SELECT * FROM sessions WHERE id = ?").get(result.lastInsertRowid);
    }

    socket.data.nickname = nickname;
    socket.join(sessionRoom(session.id));
    socket.emit("puzzle:session", sessionView(session, nickname));
    // let a partner who's already watching (or who just got un-waited) know the slot filled in
    socket.to(sessionRoom(session.id)).emit("puzzle:partner-joined", { nickname });
  });

  // Every piece connect/drag calls this (debounced client-side) — persists the dump and relays
  // it live to anyone else in the room (the partner's own board doesn't need it, since they only
  // ever edit their own slot, but the "watch partner" view does).
  socket.on("puzzle:move", ({ sessionId, slot, dump }) => {
    if (!sessionId || (slot !== "a" && slot !== "b")) return;
    const column = slot === "a" ? "slot_a_progress" : "slot_b_progress";
    db.prepare(`UPDATE sessions SET ${column} = ? WHERE id = ?`).run(JSON.stringify(dump), sessionId);
    socket.to(sessionRoom(sessionId)).emit("puzzle:progress", { slot, dump });
  });

  socket.on("puzzle:solved", ({ sessionId, slot }) => {
    if (!sessionId || (slot !== "a" && slot !== "b")) return;
    const column = slot === "a" ? "slot_a_done" : "slot_b_done";
    db.prepare(`UPDATE sessions SET ${column} = 1 WHERE id = ?`).run(sessionId);
    const session = db.prepare("SELECT * FROM sessions WHERE id = ?").get(sessionId);
    io.to(sessionRoom(sessionId)).emit("puzzle:partner-solved", { slot });

    if (session.slot_a_done && session.slot_b_done) {
      db.prepare(
        "INSERT INTO compendium (image_id, nickname_a, nickname_b, completed_at) VALUES (?, ?, ?, ?)"
      ).run(session.image_id, session.slot_a_nickname, session.slot_b_nickname, Date.now());
      io.to(sessionRoom(sessionId)).emit("puzzle:both-solved");
      io.emit("puzzle:compendium-updated");
    }
  });

  // One-shot fetch for the "친구 퍼즐 보기" button — the live puzzle:progress broadcasts above
  // keep it updated after this while the viewer stays on the room.
  socket.on("puzzle:get-partner-progress", ({ sessionId, nickname }) => {
    const session = db.prepare("SELECT * FROM sessions WHERE id = ?").get(sessionId);
    if (!session) return;
    const mySlot = slotFor(session, nickname);
    const partnerProgress = mySlot === "a" ? session.slot_b_progress : session.slot_a_progress;
    socket.emit("puzzle:partner-progress", { dump: partnerProgress ? JSON.parse(partnerProgress) : null });
  });
});

const PORT = process.env.PORT || 4001;
httpServer.listen(PORT, () => console.log(`jigsaw-puzzle server listening on ${PORT}`));
