// messages.js
import express from "express";
import { pool } from "./db.js";
import { getGifBySlug } from "./gifs.js";
import { activeLoginSession } from "./loginSessions.js";
import { accountWait, rejectRequest } from "./requestLimits.js";
import {
  checkSendLimits,
  finalizeSendLimits,
  lockSendingUsers,
  sendLimitResponse,
} from "./sendLimits.js";

function isValidId(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

// A surviving membership keeps history readable. Sending also requires a live
// recipient. Hold their membership until commit so deletion cannot race a write.
async function canDeliver(db, userId, roomIds, sourceType = null) {
  const result = await db.query(
    `SELECT room.room_id
     FROM memberships AS mine
     JOIN rooms AS room ON room.room_id = mine.room_id
     WHERE mine.user_id = $1 AND mine.membership_active
       AND room.room_id = ANY($2::bigint[])
       AND (
         (room.type = 'general' AND ($3::text IS NULL OR $3 = 'general'))
         OR (room.type = 'dm' AND EXISTS (
           SELECT 1
           FROM memberships AS peer
           JOIN users AS recipient ON recipient.user_id = peer.user_id
           WHERE peer.room_id = mine.room_id AND peer.user_id <> mine.user_id
             AND peer.membership_active AND recipient.deleted_at IS NULL
           FOR SHARE OF peer
         ))
       )
     FOR SHARE OF mine`,
    [userId, roomIds, sourceType],
  );
  return result.rowCount === roomIds.length;
}

// Only notify active recipients. No message content goes to the sidebar.
async function notifyDirectMessages(io, roomIds, senderId) {
  try {
    const peers = await pool.query(
      `SELECT DISTINCT m.user_id FROM memberships m
       JOIN rooms r ON r.room_id = m.room_id AND r.type = 'dm'
       WHERE m.room_id = ANY($1::bigint[]) AND m.membership_active AND m.user_id <> $2`,
      [roomIds, senderId],
    );
    for (const peer of peers.rows) io.to(`user:${peer.user_id}`).emit("dm:changed");
  } catch (error) {
    console.error("Could not refresh DM indicators:", error.code);
  }
}

// Repeat every check after a provider wait. Only the final transaction can
// reserve a delivery, and it holds the membership and reply locks through save.
async function checkMessageSend(db, send, { reserve, session }) {
  const { userId, roomId, replyToMessageId, content, gifSlug } = send;
  if (!(await lockSendingUsers(db, userId, replyToMessageId))) {
    return { status: 403, error: "An active account and nickname are required." };
  }
  // A GIF lookup can outlast the login. Lock the session before charging quota.
  if (session && !(await activeLoginSession(session, db))) {
    return { status: 401, error: "Please sign in again." };
  }
  if (!(await canDeliver(db, userId, [roomId]))) {
    return {
      status: 403,
      code: "ROOM_UNAVAILABLE",
      error: "This conversation is archived or unavailable.",
    };
  }
  if (replyToMessageId !== null) {
    const target = await db.query(
      `SELECT original.message_id
       FROM messages AS original
       JOIN memberships AS author ON author.membership_id = original.membership_id
       JOIN users ON users.user_id = author.user_id
       WHERE original.message_id = $1 AND author.room_id = $2
         AND original.deleted_at IS NULL AND users.deleted_at IS NULL
       FOR SHARE OF original`,
      [replyToMessageId, roomId],
    );
    if (!target.rows.length) {
      return { status: 403, error: "That message is unavailable for replies." };
    }
  }
  return checkSendLimits(db, userId, { content, gifKey: gifSlug, reserve });
}

// Reject unavailable rooms and blocked senders before spending provider quota.
// Commit newly issued spam penalties, then release the client before any fetch.
async function screenGifRequest(send) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const denial = await checkMessageSend(db, send, { reserve: false });
    await db.query("COMMIT");
    return denial;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

export function registerMessageRoutes(app, io, frontendOrigin) {
  app.post("/api/rooms/:roomId/messages", express.json(), async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const roomId = req.params.roomId;

    if (!isValidId(roomId)) {
      return res.status(400).json({ error: "Invalid room ID." });
    }

    const submittedContent =
      typeof req.body?.content === "string" ? req.body.content : "";

    if (submittedContent.length > 2000) {
      return res.status(400).json({
        error: "Keep messages within 2,000 characters.",
      });
    }

    const content = submittedContent.trim();

    const gifSlug = req.body?.gif_slug ?? null;
    const replyToMessageId = req.body?.reply_to_message_id ?? null;

    if (
      gifSlug !== null &&
      (typeof gifSlug !== "string" ||
        gifSlug.trim().length === 0 ||
        gifSlug.length > 300)
    ) {
      return res.status(400).json({
        error: "Invalid GIF selection.",
      });
    }

    if (!content && gifSlug === null) {
      return res.status(400).json({
        error: "Write a message or choose a GIF.",
      });
    }

    if (replyToMessageId !== null && !isValidId(replyToMessageId)) {
      return res.status(400).json({
        error: "Invalid reply message ID. Supply it as a string.",
      });
    }

    const send = { userId, roomId, replyToMessageId, content, gifSlug };
    let db;
    let transactionOpen = false;
    try {
      let gif = null;

      if (gifSlug !== null) {
        const denied = await screenGifRequest(send);
        if (denied) return sendLimitResponse(res, denied);

        // Failed provider attempts cost requests but never count as deliveries.
        const wait = await accountWait(userId, "verifyGif");
        if (wait) return rejectRequest(res, wait);

        try {
          gif = await getGifBySlug(gifSlug);
        } catch (error) {
          console.error("Could not verify GIF:", error.name);

          return res.status(502).json({
            error: "Could not verify the GIF. Please try again later.",
          });
        }

        if (!gif) {
          return res.status(400).json({
            error: "That GIF is no longer available. Choose another.",
          });
        }
      }

      db = await pool.connect();
      await db.query("BEGIN");
      transactionOpen = true;
      const denial = await checkMessageSend(db, send, {
        reserve: true,
        session: gif ? req.session : null,
      });
      if (denial) {
        await db.query("COMMIT");
        transactionOpen = false;
        return sendLimitResponse(res, denial);
      }

      const result = await db.query(
        `WITH saved_message AS (
           INSERT INTO messages (
             membership_id,
             content,
             reply_to_message_id
           )
           SELECT memberships.membership_id, $1, $4::bigint
           FROM memberships
           JOIN users ON users.user_id = memberships.user_id
           WHERE memberships.user_id = $2
             AND memberships.room_id = $3
             AND memberships.membership_active = TRUE
             AND users.username IS NOT NULL
             AND users.deleted_at IS NULL
             AND (
               $4::bigint IS NULL
               OR EXISTS (
                 SELECT 1
                FROM messages AS original
                JOIN memberships AS original_sender
                  ON original_sender.membership_id =
                    original.membership_id
                JOIN users AS original_user
                  ON original_user.user_id = original_sender.user_id
                WHERE original.message_id = $4::bigint
                  AND original_sender.room_id = memberships.room_id
                  AND original.deleted_at IS NULL
                  AND original_user.deleted_at IS NULL
                FOR SHARE OF original_user
               )
             )
           RETURNING message_id, membership_id, content,
                     created_at, reply_to_message_id,
                     deleted_at, is_forwarded
         ),
         saved_attachment AS (
           INSERT INTO message_attachments (
             message_id,
             gif_slug,
             url
           )
           SELECT message_id, $5::text, $6::text
           FROM saved_message
           WHERE $5::text IS NOT NULL
           RETURNING message_id, gif_slug, url
         )
         SELECT
           saved_message.*,
           CASE
             WHEN saved_attachment.message_id IS NULL THEN NULL
             ELSE json_build_object(
               'slug', saved_attachment.gif_slug,
               'url', saved_attachment.url
             )
           END AS attachment
         FROM saved_message
         LEFT JOIN saved_attachment
           ON saved_attachment.message_id = saved_message.message_id`,
        [
          content || null,
          userId,
          roomId,
          replyToMessageId,
          gif?.slug ?? null,
          gif?.url ?? null,
        ],
      );

      if (result.rows.length === 0) {
        return res.status(403).json({
          error:
            "Sending requires a nickname, active room membership, " +
            "and, for replies, an available message in this room.",
        });
      }

      await finalizeSendLimits(db, userId, gif !== null);
      await db.query("COMMIT");
      transactionOpen = false;
      void notifyDirectMessages(io, [roomId], userId);
      io.to(`room:${roomId}`).emit("messages:changed", { append: true });

      return res.status(201).json(result.rows[0]);
    } catch (error) {
      console.error("Could not save message:", error.code ?? "unknown");

      return res.status(500).json({
        error: "Could not save message.",
      });
    } finally {
      if (db && transactionOpen) {
        try {
          await db.query("ROLLBACK");
        } catch {
          console.error("Could not roll back message send.");
        }
      }
      db?.release();
    }
  });

  app.get("/api/rooms/:roomId/messages/search", async (req, res) => {
    const userId = req.session?.userId;
    const { roomId } = req.params;
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (userId == null) return res.status(401).json({ error: "Not signed in." });
    if (!isValidId(roomId) || !query || query.length > 200) {
      return res.status(400).json({ error: "Use 1–200 characters to search this conversation." });
    }
    try {
      // Check membership and read matches in the same database snapshot.
      const result = await pool.query(
        `SELECT found.*
         FROM memberships viewer
         LEFT JOIN LATERAL (
           SELECT m.message_id, m.created_at, m.edited_at, u.username,
                  substring(m.content FROM greatest(pos.start_at - 35, 1)
                            FOR char_length($3) + 100) AS excerpt
           FROM memberships author
           JOIN users u ON u.user_id = author.user_id
           JOIN messages m ON m.membership_id = author.membership_id
           CROSS JOIN LATERAL (SELECT strpos(lower(m.content), lower($3)) AS start_at) pos
           WHERE author.room_id = viewer.room_id
             AND m.deleted_at IS NULL AND pos.start_at > 0
           ORDER BY m.created_at DESC, m.message_id DESC
           LIMIT 51
         ) found ON TRUE
         WHERE viewer.user_id = $1 AND viewer.room_id = $2 AND viewer.membership_active
         ORDER BY found.created_at DESC, found.message_id DESC`,
        [userId, roomId, query],
      );
      if (!result.rows.length) {
        return res.status(403).json({ error: "Active room membership is required." });
      }
      const hits = result.rows.filter(row => row.message_id != null);
      return res.json({ items: hits.slice(0, 50), hasMore: hits.length > 50 });
    } catch (error) {
      console.error("Message search failed:", error.code);
      return res.status(500).json({ error: "Could not search this conversation." });
    }
  });

  app.get("/api/rooms/:roomId/messages", async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const roomId = req.params.roomId;

    if (!isValidId(roomId)) {
      return res.status(400).json({ error: "Invalid room ID." });
    }

    const before = req.query.before ?? null;
    if (before !== null && !isValidId(before)) {
      return res.status(400).json({ error: "Invalid history cursor." });
    }
    const size = before === null ? 30 : 50;
    try {
      const result = await pool.query(
        `SELECT
            history.*
        FROM
            memberships AS viewer
            LEFT JOIN LATERAL (
                SELECT
                    messages.message_id,
                    CASE
                        WHEN messages.deleted_at IS NULL THEN messages.content
                        ELSE NULL
                    END AS content,
                    messages.created_at,
                    messages.edited_at,
                    messages.deleted_at,
                    messages.is_forwarded,
                    messages.reply_to_message_id,
                    CASE
                        WHEN messages.deleted_at IS NOT NULL THEN NULL
                        ELSE (
                            SELECT
                                json_build_object(
                                    'slug',
                                    attachment.gif_slug,
                                    'url',
                                    attachment.url
                                )
                            FROM
                                message_attachments AS attachment
                            WHERE
                                attachment.message_id = messages.message_id
                        )
                    END AS attachment,
                    users.username,
                    users.avatar_url AS avatar,
                    CASE WHEN users.deleted_at IS NULL AND messages.deleted_at IS NULL
                         THEN sender.user_id END AS author_user_id,
                    (users.deleted_at IS NOT NULL) AS author_deleted,
                    (sender.user_id = viewer.user_id) AS is_own,
                    CASE
                        WHEN original.message_id IS NULL THEN NULL
                        ELSE json_build_object(
                            'message_id',
                            original.message_id::text,
                            'username',
                            original_user.username,
                            'content',
                            CASE
                                WHEN original.deleted_at IS NULL THEN left(original.content, 150)
                                ELSE NULL
                            END,
                            'edited_at',
                            original.edited_at,
                            'deleted_at',
                            original.deleted_at,
                            'attachment',
                            CASE
                                WHEN original.deleted_at IS NOT NULL THEN NULL
                                ELSE (
                                    SELECT
                                        json_build_object(
                                            'slug',
                                            reply_attachment.gif_slug,
                                            'url',
                                            reply_attachment.url
                                        )
                                    FROM
                                        message_attachments AS reply_attachment
                                    WHERE
                                        reply_attachment.message_id = original.message_id
                                )
                            END
                        )
                    END AS reply
                FROM
                    messages
                    JOIN memberships AS sender ON sender.membership_id = messages.membership_id
                    JOIN users ON users.user_id = sender.user_id
                    LEFT JOIN messages AS original ON original.message_id = messages.reply_to_message_id
                    AND EXISTS (
                        SELECT
                            1
                        FROM
                            memberships AS original_membership
                        WHERE
                            original_membership.membership_id = original.membership_id
                            AND original_membership.room_id = sender.room_id
                    )
                    LEFT JOIN memberships AS original_sender ON original_sender.membership_id = original.membership_id
                    LEFT JOIN users AS original_user ON original_user.user_id = original_sender.user_id
                WHERE
                    sender.room_id = viewer.room_id
                    AND ($3::bigint IS NULL OR (messages.created_at, messages.message_id) < (
                      SELECT anchor.created_at, anchor.message_id
                      FROM messages anchor
                      JOIN memberships author ON author.membership_id = anchor.membership_id
                      WHERE anchor.message_id = $3 AND author.room_id = viewer.room_id
                    ))
                ORDER BY
                    messages.created_at DESC,
                    messages.message_id DESC
                LIMIT $4
            ) AS history ON TRUE
        WHERE
            viewer.user_id = $1
            AND viewer.room_id = $2
            AND viewer.membership_active = TRUE
        ORDER BY history.created_at DESC, history.message_id DESC`,
        [userId, roomId, before, size + 1],
      );

      if (result.rows.length === 0) {
        return res.status(403).json({
          error: "Active room membership is required.",
        });
      }

      const messages = result.rows.filter(row => row.message_id !== null);
      res.set("X-Has-Older", String(messages.length > size));
      return res.json(messages.slice(0, size).reverse());
    } catch (error) {
      console.error("Could not load messages:", error.code ?? "unknown");

      return res.status(500).json({
        error: "Could not load messages.",
      });
    }
  });

  app.get(
    "/api/rooms/:roomId/messages/:messageId/context",
    async (req, res) => {
      const userId = req.session?.userId;
      const { roomId, messageId } = req.params;

      if (userId == null) {
        return res.status(401).json({ error: "Not signed in." });
      }

      if (!isValidId(roomId) || !isValidId(messageId)) {
        return res.status(400).json({ error: "Invalid room or message ID." });
      }

      try {
        const result = await pool.query(
          `WITH
              permitted AS (
                  SELECT
                      target.message_id,
                      target.created_at
                  FROM
                      messages AS target
                      JOIN memberships AS author ON author.membership_id = target.membership_id
                      JOIN memberships AS viewer ON viewer.room_id = author.room_id
                  WHERE
                      target.message_id = $3
                      AND author.room_id = $2
                      AND viewer.user_id = $1
                      AND viewer.membership_active = TRUE
              ),
              context AS (
                  (
                      SELECT
                          messages.*
                      FROM
                          messages
                          JOIN memberships AS sender ON sender.membership_id = messages.membership_id
                          CROSS JOIN permitted
                      WHERE
                          sender.room_id = $2
                          AND (messages.created_at, messages.message_id) <= (permitted.created_at, permitted.message_id)
                      ORDER BY
                          messages.created_at DESC,
                          messages.message_id DESC
                      LIMIT
                          26
                  )
                  UNION ALL
                  (
                      SELECT
                          messages.*
                      FROM
                          messages
                          JOIN memberships AS sender ON sender.membership_id = messages.membership_id
                          CROSS JOIN permitted
                      WHERE
                          sender.room_id = $2
                          AND (messages.created_at, messages.message_id) > (permitted.created_at, permitted.message_id)
                      ORDER BY
                          messages.created_at,
                          messages.message_id
                      LIMIT
                          25
                  )
              )
          SELECT
              context.message_id,
              CASE
                  WHEN context.deleted_at IS NULL THEN context.content
                  ELSE NULL
              END AS content,
              context.created_at,
              context.edited_at,
              context.deleted_at,
              context.is_forwarded,
              context.reply_to_message_id,
              CASE
                  WHEN context.deleted_at IS NOT NULL THEN NULL
                  ELSE (
                      SELECT
                          json_build_object(
                              'slug',
                              attachment.gif_slug,
                              'url',
                              attachment.url
                          )
                      FROM
                          message_attachments AS attachment
                      WHERE
                          attachment.message_id = context.message_id
                  )
              END AS attachment,
              users.username,
              users.avatar_url AS avatar,
              CASE WHEN users.deleted_at IS NULL AND context.deleted_at IS NULL
                   THEN sender.user_id END AS author_user_id,
              (users.deleted_at IS NOT NULL) AS author_deleted,
              (sender.user_id = $1) AS is_own,
              CASE
                  WHEN original.message_id IS NULL THEN NULL
                  ELSE json_build_object(
                      'message_id',
                      original.message_id::text,
                      'username',
                      original_user.username,
                      'content',
                      CASE
                          WHEN original.deleted_at IS NULL THEN left(original.content, 150)
                          ELSE NULL
                      END,
                      'edited_at',
                      original.edited_at,
                      'deleted_at',
                      original.deleted_at,
                      'attachment',
                      CASE
                          WHEN original.deleted_at IS NOT NULL THEN NULL
                          ELSE (
                              SELECT
                                  json_build_object(
                                      'slug',
                                      reply_attachment.gif_slug,
                                      'url',
                                      reply_attachment.url
                                  )
                              FROM
                                  message_attachments AS reply_attachment
                              WHERE
                                  reply_attachment.message_id = original.message_id
                          )
                      END
                  )
              END AS reply
          FROM
              context
              JOIN memberships AS sender ON sender.membership_id = context.membership_id
              JOIN users ON users.user_id = sender.user_id
              LEFT JOIN messages AS original ON original.message_id = context.reply_to_message_id
              AND EXISTS (
                  SELECT
                      1
                  FROM
                      memberships AS original_membership
                  WHERE
                      original_membership.membership_id = original.membership_id
                      AND original_membership.room_id = sender.room_id
              )
              LEFT JOIN memberships AS original_sender ON original_sender.membership_id = original.membership_id
              LEFT JOIN users AS original_user ON original_user.user_id = original_sender.user_id
          WHERE
              original_sender.membership_id IS NULL
              OR original.message_id IS NOT NULL
              OR context.reply_to_message_id IS NULL
          ORDER BY
              context.created_at,
              context.message_id`,
          [userId, roomId, messageId],
        );

        if (result.rows.length === 0) {
          return res.status(404).json({
            error: "Message not found or room access unavailable.",
          });
        }

        return res.json(result.rows);
      } catch (error) {
        console.error("Could not load message context:", error.code ?? "unknown");

        return res.status(500).json({
          error: "Could not load the original message.",
        });
      }
    },
  );

  app.patch(
    "/api/rooms/:roomId/messages/:messageId",
    express.json({ limit: "16kb" }),
    async (req, res) => {
      const userId = req.session?.userId;
      const { roomId, messageId } = req.params;
      if (userId == null) return res.status(401).json({ error: "Not signed in." });
      if (req.get("origin") !== frontendOrigin) {
        return res.status(403).json({ error: "Invalid request origin." });
      }
      if (!isValidId(roomId) || !isValidId(messageId)) {
        return res.status(400).json({ error: "Invalid room or message ID." });
      }
      const { content: raw, expected_edited_at: expected = null } = req.body ?? {};
      if (
        typeof raw !== "string" || raw.length > 2000 || raw.includes("\0") ||
        !raw.isWellFormed() || (expected !== null && typeof expected !== "string") ||
        Object.keys(req.body).some(key => key !== "content" && key !== "expected_edited_at")
      ) {
        return res.status(400).json({ error: "Invalid edit. Use up to 2,000 characters." });
      }
      const content = raw.trim() || null;
      const db = await pool.connect();
      let committed = false;
      try {
        await db.query("BEGIN");
        if (!(await lockSendingUsers(db, userId)) || !(await canDeliver(db, userId, [roomId]))) {
          return res.status(403).json({ error: "This conversation is archived or unavailable." });
        }

        // Lock only the caller's live message in this room. A concurrent delete
        // or edit must finish before we compare the version and charge quota.
        const { rows: [message] } = await db.query(
          `SELECT m.content, m.edited_at, a.message_id IS NOT NULL AS has_gif
           FROM messages m
           JOIN memberships author ON author.membership_id = m.membership_id
           LEFT JOIN message_attachments a ON a.message_id = m.message_id
           WHERE author.user_id = $1 AND author.room_id = $2 AND author.membership_active
             AND m.message_id = $3 AND m.deleted_at IS NULL
           FOR NO KEY UPDATE OF m`,
          [userId, roomId, messageId],
        );
        if (!message) return res.status(404).json({ error: "Message unavailable." });
        if (!(await activeLoginSession(req.session, db))) {
          return res.status(401).json({ error: "Please sign in again." });
        }
        if ((message.edited_at?.toISOString() ?? null) !== expected) {
          return res.status(409).json({ error: "This message changed. Reopen it to edit the latest version." });
        }
        if (!content && !message.has_gif) {
          return res.status(400).json({ error: "Enter some text or delete the message instead." });
        }
        if (content === message.content) return res.status(204).end();

        // Changing a caption does not send the GIF again.
        const denial = await checkSendLimits(db, userId, { content });
        if (denial) {
          await db.query("COMMIT");
          committed = true;
          return sendLimitResponse(res, denial);
        }
        await db.query(
          `UPDATE messages SET content = $2,
             edited_at = greatest(clock_timestamp(), edited_at + interval '1 millisecond')
           WHERE message_id = $1`,
          [messageId, content],
        );
        await finalizeSendLimits(db, userId);
        await db.query("COMMIT");
        committed = true;
      } finally {
        if (!committed) {
          try {
            await db.query("ROLLBACK");
          } catch (error) {
            db.release(error);
            throw error;
          }
        }
        db.release();
      }

      io.to(`room:${roomId}`).emit("messages:changed");
      return res.status(204).end();
    },
  );

  app.delete("/api/rooms/:roomId/messages/:messageId", async (req, res) => {
    const userId = req.session?.userId;
    const { roomId, messageId } = req.params;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    if (!isValidId(roomId) || !isValidId(messageId)) {
      return res.status(400).json({
        error: "Invalid room or message ID.",
      });
    }

    try {
      const result = await pool.query(
        `WITH
            deleted_message AS (
                UPDATE messages AS message
                SET
                    deleted_at = COALESCE(message.deleted_at, now()),
                    edited_at = NULL,
                    content = NULL
                FROM
                    memberships AS author
                WHERE
                    author.membership_id = message.membership_id
                    AND author.user_id = $1
                    AND author.room_id = $2
                    AND author.membership_active = TRUE
                    AND message.message_id = $3
                RETURNING
                    message.message_id
            ),
            deleted_attachment AS (
                DELETE FROM message_attachments AS attachment USING deleted_message
                WHERE
                    attachment.message_id = deleted_message.message_id
                RETURNING
                    attachment.message_id
            )
        SELECT
            message_id
        FROM
            deleted_message`,
        [userId, roomId, messageId],
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: "Message not found or you cannot delete it.",
        });
      }

      void notifyDirectMessages(io, [roomId], userId);
      io.to(`room:${roomId}`).emit("messages:changed");

      return res.status(204).end();
    } catch (error) {
      console.error("Could not delete message:", error.code ?? "unknown");

      return res.status(500).json({
        error: "Could not delete the message.",
      });
    }
  });
  app.post(
    "/api/rooms/:roomId/messages/:messageId/forward",
    express.json(),
    async (req, res) => {
      const userId = req.session?.userId;
      const { roomId, messageId } = req.params;
      const submittedRooms = req.body?.destination_room_ids;

      if (userId == null) {
        return res.status(401).json({ error: "Not signed in." });
      }

      if (!isValidId(roomId) || !isValidId(messageId)) {
        return res.status(400).json({
          error: "Invalid source room or message ID.",
        });
      }

      if (
        !Array.isArray(submittedRooms) ||
        submittedRooms.length === 0 ||
        !submittedRooms.every(isValidId)
      ) {
        return res.status(400).json({
          error: "Choose destination rooms using string IDs.",
        });
      }

      const destinationIds = [...new Set(submittedRooms)];

      let db;
      let transactionOpen = false;
      try {
        db = await pool.connect();
        await db.query("BEGIN");
        transactionOpen = true;
        if (!(await lockSendingUsers(db, userId, messageId))) {
          return res
            .status(403)
            .json({ error: "An active account and nickname are required." });
        }
        const sourceResult = await db.query(
          `SELECT original.content, source_room.type, attachment.gif_slug
           FROM messages AS original
           JOIN memberships AS author ON author.membership_id = original.membership_id
           JOIN users AS source_author ON source_author.user_id = author.user_id
           JOIN rooms AS source_room ON source_room.room_id = author.room_id
           JOIN memberships AS viewer ON viewer.room_id = source_room.room_id
           LEFT JOIN message_attachments AS attachment ON attachment.message_id = original.message_id
           WHERE original.message_id = $3 AND source_room.room_id = $2
             AND viewer.user_id = $1 AND viewer.membership_active = TRUE
             AND original.deleted_at IS NULL AND source_author.deleted_at IS NULL
             AND (original.content IS NOT NULL OR attachment.message_id IS NOT NULL)
           FOR SHARE OF original`,
          [userId, roomId, messageId],
        );
        const source = sourceResult.rows[0];
        if (!source) {
          return res.status(403).json({
            error: "The source message is unavailable for forwarding.",
          });
        }
        if (!(await canDeliver(db, userId, destinationIds, source.type))) {
          return res.status(403).json({
            code: "ROOM_UNAVAILABLE",
            error: "A destination is archived or unavailable. Nothing was forwarded.",
          });
        }
        const denial = await checkSendLimits(db, userId, {
          content: source.content,
          gifKey: source.gif_slug ?? null,
          count: destinationIds.length,
        });
        if (denial) {
          await db.query("COMMIT");
          transactionOpen = false;
          return sendLimitResponse(res, denial);
        }
        const result = await db.query(
          `WITH
              source AS (
                  SELECT
                      original.content,
                      source_room.type,
                      attachment.gif_slug,
                      attachment.url AS gif_url
                  FROM
                      messages AS original
                      JOIN memberships AS author ON author.membership_id = original.membership_id
                      JOIN users AS source_author ON source_author.user_id = author.user_id
                      JOIN rooms AS source_room ON source_room.room_id = author.room_id
                      JOIN memberships AS viewer ON viewer.room_id = source_room.room_id
                      JOIN users AS forwarding_user ON forwarding_user.user_id = viewer.user_id
                      LEFT JOIN message_attachments AS attachment ON attachment.message_id = original.message_id
                  WHERE
                      original.message_id = $3
                      AND source_room.room_id = $2
                      AND viewer.user_id = $1
                      AND viewer.membership_active = TRUE
                      AND forwarding_user.username IS NOT NULL
                      AND forwarding_user.deleted_at IS NULL
                      AND original.deleted_at IS NULL
                      AND source_author.deleted_at IS NULL
                      AND (
                          original.content IS NOT NULL
                          OR attachment.message_id IS NOT NULL
                      )
                  FOR SHARE OF source_author
                ),
                destinations AS (
                  SELECT
                      member.membership_id,
                      destination.room_id
                  FROM
                      memberships AS member
                      JOIN rooms AS destination ON destination.room_id = member.room_id
                  WHERE
                      member.user_id = $1
                      AND member.membership_active = TRUE
                      AND destination.room_id = ANY ($4::bigint[])
                      AND (
                          destination.type = 'dm'
                          OR (
                              destination.type = 'general'
                              AND EXISTS (
                                  SELECT
                                      1
                                  FROM
                                      source
                                  WHERE
                                      type = 'general'
                              )
                          )
                      )
              ),
              saved_messages AS (
                  INSERT INTO
                      messages (
                          membership_id,
                          content,
                          is_forwarded,
                          reply_to_message_id
                      )
                  SELECT
                      destinations.membership_id,
                      source.content,
                      TRUE,
                      NULL
                  FROM
                      source
                      CROSS JOIN destinations
                  WHERE
                      (
                          SELECT
                              count(*)
                          FROM
                              destinations
                      ) = cardinality($4::bigint[])
                  RETURNING
                      message_id,
                      membership_id
              ),
              saved_attachments AS (
                  INSERT INTO
                      message_attachments (message_id, gif_slug, url)
                  SELECT
                      saved_messages.message_id,
                      source.gif_slug,
                      source.gif_url
                  FROM
                      saved_messages
                      CROSS JOIN source
                  WHERE
                      source.gif_slug IS NOT NULL
                  RETURNING
                      message_id
              )
          SELECT
              message_id,
              membership_id
          FROM
              saved_messages`,
          [userId, roomId, messageId, destinationIds],
        );

        if (result.rows.length === 0) {
          return res.status(403).json({
            error:
              "The source message is unavailable or a destination is not allowed.",
          });
        }

        await finalizeSendLimits(db, userId, source.gif_slug != null);
        await db.query("COMMIT");
        transactionOpen = false;
        void notifyDirectMessages(io, destinationIds, userId);
        for (const destinationId of destinationIds) {
          io.to(`room:${destinationId}`).emit("messages:changed", { append: true });
        }

        return res.status(201).json({
          forwarded_count: result.rows.length,
        });
      } catch (error) {
        console.error("Could not forward message:", error.code ?? "unknown");

        return res.status(500).json({
          error: "Could not forward the message.",
        });
      } finally {
        if (db && transactionOpen) {
          try {
            await db.query("ROLLBACK");
          } catch {
            console.error("Could not roll back forwarding.");
          }
        }
        db?.release();
      }
    },
  );
}
