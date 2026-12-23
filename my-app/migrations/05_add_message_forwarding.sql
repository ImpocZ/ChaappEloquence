ALTER TABLE messages
ADD COLUMN IF NOT EXISTS is_forwarded boolean NOT NULL DEFAULT false;