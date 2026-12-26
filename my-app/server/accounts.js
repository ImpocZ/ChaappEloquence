import { consumeApproval } from "./reauthentication.js";
import express from "express";
import { randomBytes } from "node:crypto";
import { pool } from "./db.js";

export function registerAccountRoutes(app, io, frontendOrigin) {
  app.delete("/api/me", express.json(), async (req, res) => {
    if (req.get("origin") !== new URL(frontendOrigin).origin) {
      return res.status(403).json({ error: "Invalid request origin." });
    }

    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const confirmation = req.body?.confirmation;

    if (typeof confirmation !== "string") {
      return res.status(400).json({
        error: "Enter the account deletion confirmation.",
      });
    }

    let db;
    let roomIds = [];

    try {
      db = await pool.connect();
      await db.query("BEGIN");

      const result = await db.query(
        `SELECT username
         FROM users
         WHERE user_id = $1
           AND deleted_at IS NULL
         FOR UPDATE`,
        [userId],
      );

      const account = result.rows[0];

      if (!account) {
        await db.query("ROLLBACK");
        req.session = null;

        return res.status(401).json({
          error: "Your account is no longer available.",
        });
      }

      if (
        account.username == null ||
        confirmation !== `DELETE ${account.username}`
      ) {
        await db.query("ROLLBACK");

        return res.status(400).json({
          error: "The confirmation does not match your current username.",
        });
      }

      if (!await consumeApproval(db, res.locals.login, "delete", req.session.deleteProof)) {
        await db.query("ROLLBACK");
        return res.status(403).json({
          code: "REAUTH_REQUIRED",
          error: "Verify your linked account again before deleting your profile.",
        });
      }

      // Seven random bytes produce at most 17 decimal digits.
      // Together with "deleted_user_", this fits varchar(30).
      const suffix = BigInt(
        `0x${randomBytes(7).toString("hex")}`,
      ).toString();

      await db.query(
        `UPDATE users
         SET username = $1,
             avatar_url = NULL,
             deleted_at = NOW()
         WHERE user_id = $2`,
        [`deleted_user_${suffix}`, userId],
      );

      await db.query(
        `DELETE FROM auth_accounts
         WHERE user_id = $1`,
        [userId],
      );

      await db.query("DELETE FROM auth_sessions WHERE user_id = $1", [userId]);
      await db.query("DELETE FROM request_limits WHERE user_id = $1", [userId]);

      const memberships = await db.query(
        `UPDATE memberships
         SET membership_active = FALSE
         WHERE user_id = $1
         RETURNING room_id`,
        [userId],
      );

      roomIds = memberships.rows.map(row => String(row.room_id));

      await db.query(
        `UPDATE dm_invitations
         SET status = 'declined',
             responded_at = NOW()
         WHERE status = 'pending'
           AND (sender_id = $1 OR recipient_id = $1)`,
        [userId],
      );

      await db.query("COMMIT");
    } catch (error) {
      if (db) {
        try {
          await db.query("ROLLBACK");
        } catch {
          console.error("Could not roll back account deletion.");
        }
      }

      console.error("Could not delete account:", error.code);

      return res.status(500).json({
        error: "Could not delete your account. Please try again.",
      });
    } finally {
      db?.release();
    }

    req.session = null;

    res.once("finish", () => {
      try {
        const channel = `user:${userId}`;

        io.to(channel).emit("account:deleted");
        io.in(channel).disconnectSockets(true);

        for (const roomId of roomIds) {
          io.to(`room:${roomId}`).emit("messages:changed");
        }

        io.emit("rooms:changed");
        io.emit("invitations:changed");
      } catch {
        console.error("Could not broadcast account deletion.");
      }
    });

    return res.status(204).end();
  });
}
