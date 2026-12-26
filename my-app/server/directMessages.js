import { pool } from "./db.js";
import express from "express";
import {
  checkSendLimits,
  finalizeSendLimits,
  sendLimitResponse,
} from "./sendLimits.js";

function validRecipientId(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

export function registerDirectMessageRoutes(app, io) {
  app.get("/api/dms/user", async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const recipientId = req.query.user_id;
    if (!validRecipientId(recipientId)) {
      return res.status(400).json({ error: "Invalid recipient ID." });
    }

    try {
      const profileResult = await pool.query(
        `SELECT username
         FROM users
         WHERE user_id = $1`,
        [userId],
      );

      if (profileResult.rows.length === 0) {
        req.session = null;

        return res.status(401).json({
          error: "Not signed in.",
        });
      }

      if (profileResult.rows[0].username === null) {
        return res.status(403).json({
          error: "Choose your nickname before starting a DM.",
        });
      }

      const result = await pool.query(
        `SELECT user_id, username, avatar_url AS avatar
         FROM users
         WHERE user_id = $1
          AND user_id <> $2
          AND username IS NOT NULL
          AND deleted_at IS NULL`,
        [recipientId, userId],
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: "This user is unavailable.",
        });
      }

      return res.json(result.rows[0]);
    } catch (error) {
      console.error("Could not find DM user:", error.code ?? "unknown");

      return res.status(500).json({
        error: "Could not look up that user.",
      });
    }
  });
  app.get("/api/dms/users", async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    if (search.length < 1 || search.length > 30) {
      return res.status(400).json({
        error: "Enter between 1 and 30 characters to search.",
      });
    }

    try {
      const profileResult = await pool.query(
        `SELECT username
         FROM users
         WHERE user_id = $1`,
        [userId],
      );

      if (profileResult.rows.length === 0) {
        req.session = null;

        return res.status(401).json({
          error: "Not signed in.",
        });
      }

      if (profileResult.rows[0].username === null) {
        return res.status(403).json({
          error: "Choose your nickname before searching for users.",
        });
      }

      const result = await pool.query(
        `SELECT user_id, username, avatar_url AS avatar
         FROM users
         WHERE user_id <> $2
          AND deleted_at IS NULL
          AND strpos(lower(username), lower($1)) > 0
         ORDER BY
           CASE
             WHEN lower(username) = lower($1) THEN 0
             WHEN strpos(lower(username), lower($1)) = 1 THEN 1
             ELSE 2
           END,
           lower(username),
           user_id
         LIMIT 20`,
        [search, userId],
      );

      return res.json(result.rows);
    } catch (error) {
      console.error("Could not search for DM users:", error.code ?? "unknown");

      return res.status(500).json({
        error: "Could not search for users.",
      });
    }
  });

  app.post("/api/dms/invitations", express.json(), async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const recipientId = req.body?.recipient_id;

    if (!validRecipientId(recipientId)) {
      return res.status(400).json({
        error: "Invalid recipient ID.",
      });
    }

    if (recipientId === String(userId)) {
      return res.status(400).json({
        error: "You cannot invite yourself.",
      });
    }

    const raw = req.body?.intro_message ?? "";
    if (typeof raw !== "string" || raw.length > 2000) {
      return res.status(400).json({
        error: "Use up to 2,000 characters for your introduction.",
      });
    }
    const introMessage = raw.trim();

    let db;
    let transactionOpen = false;

    try {
      db = await pool.connect();

      await db.query("BEGIN");
      transactionOpen = true;

      // Lock both users in a consistent order.
      // Concurrent invitations involving this pair must wait.
      const usersResult = await db.query(
        `SELECT user_id, username
        FROM users
        WHERE user_id IN ($1, $2)
          AND deleted_at IS NULL
        ORDER BY user_id
        FOR UPDATE`,
        [userId, recipientId],
      );

      const sender = usersResult.rows.find(
        (user) => String(user.user_id) === String(userId),
      );

      const recipient = usersResult.rows.find(
        (user) => String(user.user_id) === recipientId,
      );

      if (!sender) {
        await db.query("ROLLBACK");
        transactionOpen = false;
        req.session = null;

        return res.status(401).json({ error: "Not signed in." });
      }

      if (sender.username === null) {
        await db.query("ROLLBACK");
        transactionOpen = false;

        return res.status(403).json({
          error: "Choose your nickname before inviting someone.",
        });
      }

      if (!recipient || recipient.username === null) {
        await db.query("ROLLBACK");
        transactionOpen = false;

        return res.status(404).json({
          error: "Recipient not found.",
        });
      }

      const existingResult = await db.query(
        `SELECT room_id, status
         FROM dm_invitations
         WHERE (sender_id = $1 AND recipient_id = $2)
            OR (sender_id = $2 AND recipient_id = $1)`,
        [userId, recipientId],
      );

      if (existingResult.rows.length > 0) {
        await db.query("COMMIT");
        transactionOpen = false;

        return res.json({
          ...existingResult.rows[0],
          existing: true,
        });
      }

      const denial = await checkSendLimits(db, userId, {
        content: introMessage,
      });
      if (denial) {
        await db.query("COMMIT");
        transactionOpen = false;
        return sendLimitResponse(res, denial);
      }

      const roomResult = await db.query(
        `INSERT INTO rooms (type)
         VALUES ('dm')
         RETURNING room_id`,
      );

      const roomId = roomResult.rows[0].room_id;

      await db.query(
        `INSERT INTO memberships (
           user_id,
           room_id,
           membership_active
         )
         VALUES ($1, $3, FALSE), ($2, $3, FALSE)`,
        [userId, recipientId, roomId],
      );

      const invitationResult = await db.query(
        `INSERT INTO dm_invitations (
           room_id,
           sender_id,
           recipient_id,
           intro_message
         )
         VALUES ($1, $2, $3, $4)
         RETURNING room_id, status`,
        [roomId, userId, recipientId, introMessage],
      );

      await finalizeSendLimits(db, userId);
      await db.query("COMMIT");
      transactionOpen = false;

      io.to(`user:${recipientId}`).emit("invitations:changed");

      return res.status(201).json({
        ...invitationResult.rows[0],
        existing: false,
      });
    } catch (error) {
      if (db && transactionOpen) {
        try {
          await db.query("ROLLBACK");
        } catch (rollbackError) {
          console.error("Could not roll back DM:", rollbackError.code ?? "unknown");
        }
      }

      console.error("Could not create DM invitation:", error.code ?? "unknown");

      return res.status(500).json({
        error: "Could not create the invitation.",
      });
    } finally {
      db?.release();
    }
  });

  app.get("/api/dms/invitations", async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    try {
      const result = await pool.query(
        `SELECT
           invitation.room_id,
           invitation.intro_message,
           invitation.created_at,
           sender.user_id AS sender_id,
           sender.username,
           sender.avatar_url AS avatar
         FROM dm_invitations AS invitation
         JOIN users AS sender
           ON sender.user_id = invitation.sender_id
          WHERE invitation.recipient_id = $1
            AND invitation.status = 'pending'
            AND sender.deleted_at IS NULL
         ORDER BY invitation.created_at DESC, invitation.room_id DESC`,
        [userId],
      );

      return res.json(result.rows);
    } catch (error) {
      console.error("Could not load invitations:", error.code ?? "unknown");

      return res.status(500).json({
        error: "Could not load invitations.",
      });
    }
  });

  app.post(
    "/api/dms/invitations/:roomId/respond",
    express.json(),
    async (req, res) => {
      const userId = req.session?.userId;

      if (userId == null) {
        return res.status(401).json({ error: "Not signed in." });
      }

      const roomId = req.params.roomId;
      const decision = req.body?.decision;

      if (
        !/^[1-9]\d{0,18}$/.test(roomId) ||
        BigInt(roomId) > 9223372036854775807n
      ) {
        return res.status(400).json({ error: "Invalid room ID." });
      }

      if (decision !== "accepted" && decision !== "declined") {
        return res.status(400).json({
          error: "Choose accepted or declined.",
        });
      }

      let db;
      let transactionOpen = false;

      try {
        db = await pool.connect();

        await db.query("BEGIN");
        transactionOpen = true;

        const participantsResult = await db.query(
          `SELECT user_id
          FROM users
          WHERE deleted_at IS NULL
            AND user_id IN (
              SELECT sender_id
              FROM dm_invitations
              WHERE room_id = $1
                AND recipient_id = $2

              UNION

              SELECT recipient_id
              FROM dm_invitations
              WHERE room_id = $1
                AND recipient_id = $2
            )
          ORDER BY user_id
          FOR UPDATE`,
          [roomId, userId],
        );

        if (participantsResult.rows.length !== 2) {
          await db.query("ROLLBACK");
          transactionOpen = false;

          return res.status(404).json({
            error: "Invitation unavailable or an account has been deleted.",
          });
        }

        const invitationResult = await db.query(
          `SELECT invitation.*, sender.username AS sender_username
           FROM dm_invitations AS invitation
           JOIN rooms ON rooms.room_id = invitation.room_id
           JOIN users AS sender
             ON sender.user_id = invitation.sender_id
           WHERE invitation.room_id = $1
             AND invitation.recipient_id = $2
             AND rooms.type = 'dm'
           FOR UPDATE OF invitation`,
          [roomId, userId],
        );

        const invitation = invitationResult.rows[0];

        if (!invitation) {
          await db.query("ROLLBACK");
          transactionOpen = false;

          return res.status(404).json({
            error: "Invitation not found.",
          });
        }

        // Repeating the same decision is safe and creates no new message.
        if (invitation.status === decision) {
          await db.query("COMMIT");
          transactionOpen = false;

          return res.json({
            room_id: roomId,
            status: decision,
            name: invitation.sender_username,
          });
        }

        if (invitation.status !== "pending") {
          await db.query("ROLLBACK");
          transactionOpen = false;

          return res.status(409).json({
            error: "This invitation has already been answered.",
          });
        }

        if (decision === "accepted") {
          const membershipsResult = await db.query(
            `UPDATE memberships
             SET membership_active = TRUE
             WHERE room_id = $1
               AND user_id IN ($2, $3)
             RETURNING membership_id, user_id`,
            [roomId, invitation.sender_id, invitation.recipient_id],
          );

          if (membershipsResult.rows.length !== 2) {
            throw new Error("DM must have memberships for both participants.");
          }

          if (invitation.intro_message.trim()) {
            const senderMembership = membershipsResult.rows.find(
              (membership) =>
                String(membership.user_id) === String(invitation.sender_id),
            );

            await db.query(
              `INSERT INTO messages (
                 membership_id,
                 content,
                 created_at
               )
               VALUES ($1, $2, $3)`,
              [
                senderMembership.membership_id,
                invitation.intro_message,
                invitation.created_at,
              ],
            );
          }
        }

        await db.query(
          `UPDATE dm_invitations
           SET status = $1,
               responded_at = now(),
               intro_message = CASE
                 WHEN $1::dm_invitation_status = 'accepted' THEN ''
                 ELSE intro_message
               END
           WHERE room_id = $2`,
          [decision, roomId],
        );

        await db.query("COMMIT");
        transactionOpen = false;

        io.to(`user:${invitation.recipient_id}`).emit("invitations:changed");

        if (decision === "accepted") {
          io.to(`user:${invitation.sender_id}`)
            .to(`user:${invitation.recipient_id}`)
            .emit("rooms:changed");
        }

        return res.json({
          room_id: roomId,
          status: decision,
          name: invitation.sender_username,
        });
      } catch (error) {
        if (db && transactionOpen) {
          try {
            await db.query("ROLLBACK");
          } catch (rollbackError) {
            console.error("Could not roll back DM:", rollbackError.code ?? "unknown");
          }
        }

        console.error("Could not respond to invitation:", error.code ?? "unknown");

        return res.status(500).json({
          error: "Could not respond to the invitation.",
        });
      } finally {
        db?.release();
      }
    },
  );
}
