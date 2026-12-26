import express from "express";
import { createHash, randomBytes } from "node:crypto";
import { pool } from "./db.js";

const TERMS_VERSION = "2026-12-26";

async function joinGeneral(db, userId) {
  await db.query(
    `INSERT INTO memberships (user_id, room_id)
     SELECT $1, room_id FROM rooms WHERE type = 'general'
     ON CONFLICT (user_id, room_id) DO NOTHING`,
    [userId],
  );
}

export function registerSignup(app, frontendOrigin, finishLogin) {
  function pending(req) {
    const attempt = req.session?.registration;
    return attempt?.expiresAt > Date.now() ? attempt : null;
  }

  app.get("/auth/registration", (req, res) => {
    res.set("Cache-Control", "no-store");
    const attempt = pending(req);
    if (!attempt)
      return res.status(410).json({ error: "Please sign in again." });
    return res.json({
      provider: attempt.provider,
      challenge: attempt.challenge,
      version: TERMS_VERSION,
    });
  });

  app.post(
    "/auth/registration",
    express.json({ limit: "2kb" }),
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      const site = req.get("sec-fetch-site");
      const allowed =
        site == null
          ? req.get("origin") === new URL(frontendOrigin).origin
          : site === "same-origin";
      const attempt = pending(req);
      if (
        !allowed ||
        !attempt ||
        req.get("X-Registration") !== attempt.challenge
      ) {
        return res
          .status(403)
          .json({
            error: "This sign-up has expired or changed. Sign in again.",
          });
      }
      if (req.body?.accepted !== true || req.body.version !== TERMS_VERSION) {
        return res
          .status(400)
          .json({ error: "Read and accept the current Terms and Conditions." });
      }

      let db;
      let userId;
      try {
        db = await pool.connect();
        await db.query("BEGIN");
        const result = await db.query(
          "INSERT INTO users (avatar_url) VALUES ($1) RETURNING user_id",
          [attempt.avatar],
        );
        userId = result.rows[0].user_id;
        await db.query(
          `INSERT INTO terms_acceptances (user_id, terms_version, registration_hash)
         VALUES ($1, $2, $3)`,
          [
            userId,
            TERMS_VERSION,
            createHash("sha256").update(attempt.challenge).digest("hex"),
          ],
        );
        await db.query(
          `INSERT INTO auth_accounts (user_id, provider, provider_user_id)
         VALUES ($1, $2, $3)`,
          [userId, attempt.provider, attempt.providerId],
        );
        await joinGeneral(db, userId);
        await db.query("COMMIT");
      } catch (error) {
        if (db) await db.query("ROLLBACK").catch(() => {});
        if (error.code === "23505") {
          return res
            .status(409)
            .json({
              error: "This sign-up was already completed. Sign in again.",
            });
        }
        console.error("Could not register account:", error.code);
        return res
          .status(500)
          .json({ error: "Could not create your account. Try again." });
      } finally {
        db?.release();
      }
      delete req.session.registration;
      return finishLogin(req, res, userId, true);
    },
  );

  // Called only after a provider has verified the identity. Never accept profile
  // fields from the registration form or change the account-linking flow.
  return async function signInOrRegister(
    req,
    res,
    provider,
    providerId,
    avatar,
  ) {
    try {
      const result = await pool.query(
        `SELECT user_id FROM auth_accounts
         WHERE provider = $1 AND provider_user_id = $2`,
        [provider, providerId],
      );
      const account = result.rows[0];
      if (account) {
        await joinGeneral(pool, account.user_id);
        return finishLogin(req, res, account.user_id);
      }
      // cookie-session signs this short-lived profile. No OAuth tokens go here.
      req.session.registration = {
        provider,
        providerId,
        avatar:
          typeof avatar === "string" && avatar.length <= 1024 ? avatar : null,
        expiresAt: Date.now() + 10 * 60 * 1000,
        challenge: randomBytes(32).toString("hex"),
      };
      return res.redirect(frontendOrigin + "/join");
    } catch (error) {
      console.error("Could not finish sign-in:", error.code);
      return res
        .status(500)
        .send("Could not complete sign-in. Please try again.");
    }
  };
}
