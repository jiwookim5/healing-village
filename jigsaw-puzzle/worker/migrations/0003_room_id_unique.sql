-- Lets the cave-pick upsert be atomic: two near-simultaneous requests for the same roomId must
-- land on the same row instead of racing to each create their own session.
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_room_id ON sessions(room_id) WHERE room_id IS NOT NULL;
