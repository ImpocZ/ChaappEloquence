import { createHash, randomBytes } from "node:crypto";
import { pool } from "./db.js";

export const SESSION_MAX_AGE = 60 * 60 * 1000;

function tokenHash(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  return createHash("sha256").update(token).digest("hex");
}

export function sessionChannel(hash) {
  return `session:${hash}`;
}

export async function activeLoginSession(session, transaction = null) {
  const hash = tokenHash(session?.sessionToken);
  if (!hash || session?.userId == null) return null;
  const result = await (transaction ?? pool).query(
    `SELECT sessions.token_hash, sessions.user_id, sessions.expires_at
     FROM auth_sessions AS sessions
     JOIN users ON users.user_id = sessions.user_id
     WHERE sessions.token_hash = $1 AND sessions.user_id = $2
       AND sessions.expires_at > clock_timestamp()
       AND users.deleted_at IS NULL
     ${transaction ? "FOR SHARE OF sessions" : ""}`,
    [hash, session.userId],
  );
  return result.rows[0] ?? null;
}

export async function revokeLoginSession(session) {
  const hash = tokenHash(session?.sessionToken);
  if (!hash) return null;
  await pool.query("DELETE FROM auth_sessions WHERE token_hash = $1", [hash]);
  return hash;
}

export async function createLoginSession(req, userId) {
  const token = randomBytes(32).toString("hex");
  const hash = tokenHash(token);
  const result = await pool.query(
    `WITH account AS (
       SELECT user_id FROM users
       WHERE user_id = $1 AND deleted_at IS NULL
       FOR SHARE
     )
     INSERT INTO auth_sessions (token_hash, user_id, expires_at)
     SELECT $2, user_id, clock_timestamp() + interval '1 hour' FROM account
     RETURNING expires_at`,
    [userId, hash],
  );
  if (!result.rows.length) return null;
  try {
    const previousHash = await revokeLoginSession(req.session);
    // Expired rows are not needed for validation; opportunistic cleanup.
    await pool.query(
      "DELETE FROM auth_sessions WHERE expires_at <= clock_timestamp()",
    );
    req.session = { userId, sessionToken: token };
    req.sessionOptions.maxAge = SESSION_MAX_AGE;
    return { previousHash, expiresAt: result.rows[0].expires_at };
  } catch (error) {
    await pool.query("DELETE FROM auth_sessions WHERE token_hash = $1", [hash]);
    throw error;
  }
}

export function disconnectLogin(io, hash, event = "session:ended") {
  if (!hash) return;
  const channel = sessionChannel(hash);
  io.to(channel).emit(event);
  io.in(channel).disconnectSockets(true);
}

// Public marker for this login. The HTTP-only cookie remains the credential.
export function loginMarker(session) {
  return createHash("sha256")
    .update("eloquence:tab:" + session.token_hash)
    .digest("hex");
}

export function requireTabLogin(req, res, next) {
  if (!res.locals.loginMarker) {
    return res.status(401).json({ error: "Please sign in again." });
  }
  const supplied = req.get("X-Eloquence-Session") ?? req.body?.loginMarker;
  if (supplied !== res.locals.loginMarker) {
    return res.status(409).json({
      code: "SESSION_CHANGED",
      error: "Your sign-in changed. Reopen chat before continuing.",
    });
  }
  next();
}
