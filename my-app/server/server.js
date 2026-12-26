// Main handler
import "dotenv/config";
import express from "express";
import {
  activeLoginSession,
  loginMarker,
  requireTabLogin,
  SESSION_MAX_AGE,
} from "./loginSessions.js";
import session from "cookie-session";
import cors from "cors";
import { createServer } from "node:http";
import { pool } from "./db.js";
import { registerAuthRoutes } from "./auth.js";
import { registerRoomRoutes } from "./rooms.js";
import { registerMessageRoutes } from "./messages.js";
import { setupRealtime } from "./realtime.js";
import { fileURLToPath } from "node:url";
import { registerDirectMessageRoutes } from "./directMessages.js";
import { registerGifRoutes } from "./gifs.js";
import { registerAccountRoutes } from "./accounts.js";

const app = express();

const port = Number(process.env.PORT ?? 3001);
const frontendOrigin = process.env.FRONTEND_ORIGIN ?? "http://localhost:5173";

const sessionMiddleware = session({
  name: "auth",
  keys: [process.env.SECRET_KEY1, process.env.SECRET_KEY2],
  httpOnly: true,
  maxAge: SESSION_MAX_AGE,
});

app.use(sessionMiddleware);
app.use(cors({ origin: frontendOrigin, credentials: true }));

app.use(async (req, res, next) => {
  const userId = req.session?.userId;

  if (userId == null) return next();

  try {
    const session = await activeLoginSession(req.session);
    if (session) {
      res.locals.loginMarker = loginMarker(session);
    } else if (req.path.startsWith("/api/")) {
      // A late response from an old tab must not overwrite the new cookie.
      return res.status(401).json({ error: "Please sign in again." });
    } else {
      delete req.session.userId;
      delete req.session.sessionToken;
    }

    return next();
  } catch {
    console.error("Could not validate account session.");

    return res.status(503).json({
      error: "Could not check your session. Please try again.",
    });
  }
});

app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  // Only the profile bootstrap can discover the current login.
  if (req.method === "GET" && req.path === "/me") return next();
  return requireTabLogin(req, res, next);
});
app.post(
  ["/auth/google/link", "/auth/github/link"],
  express.urlencoded({ extended: false, limit: "1kb" }),
  requireTabLogin,
);

const httpServer = createServer(app);
const io = setupRealtime(httpServer, sessionMiddleware, frontendOrigin);

registerAccountRoutes(app, io, frontendOrigin);
registerGifRoutes(app);
registerAuthRoutes(app, frontendOrigin, io);
registerRoomRoutes(app, io);
registerMessageRoutes(app, io);
registerDirectMessageRoutes(app, io);

const frontendDirectory = fileURLToPath(new URL("../dist/", import.meta.url));
const frontendIndex = fileURLToPath(
  new URL("../dist/index.html", import.meta.url),
);

app.use(express.static(frontendDirectory));

app.get(["/", "/chat", "/terms", "/privacy", "/join", "/about", "/support"], (req, res) => {
  res.sendFile(frontendIndex);
});

async function startServer() {
  try {
    const result = await pool.query("SELECT current_database() AS database");
    console.log("Connected to PostgreSQL:", result.rows[0].database);

    httpServer.listen(port, "0.0.0.0", () => {
      console.log(`Server listening on port ${port}`);
    });
  } catch (error) {
    console.error("Could not connect to PostgreSQL:", error.message);
    await pool.end();
    process.exitCode = 1;
  }
}

startServer();
