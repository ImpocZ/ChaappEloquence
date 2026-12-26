// auth.js
import { registerSignup } from "./registration.js";
import express from "express";
import { createGoogleOAuth } from "./googleOAuth.js";
import { githubProfile } from "./githubOAuth.js";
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
  const client_id = process.env.GITHUB_CLIENT_ID;
  const client_secret = process.env.GITHUB_CLIENT_SECRET;
  const redirect_uri =
    process.env.GITHUB_CALLBACK_URL ?? "http://localhost:3001/callback";

  const google = createGoogleOAuth();

  app.post("/auth/google/link", async (req, res) => {
    if (req.get("origin") !== new URL(frontendOrigin).origin) {
      return res.status(403).send("Invalid linking request.");
    }

    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).send("Sign in before linking an account.");
    }

    try {
      const result = await pool.query(
        `SELECT 1
          FROM users
          WHERE user_id = $1
          AND deleted_at IS NULL
          AND EXISTS (
           SELECT 1
           FROM auth_accounts
           WHERE user_id = $1
         )`,
        [userId],
      );

      if (result.rows.length === 0) {
        req.session = null;
        return res.status(401).send("Your session is no longer valid.");
      }

      if (!google) {
        return res.status(503).send("Google linking is not configured.");
      }

      const { attempt, url } = google.start();
      req.session.googleAuth = {
        ...attempt,
        mode: "link",
        linkUserId: String(userId),
      };

      return res.redirect(303, url);
    } catch {
      console.error("Could not start Google linking.");
      return res.status(500).send("Could not start account linking.");
    }
  });

  app.get("/auth/google", (req, res) => {
    if (!google) {
      return res.status(503).send("Google sign-in is not configured.");
    }

    const { attempt, url } = google.start();
    req.session.googleAuth = attempt;
    return res.redirect(url);
  });

  app.post("/auth/github/link", async (req, res) => {
    if (req.get("origin") !== new URL(frontendOrigin).origin) {
      return res.status(403).send("Invalid linking request.");
    }

    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).send("Sign in before linking an account.");
    }

    try {
      const result = await pool.query(
        `SELECT 1
        FROM users
        WHERE user_id = $1
          AND deleted_at IS NULL
          AND EXISTS (
           SELECT 1
           FROM auth_accounts
           WHERE user_id = $1
         )`,
        [userId],
      );

      if (result.rows.length === 0) {
        req.session = null;
        return res.status(401).send("Your session is no longer valid.");
      }

      if (!client_id || !client_secret || !redirect_uri) {
        return res.status(503).send("GitHub linking is not configured.");
      }

      const state = randomBytes(32).toString("hex");

      req.session.githubAuth = {
        state,
        expiresAt: Date.now() + 5 * 60 * 1000,
        mode: "link",
        linkUserId: String(userId),
      };

      const url = new URL("https://github.com/login/oauth/authorize");

      url.search = new URLSearchParams({
        client_id,
        redirect_uri,
        scope: "read:user",
        state,
      }).toString();

      return res.redirect(303, url.toString());
    } catch {
      console.error("Could not start GitHub linking.");
      return res.status(500).send("Could not start account linking.");
    }
  });

  app.get("/auth/github", (req, res) => {
    if (!client_id || !client_secret || !redirect_uri) {
      return res.status(503).send("GitHub sign-in is not configured.");
    }
    const state = randomBytes(32).toString("hex");

    req.session.githubAuth = {
      state,
      expiresAt: Date.now() + 5 * 60 * 1000,
    };

    const url = new URL("https://github.com/login/oauth/authorize");

    url.search = new URLSearchParams({
      client_id,
      redirect_uri,
      scope: "read:user",
      state,
    }).toString();

    res.redirect(url.toString());
  });

  app.get("/callback", async (req, res) => {
    const attempt = req.session?.githubAuth;
    const { state, code } = req.query;

    if (
      !attempt ||
      typeof state !== "string" ||
      state !== attempt.state ||
      typeof attempt.expiresAt !== "number" ||
      Date.now() > attempt.expiresAt
    ) {
      return res
        .status(400)
        .send(
          "GitHub sign-in expired or could not be verified. Please try again.",
        );
    }

    delete req.session.githubAuth;

    if (req.query.error) {
      return res
        .status(400)
        .send("GitHub sign-in was cancelled or denied. Please try again.");
    }

    if (typeof code !== "string" || !code) {
      return res.status(400).send("GitHub did not return a sign-in code.");
    }

    let user;
    try {
      user = await githubProfile({
        clientId: client_id,
        clientSecret: client_secret,
        redirectUri: redirect_uri,
        code,
      });
    } catch (error) {
      console.error("Could not verify GitHub sign-in:", error.name);
      return res
        .status(502)
        .send(
          "Could not verify your GitHub account. Please try signing in again.",
        );
    }

    const githubId = String(user.id);
    if (attempt.mode === "link") {
      const currentUserId = req.session?.userId;

      if (
        currentUserId == null ||
        String(currentUserId) !== attempt.linkUserId
      ) {
        return res
          .status(401)
          .send("Your signed-in account changed. Start linking again.");
      }

      try {
        const db = await pool.connect();

        try {
          await db.query("BEGIN");

          const userResult = await db.query(
            `SELECT user_id
         FROM users
         WHERE user_id = $1
           AND EXISTS (
             SELECT 1
             FROM auth_accounts
             WHERE user_id = $1
           )
         FOR UPDATE`,
            [currentUserId],
          );

          if (userResult.rows.length === 0) {
            await db.query("ROLLBACK");
            req.session = null;

            return res.status(401).send("Your account is no longer available.");
          }

          const existingGithub = await db.query(
            `SELECT provider_user_id
         FROM auth_accounts
         WHERE user_id = $1
           AND provider = 'github'`,
            [currentUserId],
          );

          if (
            existingGithub.rows.some(
              (account) => account.provider_user_id !== githubId,
            )
          ) {
            await db.query("ROLLBACK");

            return res
              .status(409)
              .send(
                "Your chat account already has a different GitHub account linked.",
              );
          }

          await db.query(
            `INSERT INTO auth_accounts (
           user_id,
           provider,
           provider_user_id
         )
         VALUES ($1, 'github', $2)
         ON CONFLICT (provider, provider_user_id) DO NOTHING`,
            [currentUserId, githubId],
          );

          const ownerResult = await db.query(
            `SELECT user_id
            FROM auth_accounts
            WHERE provider = 'github'
            AND provider_user_id = $1`,
            [githubId],
          );

          if (String(ownerResult.rows[0]?.user_id) !== String(currentUserId)) {
            await db.query("ROLLBACK");

            return res
              .status(409)
              .send("That GitHub account belongs to another chat account.");
          }

          await db.query("COMMIT");
        } catch (error) {
          await db.query("ROLLBACK");
          throw error;
        } finally {
          db.release();
        }

        return res.redirect(`${frontendOrigin}/chat`);
      } catch {
        console.error("Could not link GitHub account.");

        return res
          .status(500)
          .send("Could not link your GitHub account. Please try again.");
      }
    }
    return signInOrRegister(req, res, "github", githubId, user.avatar_url);
  });

  app.get("/auth/google/callback", async (req, res) => {
    const attempt = req.session?.googleAuth;
    const { state, code } = req.query;

    if (
      !attempt ||
      typeof state !== "string" ||
      state !== attempt.state ||
      typeof attempt.expiresAt !== "number" ||
      Date.now() > attempt.expiresAt
    ) {
      return res
        .status(400)
        .send(
          "Google sign-in expired or could not be verified. Please try again.",
        );
    }

    // This attempt has now been consumed.
    delete req.session.googleAuth;

    if (req.query.error) {
      return res
        .status(400)
        .send("Google sign-in was cancelled or denied. Please try again.");
    }

    if (typeof code !== "string" || !code) {
      return res.status(400).send("Google did not return a sign-in code.");
    }

    if (!google) {
      return res.status(503).send("Google sign-in is not configured.");
    }

    let profile;
    try {
      profile = await google.getProfile(code, attempt.nonce);
    } catch {
      console.error("Could not verify Google sign-in.");

      return res
        .status(502)
        .send(
          "Could not verify your Google account. Please try signing in again.",
        );
    }

    if (attempt.mode === "link") {
      const currentUserId = req.session?.userId;

      if (
        currentUserId == null ||
        String(currentUserId) !== attempt.linkUserId
      ) {
        return res
          .status(401)
          .send("Your signed-in account changed. Start linking again.");
      }

      try {
        const db = await pool.connect();

        try {
          await db.query("BEGIN");

          // Lock the account while updating its linked identities.
          const userResult = await db.query(
            `SELECT user_id
            FROM users
            WHERE user_id = $1
            AND EXISTS (
            SELECT 1
            FROM auth_accounts
            WHERE user_id = $1
           )
         FOR UPDATE`,
            [currentUserId],
          );

          if (userResult.rows.length === 0) {
            await db.query("ROLLBACK");
            req.session = null;

            return res.status(401).send("Your account is no longer available.");
          }

          const existingGoogle = await db.query(
            `SELECT provider_user_id
            FROM auth_accounts
            WHERE user_id = $1
            AND provider = 'google'`,
            [currentUserId],
          );

          if (
            existingGoogle.rows.some(
              (account) => account.provider_user_id !== profile.sub,
            )
          ) {
            await db.query("ROLLBACK");

            return res
              .status(409)
              .send(
                "Your chat account already has a different Google account linked.",
              );
          }

          await db.query(
            `INSERT INTO auth_accounts (
                user_id,
                provider,
                provider_user_id
              )
              VALUES ($1, 'google', $2)
              ON CONFLICT (provider, provider_user_id) DO NOTHING`,
            [currentUserId, profile.sub],
          );

          const ownerResult = await db.query(
            `SELECT user_id
            FROM auth_accounts
            WHERE provider = 'google'
              AND provider_user_id = $1`,
            [profile.sub],
          );

          if (String(ownerResult.rows[0]?.user_id) !== String(currentUserId)) {
            await db.query("ROLLBACK");

            return res
              .status(409)
              .send("That Google account belongs to another chat account.");
          }

          await db.query("COMMIT");
        } catch (error) {
          await db.query("ROLLBACK");
          throw error;
        } finally {
          db.release();
        }

        return res.redirect(`${frontendOrigin}/chat`);
      } catch {
        console.error("Could not link Google account.");

        return res
          .status(500)
          .send("Could not link your Google account. Please try again.");
      }
    }

    return signInOrRegister(req, res, "google", profile.sub, profile.picture);
  });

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
        loginMarker: res.locals.loginMarker,
      });
    } catch (error) {
      console.error("Could not load chat profile:", error.message);
      return res.status(500).json({ error: "Could not load chat profile." });
    }
  });

  app.patch("/api/me/username", express.json(), async (req, res) => {
    const receivedOrigin = req.get("origin");
    const expectedOrigin = new URL(frontendOrigin).origin;

    if (receivedOrigin !== expectedOrigin) {
      console.warn("Rename origin check:", {
        received: receivedOrigin,
        expected: expectedOrigin,
      });

      return res.status(403).json({
        error: "Invalid request origin.",
      });
    }
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const username =
      typeof req.body?.username === "string" ? req.body.username.trim() : "";

    if (!username || username.length > 30) {
      return res.status(400).json({
        error: "Choose a username between 1 and 30 characters.",
      });
    }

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

  app.post("/api/me/username", express.json(), async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const submittedUsername = req.body?.username;
    const username =
      typeof submittedUsername === "string" ? submittedUsername.trim() : "";

    if (username.length === 0 || username.length > 30) {
      return res.status(400).json({
        error: "Choose a username between 1 and 30 characters.",
      });
    }

    try {
      const result = await pool.query(
        `UPDATE users
        SET username = $1
        WHERE user_id = $2 AND username IS NULL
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

      console.error("Could not save username:", error.message);
      return res.status(500).json({ error: "Could not save username." });
    }
  });
}
