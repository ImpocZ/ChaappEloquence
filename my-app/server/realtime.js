import { Server } from "socket.io";
import { pool } from "./db.js";
import { accountWait, peerLimit } from "./requestLimits.js";
import {
  activeLoginSession,
  loginMarker,
  sessionChannel,
} from "./loginSessions.js";

// Only notification sockets count. Changing rooms must not toggle presence.
async function updateContacts(io, userId) {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT peer.user_id
       FROM memberships mine
       JOIN rooms r ON r.room_id = mine.room_id AND r.type = 'dm'
       JOIN memberships peer ON peer.room_id = mine.room_id
       WHERE mine.user_id = $1 AND peer.user_id <> mine.user_id
         AND mine.membership_active AND peer.membership_active`,
      [userId],
    );
    if (!rows.length) return;
    const online = (await io.in(`online:${userId}`).fetchSockets()).length > 0;
    io.to(rows.map((row) => `online:${row.user_id}`)).emit("presence:changed", {
      userId,
      online,
    });
  } catch (error) {
    console.error("Could not update DM presence:", error.code ?? "unknown");
  }
}

export function setupRealtime(httpServer, sessionMiddleware, frontendOrigin) {
  const limitHandshakes = peerLimit(180);
  const io = new Server(httpServer, {
    allowRequest(req, done) {
      const wait = limitHandshakes(req.socket.remoteAddress);
      done(wait ? "Too many connections." : null, !wait);
    },
    cors: {
      origin: frontendOrigin,
      credentials: true,
    },
  });

  io.engine.use((req, res, next) => {
    // Same-origin polling GETs may omit Origin. Browser WebSockets include it.
    const origin = req.headers.origin;
    if ((origin !== undefined || req.headers.upgrade) && origin !== frontendOrigin) {
      return next(new Error("Invalid connection origin."));
    }
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  io.engine.use(sessionMiddleware);

  io.use(async (socket, next) => {
    const userId = socket.request.session?.userId;
    const roomId = socket.handshake.auth.roomId;

    const changed = () => {
      const error = new Error("Please sign in again.");
      error.data = { code: "SESSION_CHANGED" };
      next(error);
    };
    if (userId == null) return changed();

    try {
      const session = await activeLoginSession(socket.request.session);
      if (
        !session ||
        socket.handshake.auth.loginMarker !== loginMarker(session)
      ) {
        return changed();
      }
      const wait = await accountWait(session.user_id, "socket");
      if (wait) {
        const error = new Error("Too many connections. Please try again later.");
        error.data = { code: "REQUEST_LIMIT", retry_after: wait };
        return next(error);
      }
      socket.data.userId = String(session.user_id);
      socket.data.sessionHash = session.token_hash;
      socket.data.expiresAt = new Date(session.expires_at).getTime();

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
      console.error("Could not check socket access:", error.code ?? "unknown");
      return next(new Error("Could not connect to chat."));
    }
  });

  io.on("connection", async (socket) => {
    try {
      await socket.join(sessionChannel(socket.data.sessionHash));
      await socket.join(`user:${socket.data.userId}`);

      if (socket.data.roomId) {
        await socket.join(`room:${socket.data.roomId}`);
      }

      // Cover deletion occurring while this connection was joining.
      if (
        !(await activeLoginSession(socket.request.session)) ||
        !socket.connected
      ) {
        socket.disconnect(true);
        return;
      }

      const expire = () => {
        socket.emit("session:expired");
        socket.disconnect(true);
      };
      const remaining = socket.data.expiresAt - Date.now();
      if (remaining <= 0) return expire();
      const expiryTimer = setTimeout(expire, remaining);
      // Revocations in another backend process are detected within 15 seconds.
      let checking = false;
      const checkTimer = setInterval(async () => {
        if (checking || !socket.connected) return;
        checking = true;
        try {
          if (!(await activeLoginSession(socket.request.session))) expire();
        } catch {
          socket.disconnect(true);
        } finally {
          checking = false;
        }
      }, 15000);
      expiryTimer.unref?.();
      checkTimer.unref?.();
      socket.once("disconnect", () => {
        clearTimeout(expiryTimer);
        clearInterval(checkTimer);
      });

      if (socket.data.roomId) {
        socket.emit("room:ready");
      } else {
        const userId = socket.data.userId;
        await socket.join(`online:${userId}`);
        if (!socket.connected) return;
        socket.once("disconnect", () => updateContacts(io, userId));
        void updateContacts(io, userId);
        socket.emit("user:ready");
      }
    } catch (error) {
      console.error("Could not join socket channels:", error.code ?? "unknown");
      socket.disconnect(true);
    }
  });

  return io;
}
