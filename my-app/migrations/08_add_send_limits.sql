CREATE TABLE user_send_limits (
    user_id bigint PRIMARY KEY REFERENCES users (user_id) ON DELETE CASCADE,
    blocked_until timestamptz,
    last_gif_at timestamptz
);

CREATE TABLE send_rate_events (
    event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    sent_at timestamptz NOT NULL,
    repeat_key text NOT NULL CHECK (length(repeat_key) = 64),
    message_count integer NOT NULL CHECK (message_count BETWEEN 1 AND 40)
);

CREATE INDEX send_rate_events_user_time_idx
ON send_rate_events (user_id, sent_at, event_id);

-- Soft-deleted accounts no longer need counters or message fingerprints.
CREATE FUNCTION clear_deleted_account_send_limits()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    DELETE FROM send_rate_events WHERE user_id = NEW.user_id;
    DELETE FROM user_send_limits WHERE user_id = NEW.user_id;
    RETURN NEW;
END;
$$;

CREATE TRIGGER users_clear_send_limits_after_deletion
AFTER UPDATE OF deleted_at ON users
FOR EACH ROW
WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION clear_deleted_account_send_limits();
