-- Only one pending verification or approval per login. Existing logins start
-- without approval and keep their original expiration time.
ALTER TABLE auth_sessions
  ADD COLUMN verification_hash TEXT,
  ADD COLUMN verification_expires_at TIMESTAMPTZ,
  ADD CONSTRAINT valid_verification CHECK (
    (verification_hash IS NULL) = (verification_expires_at IS NULL)
    AND length(verification_hash) = 64
  );
