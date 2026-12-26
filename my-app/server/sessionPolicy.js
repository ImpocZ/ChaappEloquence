import { isIP } from "node:net";
import session from "cookie-session";
import { SESSION_MAX_AGE } from "./loginSessions.js";
import { readSecret } from "./secrets.js";

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function proxyAddresses(origin, configured) {
  if (!configured?.trim()) {
    // The local Codespaces tunnel or Vite proxy connects over loopback.
    return origin.hostname.endsWith(".app.github.dev") ? ["127.0.0.1", "::1"] : [];
  }
  return configured.split(",").map(entry => {
    const value = entry.trim();
    const [address, bits, extra] = value.split("/");
    const family = isIP(address);
    if (!family || extra !== undefined || (bits !== undefined &&
        (!/^[1-9]\d*$/.test(bits) || Number(bits) > (family === 4 ? 32 : 128)))) {
      throw new Error("TRUSTED_PROXIES requires explicit IP addresses or restricted CIDRs.");
    }
    return value;
  });
}

export function configureSessions(app, env = process.env) {
  if (env.NODE_ENV === "production" && !env.FRONTEND_ORIGIN) {
    throw new Error("Production requires FRONTEND_ORIGIN.");
  }
  const origin = new URL(env.FRONTEND_ORIGIN ?? "http://localhost:5173");
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("FRONTEND_ORIGIN must be the public origin only.");
  }
  const secure = origin.protocol === "https:";
  if (!secure && !(origin.protocol === "http:" && localHosts.has(origin.hostname))) {
    throw new Error("Use HTTPS for non-local FRONTEND_ORIGIN.");
  }
  if (secure) {
    for (const callback of [env.GITHUB_CALLBACK_URL, env.GOOGLE_CALLBACK_URL]) {
      if (callback && new URL(callback).origin !== origin.origin) {
        throw new Error("OAuth callbacks must use the public HTTPS origin.");
      }
    }
  }
  const proxies = proxyAddresses(origin, env.TRUSTED_PROXIES);
  app.set("trust proxy", proxies.length ? proxies : false);
  const trust = app.get("trust proxy fn");

  const cookies = session({
    name: secure ? "__Host-auth" : "auth",
    keys: [
      readSecret("SECRET_KEY1", { required: true }),
      readSecret("SECRET_KEY2", { required: true }),
    ],
    secure,
    httpOnly: true,
    sameSite: "lax", // Send the signed state on top-level OAuth GET callbacks.
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });

  // Express and Engine.IO share this check. Engine.IO receives a raw Node
  // request, so Express's req.secure getter isn't available on that path.
  function sessionMiddleware(req, res, next) {
    if (!secure && !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host)) {
      return next(Object.assign(new Error("Local HTTP only."), { status: 403 }));
    }
    if (secure) {
      const viaIngress = trust(req.socket.remoteAddress, 0) &&
        req.headers["x-forwarded-proto"] === "https";
      if (!req.socket.encrypted && !viaIngress) {
        return next(Object.assign(new Error("HTTPS required."), { status: 403 }));
      }
      if (req.protocol === undefined) req.protocol = "https";
    }
    return cookies(req, res, next);
  }

  return { frontendOrigin: origin.origin, sessionMiddleware };
}
