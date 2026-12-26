import { readSecret } from "./secrets.js";
import { randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

export function createGoogleOAuth() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = readSecret("GOOGLE_CLIENT_SECRET");
  const redirectUri = process.env.GOOGLE_CALLBACK_URL;
  if (!clientId || !clientSecret || !redirectUri) return null;

  const client = new OAuth2Client({ clientId, clientSecret, redirectUri });

  // Sign-in and linking each need a fresh attempt, even in the same browser.
  function start() {
    const state = randomBytes(32).toString("hex");
    const nonce = randomBytes(32).toString("hex");
    const url = client.generateAuthUrl({
      scope: ["openid", "profile"],
      state,
      nonce,
      prompt: "select_account",
    });

    return {
      url,
      attempt: { state, nonce, expiresAt: Date.now() + 5 * 60 * 1000 },
    };
  }

  async function getProfile(code, expectedNonce) {
    if (typeof expectedNonce !== "string" || !expectedNonce) {
      throw new Error("Missing Google sign-in nonce.");
    }

    const { tokens } = await client.getToken(code);
    if (!tokens?.id_token) {
      throw new Error("Missing Google identity token.");
    }

    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: clientId,
    });
    const profile = ticket.getPayload();
    if (
      typeof profile?.sub !== "string" ||
      !profile.sub ||
      profile.nonce !== expectedNonce
    ) {
      throw new Error("Invalid Google identity.");
    }

    return { sub: profile.sub, picture: profile.picture };
  }

  return { start, getProfile };
}
