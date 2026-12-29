-- Match the precision of the timestamps returned by the JavaScript client.
ALTER TABLE messages ADD COLUMN edited_at timestamptz(3);
