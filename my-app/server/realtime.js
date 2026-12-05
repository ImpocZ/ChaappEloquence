// Socket.io
import { Server } from "socket.io";
import { pool } from "./db.js";

export function setupRealtime(httpServer, sessionMiddleware, frontendOrigin) {
  const io = new Server(httpServer, {
    cors: {
      origin: frontendOrigin,
      credentials: true,
    },
  });

  io.engine.use(sessionMiddleware);

  io.use(async (socket, next) => {
    const userId = socket.request.session?.userId;
    const roomId = socket.handshake.auth.roomId;

    if (userId == null) {
      return next(new Error("Not signed in."));
    }

    socket.data.userId = String(userId);

    // A user notification connection does not request a conversation.
    if (roomId === undefined) {
      return next();
    }

    if (
      typeof roomId !== "string" ||
      !/^[1-9]\d{0,18}$/.test(roomId) ||
      BigInt(roomId) > 9223372036854775807n
    ) {
      return next(new Error("Invalid room ID."));
    }

    try {
      const result = await pool.query(
        `SELECT 1
         FROM memberships
         WHERE user_id = $1
           AND room_id = $2
           AND membership_active = TRUE`,
        [userId, roomId],
      );

      if (result.rows.length === 0) {
        return next(new Error("Active room membership is required."));
      }

      socket.data.roomId = roomId;
      return next();
    } catch (error) {
      console.error("Could not check socket membership:", error.message);
      return next(new Error("Could not join the room."));
    }
  });

  io.on("connection", async (socket) => {
    try {
      await socket.join(`user:${socket.data.userId}`);

      if (socket.data.roomId) {
        await socket.join(`room:${socket.data.roomId}`);
        socket.emit("room:ready");
      } else {
        socket.emit("user:ready");
      }
    } catch (error) {
      console.error("Could not join socket channels:", error.message);
      socket.disconnect(true);
    }
  });

  return io;
}
