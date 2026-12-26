import { createHash } from "node:crypto";
import { pool } from "./db.js";

function digest(action, value) {
  return createHash("sha256").update(`eloquence:${action}:${value}`).digest("hex");
}

// Starting a new check supersedes any previous check or approval on this login.
// Only a currently linked provider can verify the existing account.
export async function beginVerification(session, provider, action, state) {
  const result = await pool.query(
    `UPDATE auth_sessions SET verification_hash = $3,
       verification_expires_at = clock_timestamp() + interval '5 minutes'
     WHERE token_hash = $1 AND user_id = $2 AND expires_at > clock_timestamp()
       AND EXISTS (SELECT FROM auth_accounts WHERE user_id = $2 AND provider = $4)`,
    [session.token_hash, session.user_id, digest("verify:" + action, state), provider],
  );
  return result.rowCount === 1;
}

// Only the matching provider identity may turn the pending check into a
// single-use approval. A replayed callback no longer matches the pending hash.
export async function approveAction(session, provider, providerId, attempt, proof) {
  const { action, state } = attempt;
  const result = await pool.query(
    `UPDATE auth_sessions SET verification_hash = $4,
       verification_expires_at = clock_timestamp() + interval '5 minutes'
     WHERE token_hash = $1 AND user_id = $2 AND expires_at > clock_timestamp()
       AND verification_hash = $3 AND verification_expires_at > clock_timestamp()
       AND EXISTS (SELECT FROM auth_accounts
                   WHERE user_id = $2 AND provider = $5 AND provider_user_id = $6)`,
    [session.token_hash, session.user_id, digest("verify:" + action, state),
      digest(action, proof), provider, providerId],
  );
  return result.rowCount === 1;
}

// Only expose a boolean to the confirmation dialog. The DELETE still checks
// the approval again under lock, in case the session changed or time elapsed.
export async function deletionApproved(session, proof) {
  if (!session || !proof) return false;
  const result = await pool.query(
    `SELECT FROM auth_sessions WHERE token_hash = $1 AND user_id = $2
       AND expires_at > clock_timestamp() AND verification_hash = $3
       AND verification_expires_at > clock_timestamp()`,
    [session.token_hash, session.user_id, digest("delete", proof)],
  );
  return result.rowCount === 1;
}

// The caller holds the account lock. Check and spend the approval in the
// same transaction as the change, including the final session expiry check.
export async function consumeApproval(db, session, action, proof) {
  if (!session || !proof) return false;
  const result = await db.query(
    `UPDATE auth_sessions SET verification_hash = NULL, verification_expires_at = NULL
     WHERE token_hash = $1 AND user_id = $2 AND expires_at > clock_timestamp()
       AND verification_hash = $3 AND verification_expires_at > clock_timestamp()`,
    [session.token_hash, session.user_id, digest(action, proof)],
  );
  return result.rowCount === 1;
}

export async function linkAccount(session, provider, providerId, state) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const userId = session.user_id;
    const account = await db.query(
      "SELECT user_id FROM users WHERE user_id = $1 AND deleted_at IS NULL FOR UPDATE",
      [userId],
    );
    if (!account.rowCount || !await consumeApproval(db, session, "link:" + provider, state)) {
      await db.query("ROLLBACK");
      return 403;
    }
    // Serialize additions for this account and keep the global identity
    // uniqueness constraint when two users try to add the same provider ID.
    const existing = await db.query(
      "SELECT provider_user_id FROM auth_accounts WHERE user_id = $1 AND provider = $2",
      [userId, provider],
    );
    let linked;
    if (existing.rowCount) {
      linked = existing.rows.every(row => row.provider_user_id === providerId);
    } else {
      const result = await db.query(
        `INSERT INTO auth_accounts (user_id, provider, provider_user_id)
         VALUES ($1, $2, $3) ON CONFLICT (provider, provider_user_id) DO NOTHING`,
        [userId, provider, providerId],
      );
      linked = result.rowCount === 1;
    }
    // A conflicting identity also spends this approval.
    await db.query("COMMIT");
    return linked ? 200 : 409;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
