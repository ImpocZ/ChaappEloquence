ALTER TABLE memberships
  ADD COLUMN last_read_message_id bigint NOT NULL DEFAULT 0;

-- Do not flag old conversations as new on the first deployment.
WITH existing AS (
  SELECT m.room_id, max(msg.message_id) AS latest
  FROM memberships m
  JOIN rooms r ON r.room_id = m.room_id AND r.type = 'dm'
  JOIN messages msg ON msg.membership_id = m.membership_id
  GROUP BY m.room_id
)
UPDATE memberships m SET last_read_message_id = existing.latest
FROM existing WHERE m.room_id = existing.room_id;

CREATE INDEX messages_member_visible_id_idx
  ON messages (membership_id, message_id DESC) WHERE deleted_at IS NULL;

-- Only new accounts have a receipt. A signed registration attempt is single-use.
CREATE TABLE terms_acceptances (
  user_id bigint PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  terms_version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  registration_hash text NOT NULL UNIQUE
);
