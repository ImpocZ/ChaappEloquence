import { pool } from "./db.js";

// Only use the direct peer. Unverified forwarding headers are client input.
// A fixed-size map keeps unauthenticated traffic out of the database.
export function peerLimit(max) {
  const peers = new Map();
  return (address, now = performance.now()) => {
    // All windows are the same length and entries stay in insertion order.
    for (const [key, bucket] of peers) {
      if (bucket.end > now) break;
      peers.delete(key);
    }
    let bucket = peers.get(address);
    if (!bucket) {
      if (peers.size >= 8192) return 60;
      bucket = { end: now + 60_000, hits: 0 };
      peers.set(address, bucket);
    }
    if (bucket.hits >= max) return Math.ceil((bucket.end - now) / 1000);
    bucket.hits++;
    return 0;
  };
}

export function rejectRequest(res, seconds) {
  res.set("Retry-After", String(seconds));
  return res.status(429).json({
    code: "REQUEST_LIMIT",
    retry_after: seconds,
    error: `Too many requests. Try again in ${seconds} seconds.`,
  });
}

function byPeer(max) {
  const check = peerLimit(max);
  return (req, res, next) => {
    const wait = check(req.socket.remoteAddress);
    return wait ? rejectRequest(res, wait) : next();
  };
}

export function limitSignIn(app) {
  app.all([
    "/auth/github", "/auth/google", "/auth/github/link", "/auth/google/link",
    "/auth/github/verify-delete", "/auth/google/verify-delete",
  ], byPeer(90));
  app.all(["/callback", "/auth/google/callback"], byPeer(90));
  app.all("/auth/registration", byPeer(180));
}

export const perMinute = Object.freeze({
  username: 10,
  people: 90,
  search: 30,
  gifs: 30,
  verifyGif: 12,
  editMessage: 60,
  deleteMessage: 60,
  socket: 60,
});

// PostgreSQL serializes concurrent attempts from all tabs and backend replicas.
// Lock the account first so deletion cannot leave a newly recreated counter.
export async function accountWait(userId, category) {
  const max = perMinute[category];
  const result = await pool.query(
    `INSERT INTO request_limits (user_id, category, window_end, hits)
     SELECT user_id, $2, statement_timestamp() + interval '1 minute', 1
     FROM users WHERE user_id = $1 AND deleted_at IS NULL FOR SHARE
     ON CONFLICT (user_id, category) DO UPDATE SET
       hits = CASE WHEN request_limits.window_end <= statement_timestamp()
                   THEN 1 ELSE least(request_limits.hits + 1, $3::int + 1) END,
       window_end = CASE WHEN request_limits.window_end <= statement_timestamp()
                         THEN excluded.window_end ELSE request_limits.window_end END
     RETURNING hits, greatest(1, ceil(extract(epoch FROM window_end - clock_timestamp())))::int AS wait`,
    [userId, category, max],
  );
  const row = result.rows[0];
  if (!row) throw Object.assign(new Error("Account unavailable"), { status: 403 });
  return row.hits > max ? row.wait : 0;
}

export function byAccount(category) {
  return async (req, res, next) => {
    const wait = await accountWait(req.session.userId, category);
    return wait ? rejectRequest(res, wait) : next();
  };
}

// Install after session and tab checks. Never throttle logout or account closure.
export function limitAccountRequests(app) {
  const username = byAccount("username");
  app.post("/api/me/username", username);
  app.patch("/api/me/username", username);
  app.get(["/api/dms/user", "/api/dms/users"], byAccount("people"));
  app.get("/api/rooms/:roomId/messages/search", byAccount("search"));
  app.get("/api/gifs", byAccount("gifs"));
  app.patch("/api/rooms/:roomId/messages/:messageId", byAccount("editMessage"));
  app.delete("/api/rooms/:roomId/messages/:messageId", byAccount("deleteMessage"));
}
