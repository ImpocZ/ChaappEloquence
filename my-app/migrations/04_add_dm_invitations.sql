CREATE TYPE dm_invitation_status AS ENUM (
  'pending',
  'accepted',
  'declined'
);

CREATE TABLE dm_invitations (
  room_id BIGINT PRIMARY KEY REFERENCES rooms(room_id),
  sender_id BIGINT NOT NULL REFERENCES users(user_id),
  recipient_id BIGINT NOT NULL REFERENCES users(user_id),
  status dm_invitation_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  intro_message TEXT NOT NULL,
  responded_at TIMESTAMPTZ,

  CONSTRAINT dm_invitation_different_users
    CHECK (sender_id <> recipient_id)
);

CREATE INDEX dm_invitations_recipient_status_idx
  ON dm_invitations (recipient_id, status);

CREATE INDEX dm_invitations_sender_idx
  ON dm_invitations (sender_id);