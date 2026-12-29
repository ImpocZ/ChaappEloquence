import { configureSessions } from "./sessionPolicy.js";
import { handleRequestError, securityHeaders } from "./httpSecurity.js";
import { limitAccountRequests, limitSignIn } from "./requestLimits.js";
import express from "express";
import {
  activeLoginSession,
  loginMarker,
  requireTabLogin,
} from "./loginSessions.js";
import cors from "cors";
import { createServer } from "node:http";
import { once } from "node:events";
import { assertDatabaseRole, pool } from "./db.js";
import { registerAuthRoutes } from "./auth.js";
import { registerRoomRoutes } from "./rooms.js";
import { registerMessageRoutes } from "./messages.js";
import { setupRealtime } from "./realtime.js";
import { fileURLToPath } from "node:url";
import { registerDirectMessageRoutes } from "./directMessages.js";
import { registerGifRoutes } from "./gifs.js";
import { registerAccountRoutes } from "./accounts.js";

const app = express();

const { frontendOrigin, sessionMiddleware } = configureSessions(app);

app.disable("x-powered-by");
app.use(securityHeaders(frontendOrigin));
app.use(["/api", "/auth", "/callback"], (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use(cors({ origin: frontendOrigin, credentials: true }));
limitSignIn(app);
app.use(sessionMiddleware);

app.use(async (req, res, next) => {
  const userId = req.session?.userId;

  if (userId == null) return next();

  try {
    const session = await activeLoginSession(req.session);
    if (session) {
      res.locals.login = session;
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
  // Only the profile bootstrap can discover the current login.
  if (req.method === "GET" && req.path === "/me") return next();
  return requireTabLogin(req, res, next);
});
app.post(
  ["/auth/google/link", "/auth/github/link", "/auth/google/verify-delete", "/auth/github/verify-delete"],
  express.urlencoded({ extended: false, limit: "1kb", parameterLimit: 4 }),
  requireTabLogin,
);
limitAccountRequests(app);

const httpServer = createServer(app);
const io = setupRealtime(httpServer, sessionMiddleware, frontendOrigin);

registerAccountRoutes(app, io, frontendOrigin);
registerGifRoutes(app);
registerAuthRoutes(app, frontendOrigin, io);
registerRoomRoutes(app, io);
registerMessageRoutes(app, io, frontendOrigin);
registerDirectMessageRoutes(app, io);

const frontendDirectory = fileURLToPath(new URL("../dist/", import.meta.url));
const frontendIndex = fileURLToPath(
  new URL("../dist/index.html", import.meta.url),
);

app.use(express.static(frontendDirectory));

app.get(["/", "/chat", "/terms", "/privacy", "/join", "/about", "/support"], (req, res) => {
  res.sendFile(frontendIndex);
});
app.use((_req, _res, next) => next({ status: 404 }));
app.use(handleRequestError);

// Tests use the same startup checks on a temporary loopback port.
export async function startServer(port = Number(process.env.PORT ?? 3001), host = "0.0.0.0") {
  await assertDatabaseRole(pool, "eloquence_runtime");
  httpServer.listen(port, host);
  await once(httpServer, "listening");
  return httpServer.address().port;
}

export async function stopServer() {
  // Socket.IO also stops HTTP and waits for in-flight requests to finish.
  await io.close();
  await pool.end();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const port = await startServer();
    console.log(`Server listening on port ${port}`);
    let stopping = false;
    const shutdown = () => {
      if (stopping) return;
      stopping = true;
      stopServer().catch(() => {
        console.error("Could not shut down cleanly.");
        process.exitCode = 1;
      });
    };
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  } catch (error) {
    console.error("Could not start server:", error.code ?? "unknown");
    await pool.end();
    process.exitCode = 1;
  }
}
