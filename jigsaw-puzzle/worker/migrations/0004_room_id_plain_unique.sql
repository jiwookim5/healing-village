-- D1 rejected the partial unique index as an ON CONFLICT target ("does not match any PRIMARY KEY
-- or UNIQUE constraint"). A plain UNIQUE index works the same way here since SQLite never treats
-- NULL as equal to NULL, so the many sessions with room_id = NULL (gallery flow) don't collide.
DROP INDEX IF EXISTS idx_sessions_room_id;
CREATE UNIQUE INDEX idx_sessions_room_id ON sessions(room_id);
