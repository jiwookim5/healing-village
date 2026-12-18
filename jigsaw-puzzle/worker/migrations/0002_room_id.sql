-- room_id identifies sessions started by an external caller (e.g. healing-village's cave chest)
-- that already knows the exact pair of nicknames, bypassing the gallery's "same image" matching.
ALTER TABLE sessions ADD COLUMN room_id TEXT;
