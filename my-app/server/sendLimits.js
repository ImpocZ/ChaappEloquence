import { createHash } from "node:crypto";

export const SEND_LIMITS = Object.freeze({
  windowMs: 60_000,
  messagesPerWindow: 40,
  repeatThreshold: 10,
  spamTimeoutMs: 180_000,
  gifCooldownMs: 30_000,
});

// Call before the limiter row is locked. Use consistent user-lock ordering
// alongside invitation creation, acceptance and account deletion.
export async function lockSendingUsers(db, userId, sourceMessageId = null) {
  const result = await db.query(
    `SELECT users.user_id, users.username
     FROM users
     WHERE users.deleted_at IS NULL
       AND (
         users.user_id = $1
         OR users.user_id IN (
           SELECT author.user_id
           FROM messages AS original
           JOIN memberships AS author
             ON author.membership_id = original.membership_id
           WHERE original.message_id = $2::bigint
         )
       )
     ORDER BY users.user_id
     FOR SHARE OF users`,
    [userId, sourceMessageId],
  );
  return result.rows.some(
    (row) => String(row.user_id) === String(userId) && row.username !== null,
  );
}

function repeatKey(content, gifKey) {
  const text = String(content ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();
  // Match repeated captions even when their attached GIFs differ.
  const value = text ? `text:${text}` : `gif:${gifKey}`;
  return createHash("sha256").update(value).digest("hex");
}

function limited(code, retryAfter, description) {
  const seconds = Math.max(1, Math.ceil(retryAfter));
  return {
    status: 429,
    code,
    retryAfter: seconds,
    error: `${description} Try again in ${seconds} seconds.`,
  };
}

// The final reservation belongs in the same transaction as the delivery.
// A preliminary GIF check may enforce a block but never charges a delivery.
// A denial must be committed so a newly issued spam timeout persists.
// An allowed reservation is rolled back if the subsequent write fails.
export async function checkSendLimits(
  db,
  userId,
  { content = "", gifKey = null, count = 1, reserve = true } = {},
) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error("Invalid message count passed to send limiter.");
  }
  await db.query(
    `INSERT INTO user_send_limits (user_id)
     VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
  const stateResult = await db.query(
    `SELECT blocked_until, last_gif_at
     FROM user_send_limits WHERE user_id = $1 FOR UPDATE`,
    [userId],
  );
  const state = stateResult.rows[0];
  // Read the database clock AFTER waiting for the user's lock.
  const clock = await db.query(
    `SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now_ms`,
  );
  const now = Number(clock.rows[0].now_ms);
  const stamp = new Date(now).toISOString();
  if (state.blocked_until && new Date(state.blocked_until).getTime() > now) {
    return limited(
      "SPAM_TIMEOUT",
      (new Date(state.blocked_until).getTime() - now) / 1000,
      "Sending is temporarily blocked for spamming repeated messages.",
    );
  }
  if (count > SEND_LIMITS.messagesPerWindow) {
    return {
      status: 400,
      code: "FORWARD_BATCH_TOO_LARGE",
      error: "Choose at most 40 destination rooms.",
    };
  }
  if (gifKey !== null && count > 1) {
    return {
      status: 400,
      code: "GIF_FORWARD_BATCH",
      error:
        "Forward GIFs to one conversation at a time. GIFs have a 30-second cooldown.",
    };
  }

  // Keep at most a minute of accepted deliveries for this user.
  await db.query(
    `DELETE FROM send_rate_events
     WHERE user_id = $1 AND sent_at <= $2::timestamptz - interval '60 seconds'`,
    [userId, stamp],
  );
  const eventsResult = await db.query(
    `SELECT sent_at, repeat_key, message_count
     FROM send_rate_events WHERE user_id = $1
     ORDER BY sent_at, event_id`,
    [userId],
  );
  const events = eventsResult.rows;
  const key = repeatKey(content, gifKey);
  const repeated = events
    .filter((event) => event.repeat_key === key)
    .reduce((sum, event) => sum + event.message_count, 0);
  if (repeated + count >= SEND_LIMITS.repeatThreshold) {
    await db.query(
      `UPDATE user_send_limits
       SET blocked_until = $2::timestamptz + interval '3 minutes'
       WHERE user_id = $1`,
      [userId, stamp],
    );
    return limited(
      "SPAM_TIMEOUT",
      180,
      "Ten identical messages within one minute trigger a 3-minute sending timeout.",
    );
  }

  const total = events.reduce((sum, event) => sum + event.message_count, 0);
  if (total + count > SEND_LIMITS.messagesPerWindow) {
    const needed = total + count - SEND_LIMITS.messagesPerWindow;
    let freed = 0;
    let waitMs = SEND_LIMITS.windowMs;
    for (const event of events) {
      freed += event.message_count;
      if (freed >= needed) {
        waitMs = new Date(event.sent_at).getTime() + SEND_LIMITS.windowMs - now;
        break;
      }
    }
    return limited(
      "MESSAGE_RATE_LIMIT",
      waitMs / 1000,
      "You can send at most 40 messages within one minute.",
    );
  }
  if (gifKey !== null && state.last_gif_at) {
    const waitMs =
      new Date(state.last_gif_at).getTime() + SEND_LIMITS.gifCooldownMs - now;
    if (waitMs > 0) {
      return limited(
        "GIF_COOLDOWN",
        waitMs / 1000,
        "You can send one GIF every 30 seconds.",
      );
    }
  }
  if (!reserve) return null;
  await db.query(
    `INSERT INTO send_rate_events (user_id, sent_at, repeat_key, message_count)
     VALUES ($1, $2, $3, $4)`,
    [userId, stamp, key, count],
  );
  await db.query(
    `UPDATE user_send_limits
     SET blocked_until = NULL,
         last_gif_at = CASE WHEN $3::boolean THEN $2::timestamptz ELSE last_gif_at END
     WHERE user_id = $1`,
    [userId, stamp, gifKey !== null],
  );
  return null;
}

export function sendLimitResponse(res, denial) {
  if (denial.status === 429) res.set("Retry-After", String(denial.retryAfter));
  return res.status(denial.status).json({
    error: denial.error,
    code: denial.code,
    ...(denial.retryAfter ? { retry_after: denial.retryAfter } : {}),
  });
}

// Move the reservation to the actual save time.
// This keeps the GIF cooldown at a full 30 seconds after the saved delivery.
export async function finalizeSendLimits(db, userId, hasGif = false) {
  await db.query(
    `WITH moment AS (
       SELECT clock_timestamp() AS sent_at
     ), updated AS (
       UPDATE send_rate_events
       SET sent_at = moment.sent_at
       FROM moment
       WHERE event_id = (
         SELECT event_id FROM send_rate_events
         WHERE user_id = $1 ORDER BY event_id DESC LIMIT 1
       ) AND user_id = $1
       RETURNING send_rate_events.sent_at
     )
     UPDATE user_send_limits
     SET last_gif_at = CASE WHEN $2::boolean
       THEN (SELECT sent_at FROM updated) ELSE last_gif_at END
     WHERE user_id = $1`,
    [userId, hasGif],
  );
}
