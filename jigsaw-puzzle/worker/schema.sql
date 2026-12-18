CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  data_url TEXT NOT NULL,
  added_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- A session is one image being split between exactly two people. slot_b stays NULL (waiting)
-- until a second, different nickname picks the same image. Once both slots are filled they're
-- locked in for good — if a partner disconnects, nobody else can take their slot, the session
-- just waits for that exact nickname to come back.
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
-- pair who finished it (re-solving an image is allowed and tracked separately each time, not
-- deduplicated per image).
CREATE TABLE IF NOT EXISTS compendium (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  image_id INTEGER NOT NULL,
  nickname_a TEXT NOT NULL,
  nickname_b TEXT NOT NULL,
  completed_at INTEGER NOT NULL
);
