import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import cors from "cors";
import Database from "better-sqlite3";

const app = express();
app.use(cors());
app.use(express.json());
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });

const db = new Database("data.db");
// One row per house (not per player), so a player can own several. Older single-house-per-
// nickname DBs get migrated below by copying their one row each into the new table.
const hasOldSchema = db
  .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='houses' AND sql LIKE '%nickname TEXT PRIMARY KEY%'")
  .get();
if (hasOldSchema) db.exec("ALTER TABLE houses RENAME TO houses_old");

db.exec(`
  CREATE TABLE IF NOT EXISTS houses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nickname TEXT NOT NULL,
    items TEXT NOT NULL DEFAULT '[]',
    x REAL NOT NULL,
    z REAL NOT NULL,
    rotY REAL NOT NULL DEFAULT 0,
    style TEXT NOT NULL DEFAULT 'base',
    wall_colors TEXT NOT NULL DEFAULT '{}',
    floor_colors TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  )
`);
const existingColumns = db.prepare("PRAGMA table_info(houses)").all().map((c) => c.name);
if (!existingColumns.includes("style")) db.exec("ALTER TABLE houses ADD COLUMN style TEXT NOT NULL DEFAULT 'base'");
// Each wall and each room's floor can now be colored independently (previously one wallpaper/
// floor-style value applied to all walls / both rooms at once) — stored as small JSON maps rather
// than new columns per surface, since the client is the single place that knows the full surface
// list (wall ids, room ids) and can keep this in sync with its own constants.
if (!existingColumns.includes("wall_colors")) db.exec("ALTER TABLE houses ADD COLUMN wall_colors TEXT NOT NULL DEFAULT '{}'");
if (!existingColumns.includes("floor_colors")) db.exec("ALTER TABLE houses ADD COLUMN floor_colors TEXT NOT NULL DEFAULT '{}'");

if (hasOldSchema) {
  const old = db.prepare("SELECT * FROM houses_old WHERE x IS NOT NULL").all();
  const insert = db.prepare(
    "INSERT INTO houses (nickname, items, x, z, rotY, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
  );
  for (const h of old) insert.run(h.nickname, h.items, h.x, h.z, h.rotY ?? 0, h.updated_at);
  db.exec("DROP TABLE houses_old");
}

// Keep in sync with HOUSE_STYLES in client/src/Scene.jsx.
const VALID_STYLES = ["base", "red", "green", "mustard", "lavender", "charcoal"];

// Footprint half-diagonal is ~7m, so two houses 10m apart (centre to centre) could still overlap
// depending on rotation — padded out so there's always real clearance between any two houses.
const MIN_HOUSE_DISTANCE = 16;

// houseExterior.glb's pivot isn't centred in its own footprint (measured once from the model, at
// client/src/Scene.jsx's HOUSE_SCALE): the true footprint centre is this offset from the pivot,
// rotated by the house's rotY. Distance-apart checks must use this centre, not the raw (x, z)
// pivot — two houses whose *pivots* are MIN_HOUSE_DISTANCE apart can still have overlapping
// footprints if their rotations point the pivot-to-centre offset toward each other.
const PIVOT_TO_CENTER = { x: -3.9682920966150284, z: -0.17340199470520027 };
function trueCenter(x, z, rotY) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return {
    x: x + PIVOT_TO_CENTER.x * cos - PIVOT_TO_CENTER.z * sin,
    z: z + PIVOT_TO_CENTER.x * sin + PIVOT_TO_CENTER.z * cos,
  };
}

// Keep in sync with WALL_COLOR_PALETTE / FLOOR_COLOR_PALETTE / WALL_SURFACES / FLOOR_SURFACES in
// client/src/House.jsx.
const VALID_WALL_COLOR_IDS = ["cream", "sage", "blush", "slate", "charcoal"];
const VALID_FLOOR_COLOR_IDS = ["oak", "walnut", "ash", "birch", "tile", "slateTile"];
const VALID_WALL_SURFACES = ["N", "S", "W", "E", "divider"];
const VALID_FLOOR_SURFACES = ["main", "side"];
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// Merges whatever valid per-surface colors the client sent into the existing map, leaving any
// surface it didn't mention (or sent something invalid for) untouched.
function mergeColorMap(existingJson, incoming, surfaceIds, validColorIds) {
  const current = JSON.parse(existingJson || "{}");
  if (incoming && typeof incoming === "object") {
    for (const id of surfaceIds) {
      const v = incoming[id];
      if (typeof v === "string" && (validColorIds.includes(v) || HEX_COLOR.test(v))) current[id] = v;
    }
  }
  return current;
}

app.get("/house/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM houses WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "not found" });
  res.json({
    items: JSON.parse(row.items),
    nickname: row.nickname,
    x: row.x,
    z: row.z,
    rotY: row.rotY,
    style: row.style,
    wallColors: JSON.parse(row.wall_colors || "{}"),
    floorColors: JSON.parse(row.floor_colors || "{}"),
  });
});

app.post("/house/:id", (req, res) => {
  const existing = db.prepare("SELECT wall_colors, floor_colors FROM houses WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "not found" });
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const wallColors = mergeColorMap(existing.wall_colors, req.body.wallColors, VALID_WALL_SURFACES, VALID_WALL_COLOR_IDS);
  const floorColors = mergeColorMap(existing.floor_colors, req.body.floorColors, VALID_FLOOR_SURFACES, VALID_FLOOR_COLOR_IDS);
  db
    .prepare("UPDATE houses SET items = ?, wall_colors = ?, floor_colors = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(items), JSON.stringify(wallColors), JSON.stringify(floorColors), Date.now(), req.params.id);
  res.json({ ok: true });
});

app.get("/houses", (req, res) => {
  const rows = db.prepare("SELECT id, nickname, x, z, rotY, style FROM houses").all();
  res.json({ houses: rows });
});

const players = {};

// --- cave events: treasure chest, mining nodes, co-op plates (all in-memory, same durability as
// player positions — a restart just resets cooldowns/claims, no persistence needed for these) ---

// Reuses the existing floor-furniture catalog (ITEM_TYPES in client/src/House.jsx) instead of
// inventing new item types/3D assets just for cave loot — the reward is framed as a themed find
// ("동굴 보물"/"수정") in the client's toast, but mechanically it's just one of these.
const CAVE_REWARD_POOL = ["sofa", "bed", "table", "shelf", "plant", "lamp"];
const todayKey = () => new Date().toISOString().slice(0, 10);

function grantCaveReward(nickname) {
  const itemType = CAVE_REWARD_POOL[Math.floor(Math.random() * CAVE_REWARD_POOL.length)];
  const house = db.prepare("SELECT id, items FROM houses WHERE nickname = ? ORDER BY id LIMIT 1").get(nickname);
  if (!house) return { itemType, stored: false };
  const items = JSON.parse(house.items);
  items.push({ id: `cave-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind: "floor", type: itemType, x: 0, z: 0, rotY: 0 });
  db.prepare("UPDATE houses SET items = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(items), Date.now(), house.id);
  return { itemType, stored: true, houseId: house.id };
}

const chestClaims = {}; // `${chestId}:${date}` -> true, resets daily per chest (reward goes to the pair, not an individual)
const mineNodeReadyAt = {}; // nodeId -> timestamp; shared across all players (a resource node, not per-player)
const MINE_COOLDOWN_MS = 5 * 60 * 1000;
const GATE_OPEN_MS = 60 * 1000; // how long the ward stays open before auto-closing
const COOP_COOLDOWN_MS = GATE_OPEN_MS; // re-triggerable again right as it closes, not a long wait on top
let coopReadyAt = 0; // global — only one co-op payout can happen at a time, server-side, regardless of how many clients fire the event

// --- chest -> jigsaw puzzle gate: opening a chest no longer pays out directly. It instead starts
// (or resumes) a 2-player jigsaw puzzle hosted on the separately-deployed jigsaw-puzzle Worker,
// paired to whichever two nicknames most recently worked the cave's co-op button together. The
// chest only actually grants its reward once that puzzle session reports back solved.
const PUZZLE_API = process.env.PUZZLE_API_BASE || "https://jigsaw-puzzle-api.kimjiwoo8684.workers.dev";
const caveParties = {}; // caveId -> { nicknames: [a, b], ts } — set by the co-op button, read by the chest
const puzzleRooms = {}; // chestId -> { roomId, imageId, nicknames }, cleared once solved

async function pickRandomPuzzleImage() {
  const res = await fetch(`${PUZZLE_API}/api/images`);
  const images = await res.json();
  if (!images.length) return null;
  return images[Math.floor(Math.random() * images.length)].id;
}

io.on("connection", (socket) => {
  socket.on("join", ({ nickname, appearance }) => {
    players[socket.id] = { id: socket.id, nickname, appearance, x: 0, y: 0, z: 0, rotY: 0 };
    socket.emit("players", players);
    socket.broadcast.emit("player-joined", players[socket.id]);

    const houses = db.prepare("SELECT id, nickname, x, z, rotY, style FROM houses").all();
    socket.emit("houses", houses);
  });

  socket.on("move", ({ x, y, z, rotY }) => {
    const player = players[socket.id];
    if (!player) return;
    player.x = x;
    player.y = y;
    player.z = z;
    player.rotY = rotY;
    socket.broadcast.emit("player-moved", player);
  });

  // Always creates a new house — a player can own as many as they like, each a separate row.
  socket.on("house:place", ({ x, z, rotY, style }) => {
    const player = players[socket.id];
    if (!player) return;
    if (typeof x !== "number" || typeof z !== "number") return;
    const safeStyle = VALID_STYLES.includes(style) ? style : "base";

    const newCenter = trueCenter(x, z, rotY ?? 0);
    const existingHouses = db.prepare("SELECT x, z, rotY FROM houses").all();
    const tooClose = existingHouses.some((h) => {
      const c = trueCenter(h.x, h.z, h.rotY);
      return Math.hypot(c.x - newCenter.x, c.z - newCenter.z) < MIN_HOUSE_DISTANCE;
    });
    if (tooClose) {
      socket.emit("house:place-rejected", { reason: "too-close" });
      return;
    }

    const result = db
      .prepare("INSERT INTO houses (nickname, items, x, z, rotY, style, updated_at) VALUES (?, '[]', ?, ?, ?, ?, ?)")
      .run(player.nickname, x, z, rotY ?? 0, safeStyle, Date.now());

    io.emit("house:placed", { id: result.lastInsertRowid, nickname: player.nickname, x, z, rotY: rotY ?? 0, style: safeStyle });
  });

  socket.on("house:delete", ({ id }) => {
    const player = players[socket.id];
    if (!player) return;
    const house = db.prepare("SELECT nickname FROM houses WHERE id = ?").get(id);
    if (!house || house.nickname !== player.nickname) return; // only the owner can delete it
    db.prepare("DELETE FROM houses WHERE id = ?").run(id);
    io.emit("house:removed", { id });
  });

  socket.on("chat", (payload) => {
    const player = players[socket.id];
    if (!player) return;
    // Accepts either a plain string or { text, cave } — cave flags that the sender was standing
    // inside a cave when they sent it, purely so other clients can render an "echo" style on it.
    const text = typeof payload === "string" ? payload : payload?.text;
    const cave = typeof payload === "object" && !!payload?.cave;
    if (!text) return;
    io.emit("chat", { id: socket.id, nickname: player.nickname, text, cave });
  });

  socket.on("cave:open-chest", async ({ chestId }) => {
    const player = players[socket.id];
    if (!player || !chestId) return;
    const key = `${chestId}:${todayKey()}`;
    console.log(`[chest] ${player.nickname} clicked ${chestId}`);
    if (chestClaims[key]) {
      console.log(`[chest] already claimed today (${key})`);
      socket.emit("cave:reward", { chestId, already: true });
      return;
    }

    let room = puzzleRooms[chestId];
    if (!room) {
      const caveId = chestId.replace(/-chest$/, "");
      // TEMP (testing only — revert to the commented check below once done): skip requiring the
      // co-op button party, just pair the chest-clicker with any other currently connected player.
      const onlineNicknames = [...new Set(Object.values(players).map((p) => p.nickname))];
      const party = caveParties[caveId] ?? (onlineNicknames.length >= 2 ? { nicknames: onlineNicknames.slice(0, 2) } : null);
      // const party = caveParties[caveId];
      console.log(`[chest] onlineNicknames=${JSON.stringify(onlineNicknames)} party=${JSON.stringify(party)}`);
      if (!party) {
        socket.emit("cave:puzzle-need-party", { chestId });
        return;
      }
      try {
        const imageId = await pickRandomPuzzleImage();
        console.log(`[chest] picked imageId=${imageId}`);
        if (!imageId) {
          socket.emit("cave:puzzle-need-party", { chestId, noImages: true });
          return;
        }
        room = { roomId: `${chestId}-${Date.now()}`, imageId, nicknames: party.nicknames };
        puzzleRooms[chestId] = room;
      } catch (err) {
        console.error("[chest] pickRandomPuzzleImage failed:", err);
        return;
      }
    }
    console.log(`[chest] room=${JSON.stringify(room)}`);

    for (const nickname of room.nicknames) {
      const targetId = Object.keys(players).find((id) => players[id].nickname === nickname);
      if (targetId) io.to(targetId).emit("cave:puzzle-start", { chestId, roomId: room.roomId, imageId: room.imageId });
    }
  });

  // Fired by a client's embedded puzzle iframe once it sees the DO's "both-solved" broadcast —
  // both of the pair's clients fire this, chestClaims[key] dedupes so the reward only lands once.
  socket.on("cave:puzzle-solved", ({ chestId }) => {
    const room = puzzleRooms[chestId];
    if (!room) return;
    const key = `${chestId}:${todayKey()}`;
    if (chestClaims[key]) return;
    chestClaims[key] = true;
    delete puzzleRooms[chestId];
    for (const nickname of room.nicknames) {
      const result = grantCaveReward(nickname);
      const targetId = Object.keys(players).find((id) => players[id].nickname === nickname);
      if (targetId) io.to(targetId).emit("cave:reward", { chestId, ...result });
    }
    io.emit("chat", {
      id: "system",
      nickname: "동굴",
      text: `${room.nicknames[0]}님과 ${room.nicknames[1]}님이 퍼즐을 완성하고 보물을 발견했습니다!`,
    });
  });

  socket.on("cave:mine", ({ nodeId }) => {
    const player = players[socket.id];
    if (!player || !nodeId) return;
    const now = Date.now();
    if (mineNodeReadyAt[nodeId] && mineNodeReadyAt[nodeId] > now) {
      socket.emit("cave:reward", { nodeId, already: true, readyAt: mineNodeReadyAt[nodeId] });
      return;
    }
    mineNodeReadyAt[nodeId] = now + MINE_COOLDOWN_MS;
    io.emit("cave:node-depleted", { nodeId, readyAt: mineNodeReadyAt[nodeId] });
    socket.emit("cave:reward", { nodeId, ...grantCaveReward(player.nickname) });
  });

  // Fired by whichever client's local check first notices both plates are occupied by two
  // different players — harmless if both clients fire it near-simultaneously, since only the
  // first to arrive here is before coopReadyAt and actually pays out.
  socket.on("cave:coop", ({ nicknames, gateId }) => {
    const player = players[socket.id];
    if (!player || !Array.isArray(nicknames) || nicknames.length !== 2) return;
    const [a, b] = nicknames;
    if (!a || !b || a === b) return;
    const now = Date.now();
    if (coopReadyAt > now) return;
    coopReadyAt = now + COOP_COOLDOWN_MS;
    if (gateId) caveParties[gateId.replace(/-gate$/, "")] = { nicknames: [a, b], ts: now };
    for (const nickname of [a, b]) {
      const result = grantCaveReward(nickname);
      const targetId = Object.keys(players).find((id) => players[id].nickname === nickname);
      if (targetId) io.to(targetId).emit("cave:reward", { coop: true, ...result });
    }
    if (gateId) io.emit("cave:gate-open", { gateId, closesAt: now + GATE_OPEN_MS });
    io.emit("chat", { id: "system", nickname: "동굴", text: `${a}님과 ${b}님이 협동 장치를 작동시켜 결계를 열었습니다! (1분간 유지)` });
    io.emit("cave:coop-result", { readyAt: coopReadyAt });
  });

  socket.on("disconnect", () => {
    delete players[socket.id];
    io.emit("player-left", socket.id);
  });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => console.log(`server listening on ${PORT}`));
