-- One counter per user and request category, reused in each one-minute window.
-- No cookies, IP addresses, search terms or message contents are recorded.
CREATE TABLE request_limits (
    user_id bigint NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    category text NOT NULL,
    window_end timestamptz NOT NULL,
    hits integer NOT NULL CHECK (hits > 0),
    PRIMARY KEY (user_id, category)
);
