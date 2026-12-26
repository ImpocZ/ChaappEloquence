import { readSecret } from "./secrets.js";
import { validateUsername } from "./username.js";
import { registerSignup } from "./registration.js";
import express from "express";
import { createGoogleOAuth } from "./googleOAuth.js";
import { githubProfile, startGitHub } from "./githubOAuth.js";
import {
  approveAction,
  beginVerification,
  deletionApproved,
  linkAccount,
} from "./reauthentication.js";
import {
  createLoginSession,
  revokeLoginSession,
  disconnectLogin,
} from "./loginSessions.js";
import { pool } from "./db.js";
import { randomBytes } from "node:crypto";

export function registerAuthRoutes(app, frontendOrigin, io) {
  async function finishLogin(req, res, userId, asJson = false) {
    try {
      const created = await createLoginSession(req, userId);
      if (!created) {
        req.session = null;
        return res.status(401).send("Your account is no longer available.");
      }
      res.once("finish", () => disconnectLogin(io, created.previousHash));
      if (asJson) return res.status(204).end();
      return res.redirect(`${frontendOrigin}/chat`);
    } catch (error) {
      console.error(
        "Could not create sign-in session:",
        error.code ?? error.name,
      );
      return res
        .status(503)
        .send("Could not start your session. Please try again.");
    }
  }

  const signInOrRegister = registerSignup(app, frontendOrigin, finishLogin);
  const github = {
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: readSecret("GITHUB_CLIENT_SECRET"),
    redirectUri: process.env.GITHUB_CALLBACK_URL ??
      (frontendOrigin.startsWith("https:") ? frontendOrigin + "/callback" : "http://localhost:3001/callback"),
  };
  const google = createGoogleOAuth();
  const providers = {
    github: {
      callback: "/callback",
      configured: Boolean(github.clientId && github.clientSecret && github.redirectUri),
      start: sensitive => startGitHub(github.clientId, github.redirectUri, sensitive),
      async profile(code, attempt) {
        const user = await githubProfile({ ...github, code, verifier: attempt.verifier });
        return { id: String(user.id), avatar: user.avatar_url };
      },
    },
    google: {
      callback: "/auth/google/callback",
      configured: Boolean(google),
      start: () => google.start(),
      async profile(code, attempt) {
        const user = await google.getProfile(code, attempt.nonce);
        return { id: user.sub, avatar: user.picture };
      },
    },
  };

  function denyVerification(res) {
    return res.status(403).send(
      "Verification expired or the account did not match. Return to account settings and try again.",
    );
  }

  // The target provider cannot vouch for the existing chat account.
  function verifyWith(provider, target = null) {
    const action = target ? "link:" + target : "delete";
    return async (req, res) => {
      if (req.get("origin") !== frontendOrigin) {
        return res.status(403).send("Invalid verification request.");
      }
      const login = res.locals.login;
      if (!login) return res.status(401).send("Please sign in again.");
      if (!providers[provider].configured || (target && !providers[target].configured)) {
        return res.status(503).send("Account verification is not configured.");
      }
      const { attempt, url } = providers[provider].start(true);
      if (!await beginVerification(login, provider, action, attempt.state)) {
        return denyVerification(res);
      }
      delete req.session.deleteProof;
      req.session[provider + "Auth"] = {
        ...attempt, mode: "verify", action, userId: login.user_id,
      };
      return res.redirect(303, url);
    };
  }

  async function completeVerification(req, res, provider, profile, attempt) {
    const login = res.locals.login;
    if (attempt.action === "delete") {
      const proof = randomBytes(32).toString("hex");
      if (!await approveAction(login, provider, profile.id, attempt, proof)) {
        return denyVerification(res);
      }
      req.session.deleteProof = proof;
      // The query string only opens the dialog. Deletion still requires a
      // deliberate, same-origin DELETE with the exact current username.
      return res.redirect(frontendOrigin + "/chat?confirm=delete");
    }

    const target = provider === "github" ? "google" : "github";
    if (attempt.action !== "link:" + target || !providers[target].configured) {
      return denyVerification(res);
    }
    const next = providers[target].start(true);
    if (!await approveAction(login, provider, profile.id, attempt, next.attempt.state)) {
      return denyVerification(res);
    }
    req.session[target + "Auth"] = {
      ...next.attempt, mode: "link", userId: login.user_id,
    };
    return res.redirect(next.url);
  }

  app.post("/auth/google/link", verifyWith("github", "google"));
  app.post("/auth/github/link", verifyWith("google", "github"));

  for (const [provider, oauth] of Object.entries(providers)) {
    const key = provider + "Auth";
    app.post(`/auth/${provider}/verify-delete`, verifyWith(provider));

    app.get(`/auth/${provider}`, (req, res) => {
      if (!oauth.configured) return res.status(503).send("Sign-in is not configured.");
      const { attempt, url } = oauth.start(false);
      req.session[key] = { ...attempt, mode: "login" };
      return res.redirect(url);
    });

    app.get(oauth.callback, async (req, res) => {
      const attempt = req.session?.[key];
      const { state, code } = req.query;
      if (!attempt || typeof state !== "string" || state !== attempt.state ||
          typeof attempt.expiresAt !== "number" || Date.now() >= attempt.expiresAt) {
        return res.status(400).send("Sign-in expired or could not be verified. Please try again.");
      }
      delete req.session[key];
      if (req.query.error || typeof code !== "string" || !code) {
        return res.status(400).send("Sign-in was cancelled or denied. Please try again.");
      }
      if (!oauth.configured) return res.status(503).send("Sign-in is not configured.");
      if (attempt.mode !== "login" &&
          (!res.locals.login || attempt.userId !== res.locals.login.user_id)) {
        return res.status(401).send("Your sign-in changed. Please start again.");
      }

      let profile;
      try {
        profile = await oauth.profile(code, attempt);
      } catch {
        return res.status(502).send("Could not verify the provider account. Please try again.");
      }

      switch (attempt.mode) {
        case "login":
          return signInOrRegister(req, res, provider, profile.id, profile.avatar);
        case "verify":
          return completeVerification(req, res, provider, profile, attempt);
        case "link": {
          const status = await linkAccount(res.locals.login, provider, profile.id, state);
          if (status === 403) return denyVerification(res);
          if (status === 409) {
            return res.status(409).send("That account conflicts with an existing sign-in.");
          }
          return res.redirect(frontendOrigin + "/chat");
        }
        default:
          return denyVerification(res);
      }
    });
  }

  app.post("/api/logout", async (req, res) => {
    // Use browser Fetch Metadata when available, otherwise verify Origin.
    const site = req.get("sec-fetch-site");
    const allowed = site == null
      ? req.get("origin") === new URL(frontendOrigin).origin
      : site === "same-origin";
    if (!allowed) {
      return res.status(403).json({ error: "Invalid logout request." });
    }

    try {
      const hash = await revokeLoginSession(req.session);
      req.session = null;
      res.once("finish", () => disconnectLogin(io, hash));
      return res.status(204).end();
    } catch (error) {
      console.error("Could not revoke session:", error.code ?? error.name);
      return res
        .status(503)
        .json({ error: "Could not log out. Please try again." });
    }
  });

  app.get("/api/me", async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "not authed" });
    }

    try {
      const result = await pool.query(
        `SELECT
          users.username,
          users.avatar_url,
          ARRAY(
            SELECT accounts.provider::text
            FROM auth_accounts AS accounts
            WHERE accounts.user_id = users.user_id
            ORDER BY accounts.provider::text
          ) AS linked_providers
        FROM users
        WHERE users.user_id = $1`,
        [userId],
      );

      const profile = result.rows[0];

      if (!profile) {
        req.session = null;
        return res.status(401).json({ error: "not authed" });
      }

      return res.json({
        username: profile.username,
        avatar: profile.avatar_url,
        linkedProviders: profile.linked_providers,
        deletionVerified: await deletionApproved(res.locals.login, req.session.deleteProof),
        loginMarker: res.locals.loginMarker,
      });
    } catch (error) {
      console.error("Could not load chat profile:", error.code ?? "unknown");
      return res.status(500).json({ error: "Could not load chat profile." });
    }
  });

  app.patch("/api/me/username", express.json(), async (req, res) => {
    const receivedOrigin = req.get("origin");
    const expected = new URL(frontendOrigin);
    const fetchSite = req.get("sec-fetch-site");

    // Codespaces may forward a same-origin PATCH with a loopback Origin.
    const codespaceRequest =
      expected.protocol === "https:" &&
      expected.hostname.endsWith(".app.github.dev") &&
      receivedOrigin === `http://localhost:${process.env.PORT ?? "3001"}` &&
      fetchSite === "same-origin";

    if (receivedOrigin !== expected.origin && !codespaceRequest) {
      console.warn("Rename origin check:", {
        received: receivedOrigin,
        expected: expected.origin,
        fetchSite,
      });
      return res.status(403).json({ error: "Invalid request origin." });
    }

    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const { username, error } = validateUsername(req.body?.username);
    if (error) return res.status(400).json({ error });

    try {
      const result = await pool.query(
        `UPDATE users
        SET username = $1
        WHERE user_id = $2
        AND deleted_at IS NULL
        AND username IS NOT NULL
        AND EXISTS (
           SELECT 1
           FROM auth_accounts
           WHERE user_id = $2
         )
        RETURNING username`,
        [username, userId],
      );

      if (result.rows.length === 0) {
        return res.status(401).json({
          error: "Your account is unavailable. Please sign in again.",
        });
      }

      return res.json(result.rows[0]);
    } catch (error) {
      if (
        error.code === "23505" &&
        error.constraint === "users_username_case_insensitive"
      ) {
        return res.status(409).json({
          error: "That username is already taken.",
        });
      }

      console.error("Could not change username:", error.code);

      return res.status(500).json({
        error: "Could not change your username. Please try again.",
      });
    }
  });

  app.post("/api/me/username", express.json({ limit: "2kb" }), async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const { username, error } = validateUsername(req.body?.username);
    if (error) return res.status(400).json({ error });

    try {
      const result = await pool.query(
        `UPDATE users
        SET username = $1
        WHERE user_id = $2 AND username IS NULL AND deleted_at IS NULL
        RETURNING username`,
        [username, userId],
      );

      if (result.rows.length === 0) {
        return res
          .status(409)
          .json({ error: "Could not set an initial username." });
      }

      return res.json(result.rows[0]);
    } catch (error) {
      if (
        error.code === "23505" &&
        error.constraint === "users_username_case_insensitive"
      ) {
        return res
          .status(409)
          .json({ error: "That username is already taken." });
      }

      console.error("Could not save username:", error.code ?? "unknown");
      return res.status(500).json({ error: "Could not save username." });
    }
  });
}
