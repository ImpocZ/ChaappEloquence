import express from "express";
import { pool } from "./db.js";

export function registerRoomRoutes(app, io) {
  app.post("/api/rooms/:roomId/read", express.json(), async (req, res) => {
    const userId = req.session?.userId;
    const { roomId } = req.params;
    const messageId = req.body?.message_id;
    if (userId == null) return res.sendStatus(401);
    if (
      ![roomId, messageId].every(
        (id) =>
          typeof id === "string" &&
          /^[1-9]\d{0,18}$/.test(id) &&
          BigInt(id) <= 9223372036854775807n,
      )
    ) {
      return res.status(400).json({ error: "Invalid room or message ID." });
    }
    try {
      // Only a real message in this DM can advance this member's position.
      const result = await pool.query(
        `UPDATE memberships mine
         SET last_read_message_id = GREATEST(mine.last_read_message_id, msg.message_id)
         FROM rooms r, memberships sender, messages msg
         WHERE mine.user_id = $1 AND mine.room_id = $2 AND mine.membership_active
           AND r.room_id = mine.room_id AND r.type = 'dm'
           AND sender.room_id = r.room_id AND msg.membership_id = sender.membership_id
           AND msg.message_id = $3`,
        [userId, roomId, messageId],
      );
      if (!result.rowCount) return res.sendStatus(403);
      io.to(`user:${userId}`).emit("dm:changed");
      return res.status(204).end();
    } catch (error) {
      console.error("Could not save reading position:", error.code);
      return res.sendStatus(500);
    }
  });

  app.get("/api/rooms", async (req, res) => {
    const userId = req.session?.userId;

    if (!userId) {
      return res.status(401).json({ error: "Sign in required." });
    }

    try {
      const result = await pool.query(
        `
          SELECT
            r.room_id,
            r.type,
            CASE
              WHEN r.type = 'dm' THEN COALESCE(peer.username, 'Deleted user')
              ELSE r.name
            END AS name,
            peer.avatar_url AS avatar,
            peer.user_id AS peer_user_id,
            (r.type = 'dm' AND peer.user_id IS NULL) AS archived,
            (r.type = 'dm' AND peer.user_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM messages unread
              WHERE unread.membership_id = peer.membership_id
                AND unread.deleted_at IS NULL
                AND unread.message_id > mine.last_read_message_id
            )) AS has_unread
          FROM memberships AS mine
          JOIN rooms AS r ON r.room_id = mine.room_id
          LEFT JOIN LATERAL (
            SELECT u.username, other.membership_id,
                   CASE WHEN u.deleted_at IS NULL THEN u.user_id END AS user_id,
                   CASE WHEN u.deleted_at IS NULL THEN u.avatar_url END AS avatar_url
            FROM memberships AS other
            JOIN users AS u ON u.user_id = other.user_id
            WHERE other.room_id = r.room_id
              AND other.user_id <> mine.user_id
              AND (other.membership_active OR u.deleted_at IS NOT NULL)
            ORDER BY other.membership_id
            LIMIT 1
          ) AS peer ON r.type = 'dm'
          WHERE mine.user_id = $1
            AND mine.membership_active = TRUE
          ORDER BY r.created_at, r.room_id
        `,
        [userId],
      );

      const channels = result.rows
        .filter((room) => room.peer_user_id != null)
        .map((room) => `online:${room.peer_user_id}`);
      // An empty Socket.IO room list would select everyone.
      const sockets = channels.length
        ? await io.in(channels).fetchSockets()
        : [];
      const online = new Set(sockets.map((socket) => socket.data.userId));
      for (const room of result.rows) {
        if (room.type === "dm")
          room.online = online.has(String(room.peer_user_id));
      }
      res.json(result.rows);
    } catch (error) {
      console.error("Could not load rooms:", error.code ?? "unknown");
      res.status(500).json({ error: "Could not load rooms." });
    }
  });
}
