import { Server } from "socket.io";
import { pool } from "./db.js";

async function accountIsActive(userId) {
  const result = await pool.query(
    `SELECT 1
     FROM users
     WHERE user_id = $1
       AND deleted_at IS NULL`,
    [userId],
  );

  return result.rows.length > 0;
}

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

    try {
      if (!(await accountIsActive(userId))) {
        return next(new Error("Your account is no longer available."));
      }

      socket.data.userId = String(userId);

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
      console.error("Could not check socket access:", error.message);
      return next(new Error("Could not connect to chat."));
    }
  });

  io.on("connection", async socket => {
    try {
      await socket.join(`user:${socket.data.userId}`);

      if (socket.data.roomId) {
        await socket.join(`room:${socket.data.roomId}`);
      }

      // Cover deletion occurring while this connection was joining.
      if (!(await accountIsActive(socket.data.userId))) {
        socket.disconnect(true);
        return;
      }

      if (socket.data.roomId) {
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