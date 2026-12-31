import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, mock, test } from "node:test";
import { OAuth2Client } from "google-auth-library";
import { io as connect } from "socket.io-client";
import { initializeSchema, startTestDatabase } from "./postgres.js";

const localFetch = globalThis.fetch;
let stopDatabase, server, pool, base, owner;
let nextIdentity = 100;

before(async () => {
  stopDatabase = startTestDatabase();
  // Only the test browser uses the real fetch, always against the loopback server.
  mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://github.com/login/oauth/access_token") {
      return Response.json({ access_token: JSON.parse(options.body).code });
    }
    if (url === "https://api.github.com/user") {
      return Response.json({ id: options.headers.Authorization.slice(7) });
    }
    throw new Error("Unmocked provider request");
  });
  mock.method(OAuth2Client.prototype, "getToken", async code => ({ tokens: { id_token: code } }));
  mock.method(OAuth2Client.prototype, "verifyIdToken", async ({ idToken, audience }) => {
    assert.equal(audience, process.env.GOOGLE_CLIENT_ID);
    return { getPayload: () => ({ sub: "google-account", nonce: idToken }) };
  });

  owner = await initializeSchema();
  ({ pool } = await import("../server/db.js"));
  server = await import("../server/server.js");
  const port = await server.startServer(0, "127.0.0.1");
  base = "http://127.0.0.1:" + port;
});

after(async () => {
  try {
    await owner?.end();
    if (server) await server.stopServer();
    else await pool?.end();
  } finally {
    mock.restoreAll();
    stopDatabase?.();
  }
});

// Keep the signed cookie and per-tab marker separate, as in the Vue client.
async function request(tab, method, path, status, body, headers = {}) {
  const response = await localFetch(base + path, {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
    headers: {
      Origin: process.env.FRONTEND_ORIGIN,
      ...tab.cookie && { Cookie: tab.cookie },
      ...tab.marker && { "X-Eloquence-Session": tab.marker },
      ...body && { "Content-Type": "application/json" },
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) tab.cookie = cookies.map(c => c.split(";")[0]).join("; ");
  const text = await response.text();
  const expected = Array.isArray(status) ? status : [status];
  assert.ok(expected.includes(response.status),
    method + " " + path.split("?")[0] + " returned " + response.status + ", expected " + expected);
  if (response.headers.has("location")) return new URL(response.headers.get("location"));
  if (response.headers.get("content-type")?.includes("application/json")) return JSON.parse(text);
}

async function github(tab, id) {
  const start = await request(tab, "GET", "/auth/github", 302);
  const state = start.searchParams.get("state");
  assert.ok(state);
  return request(tab, "GET", "/callback?state=" + state + "&code=" + id, 302);
}

function githubCallback(start, identity) {
  assert.equal(start.origin, "https://github.com");
  assert.equal(start.searchParams.get("prompt"), "select_account");
  assert.equal(start.searchParams.get("code_challenge_method"), "S256");
  assert.equal(start.searchParams.get("code_challenge").length, 43);
  return "/callback?state=" + start.searchParams.get("state") + "&code=" + identity;
}

async function verifyGithub(tab, action) {
  const start = await request(tab, "POST", action, 303);
  return request(tab, "GET", githubCallback(start, tab.identity), 302);
}

async function approveDeletion(tab) {
  const redirect = await verifyGithub(tab, "/auth/github/verify-delete");
  assert.equal(redirect.pathname + redirect.search, "/chat?confirm=delete");
  assert.equal((await request(tab, "GET", "/api/me", 200)).deletionVerified, true);
}

async function signup() {
  const tab = { identity: String(++nextIdentity), name: "person" + nextIdentity };
  const redirect = await github(tab, tab.identity);
  assert.equal(redirect.pathname, "/join");
  const pending = await request(tab, "GET", "/auth/registration", 200);
  await request(tab, "POST", "/auth/registration", 204,
    { accepted: true, version: pending.version }, { "X-Registration": pending.challenge });
  tab.marker = (await request(tab, "GET", "/api/me", 200)).loginMarker;
  assert.ok(tab.marker);
  return tab;
}

async function account() {
  const tab = await signup();
  await request(tab, "POST", "/api/me/username", 200, { username: tab.name });
  const result = await pool.query("SELECT user_id FROM users WHERE username = $1", [tab.name]);
  tab.id = result.rows[0].user_id;
  return tab;
}

async function invite(sender, recipient) {
  const dm = await request(sender, "POST", "/api/dms/invitations", 201, {
    recipient_id: recipient.id,
  });
  return dm.room_id;
}

function socket(t, tab, roomId, origin = process.env.FRONTEND_ORIGIN) {
  const client = connect(base, {
    transports: ["websocket"], forceNew: true, reconnection: false,
    extraHeaders: { Cookie: tab.cookie, Origin: origin },
    auth: { loginMarker: tab.marker, roomId },
  });
  t.after(() => client.disconnect());
  return client;
}

function event(client, name) {
  return once(client, name, { signal: AbortSignal.timeout(3000) });
}

test("anonymous API requests and an unverified OAuth callback are rejected", async () => {
  await request({}, "GET", "/api/me", 401);
  await request({}, "GET", "/api/rooms", 401);
  const tab = {};
  await request(tab, "GET", "/auth/github", 302);
  await request(tab, "GET", "/callback?state=wrong&code=123", 400);
  await request(tab, "GET", "/api/me", 401);
});

test("registration needs its challenge and explicit acceptance of current terms", async () => {
  const tab = {};
  await github(tab, ++nextIdentity);
  const pending = await request(tab, "GET", "/auth/registration", 200);
  const terms = { accepted: true, version: pending.version };
  const headers = { "X-Registration": pending.challenge };
  await request(tab, "POST", "/auth/registration", 403, terms);
  await request(tab, "POST", "/auth/registration", 400, { ...terms, accepted: false }, headers);
  await request(tab, "POST", "/auth/registration", 400, { ...terms, version: "old" }, headers);
  await request(tab, "GET", "/api/me", 401);
});

test("Google linking validates origin, nonce and unique ownership", async () => {
  const owner = await account();
  const other = await account();
  await request(owner, "POST", "/auth/google/link", 403, undefined, { Origin: "https://invalid.test" });
  async function link(tab, expected, mismatch = false) {
    const start = await verifyGithub(tab, "/auth/google/link");
    assert.equal(start.origin, "https://accounts.google.com");
    const code = mismatch ? "incorrect" : start.searchParams.get("nonce");
    await request(tab, "GET", "/auth/google/callback?state=" + start.searchParams.get("state") +
      "&code=" + code, expected);
  }
  await link(owner, 502, true);
  await link(owner, 302);
  await link(other, 409);
  assert.deepEqual((await request(owner, "GET", "/api/me", 200)).linkedProviders, ["github", "google"]);
  assert.deepEqual((await request(other, "GET", "/api/me", 200)).linkedProviders, ["github"]);
});

test("a replacement login invalidates the old cookie and rejects a stale tab marker", async () => {
  const tab = await account();
  const previous = { ...tab };
  assert.equal((await github(tab, tab.identity)).pathname, "/chat");
  await request(previous, "GET", "/api/me", 401);
  const changed = await request(tab, "GET", "/api/rooms", 409);
  assert.equal(changed.code, "SESSION_CHANGED");
  tab.marker = (await request(tab, "GET", "/api/me", 200)).loginMarker;
  await request(tab, "GET", "/api/rooms", 200);
});

test("expired sessions lose both HTTP and Socket.IO access", async t => {
  const tab = await account();
  await owner.query("UPDATE auth_sessions SET expires_at = now() WHERE user_id = $1", [tab.id]);
  await request(tab, "GET", "/api/me", 401);
  const [error] = await event(socket(t, tab), "connect_error");
  assert.equal(error.data.code, "SESSION_CHANGED");
});

test("logout revokes the login and disconnects its live notification socket", async t => {
  const tab = await account();
  const previous = { ...tab };
  const client = socket(t, tab);
  await event(client, "user:ready");
  await request(tab, "POST", "/api/logout", 403, undefined, { Origin: "https://invalid.test" });
  const disconnected = event(client, "disconnect");
  await request(tab, "POST", "/api/logout", 204);
  await disconnected;
  await request(previous, "GET", "/api/rooms", 401);
});

test("only the recipient can activate a DM and only active members join its socket", async t => {
  const sender = await account(), recipient = await account(), outsider = await account();
  const room = await invite(sender, recipient);
  const respond = "/api/dms/invitations/" + room + "/respond";
  await request(sender, "GET", "/api/rooms/" + room + "/messages", 403);
  await request(sender, "POST", respond, 404, { decision: "accepted" });
  await event(socket(t, recipient, room), "connect_error");
  await request(recipient, "POST", respond, 200, { decision: "accepted" });
  await event(socket(t, recipient, room), "room:ready");
  await event(socket(t, outsider, room), "connect_error");
  const [error] = await event(socket(t, { ...sender, marker: "stale" }, room), "connect_error");
  assert.equal(error.data.code, "SESSION_CHANGED");
});

test("history, search, context, replies, forwarding and deletion enforce room permissions", async () => {
  const sender = await account(), recipient = await account(), outsider = await account();
  const room = await invite(sender, recipient);
  await request(recipient, "POST", "/api/dms/invitations/" + room + "/respond", 200,
    { decision: "accepted" });
  const history = "/api/rooms/" + room + "/messages";
  const saved = await request(sender, "POST", history, 201, { content: "private" });
  const message = history + "/" + saved.message_id;
  await request(outsider, "GET", history, 403);
  await request(outsider, "GET", history + "/search?q=private", 403);
  await request(outsider, "GET", message + "/context", 404);
  await request(outsider, "POST", history, 403, { content: "hello" });
  await request(recipient, "DELETE", message, 404);
  await request(sender, "POST", message + "/forward", 403, { destination_room_ids: ["1"] });
  await request(sender, "POST", "/api/rooms/1/messages", 403,
    { content: "reply", reply_to_message_id: saved.message_id });
  await request(sender, "DELETE", message, 204);
  assert.equal((await request(recipient, "GET", history, 200))[0].content, null);
});

test("deletion requires confirmation and revokes all logins for the account", async () => {
  const tab = await account();
  const second = {};
  await github(second, tab.identity);
  await request(second, "GET", "/api/me", 200);
  await request(tab, "DELETE", "/api/me", 400, { confirmation: "wrong" });
  const previous = { ...tab };
  await approveDeletion(tab);
  await request(tab, "DELETE", "/api/me", 204, { confirmation: "DELETE " + tab.name });
  await request(previous, "GET", "/api/me", 401);
  await request(second, "GET", "/api/me", 401);
});

test("message authors remain the same DM recipients after rename and username reuse", async () => {
  const author = await account(), reader = await account(), other = await account();
  const history = "/api/rooms/1/messages";
  const message = await request(author, "POST", history, 201, { content: "hello" });
  const page = await request(reader, "GET", history, 200);
  const oldMessage = page.find(row => row.message_id === message.message_id);
  assert.equal(oldMessage.author_user_id, author.id);
  assert.equal(oldMessage.is_own, false);
  await request(author, "PATCH", "/api/me/username", 200, { username: "renamed" });
  await request(other, "PATCH", "/api/me/username", 200, { username: author.name });
  const context = await request(reader, "GET", history + "/" + message.message_id + "/context", 200);
  assert.equal(context.find(row => row.message_id === message.message_id).author_user_id, author.id);
  const lookup = "/api/dms/user?user_id=";
  const person = await request(reader, "GET", lookup + oldMessage.author_user_id, 200);
  assert.equal(person.username, "renamed");
  assert.equal(person.user_id, author.id);
  await request(reader, "GET", lookup + reader.id, 404);
  await request(reader, "GET", lookup + "9223372036854775808", 400);
  await request(reader, "GET", "/api/dms/user?username=" + author.name, 400);
  const matches = await request(reader, "GET", "/api/dms/users?search=" + author.name, 200);
  assert.equal(matches[0].user_id, other.id);
  await approveDeletion(author);
  await request(author, "DELETE", "/api/me", 204, { confirmation: "DELETE renamed" });
  await request(reader, "GET", lookup + author.id, 404);
  await request(other, "PATCH", history + "/" + message.message_id, 404, { content: "changed" });
  await request(author, "PATCH", history + "/" + message.message_id, 401, { content: "changed" });
  const refreshed = await request(reader, "GET", history, 200);
  assert.equal(refreshed.find(row => row.message_id === message.message_id).author_user_id, null);
});

test("a database outage during validation fails closed and the next request can recover", async t => {
  const tab = await account();
  t.mock.method(console, "error", () => {});
  t.mock.method(pool, "query", async () => { throw new Error("offline"); }, { times: 1 });
  const result = await request(tab, "GET", "/api/rooms", 503);
  assert.equal(result.error, "Could not check your session. Please try again.");
  await request(tab, "GET", "/api/rooms", 200);
});

test("PostgreSQL closing idle and checked-out connections leaves the pool usable", { timeout: 5000 }, async t => {
  const logged = t.mock.method(console, "error", () => {});
  for (const checkedOut of [false, true]) {
    const client = await pool.connect();
    // PostgreSQL itself closes only this test connection after a short idle period.
    const closed = new Promise(resolve => client.once("end", resolve));
    try {
      await client.query("SET idle_session_timeout = '100ms'");
      if (!checkedOut) client.release();
      await closed;
    } finally {
      if (checkedOut) client.release();
    }
    assert.equal((await pool.query("SELECT 1 AS ok")).rows[0].ok, 1);
  }
  assert.equal(logged.mock.callCount(), 2);
  for (const call of logged.mock.calls) {
    assert.deepEqual(call.arguments, ["PostgreSQL connection lost:", "57P05"]);
  }
});

const gifRoom = "/api/rooms/1/messages";
const gifBody = { gif_slug: "fixture" };

test("edits require a current login, the original author and the exact active room", async t => {
  const author = await account(), peer = await account(), outsider = await account();
  const room = await invite(author, peer);
  await request(peer, "POST", "/api/dms/invitations/" + room + "/respond", 200,
    { decision: "accepted" });
  const history = "/api/rooms/" + room + "/messages";
  const original = await request(author, "POST", history, 201, { content: "before" });
  const path = history + "/" + original.message_id;
  const edit = { content: "  after  " };
  await request({}, "PATCH", path, 401, edit);
  await request({ ...author, marker: "stale" }, "PATCH", path, 409, edit);
  await request(author, "PATCH", path, 403, edit, { Origin: "https://other.invalid" });
  await request(peer, "PATCH", path, 404, edit);
  await request(outsider, "PATCH", path, 403, edit);
  await request(author, "PATCH", gifRoom + "/" + original.message_id, 404, edit);
  await request(author, "PATCH", history + "/9223372036854775808", 400, edit);
  for (const body of [
    {}, { content: "  " }, { content: 42 }, { content: "x".repeat(2001) },
    { content: "bad\0text" }, { content: "\ud800" }, { ...edit, membership_id: peer.id },
    { ...edit, gif_slug: "other" }, { ...edit, reply_to_message_id: original.message_id },
    { ...edit, edited_at: null }, { ...edit, deleted_at: null },
  ]) await request(author, "PATCH", path, 400, body);
  await request(author, "PATCH", path, 413, { content: "x".repeat(17000) });
  await request(author, "PATCH", path, 204, { content: " before " });
  const [unmodified] = await request(peer, "GET", history, 200);
  assert.equal(unmodified.edited_at, null);
  assert.equal(unmodified.content, "before");

  await request(peer, "POST", history, 201, { content: "reply", reply_to_message_id: original.message_id });
  const client = socket(t, peer, room);
  await event(client, "room:ready");
  const changed = event(client, "messages:changed");
  await request(author, "PATCH", path, 204, edit);
  assert.deepEqual(await changed, []);
  const [updated, reply] = await request(peer, "GET", history, 200);
  assert.equal(updated.content, "after");
  assert.ok(updated.edited_at);
  assert.equal(updated.created_at, original.created_at);
  assert.equal(updated.author_user_id, author.id);
  assert.equal(reply.reply.content, updated.content);
  assert.ok(reply.reply.edited_at);
  assert.deepEqual(await request(peer, "GET", path + "/context", 200), [updated, reply]);
  const hits = await request(peer, "GET", history + "/search?q=after", 200);
  assert.equal(hits.items[0].edited_at, updated.edited_at);
  const [older] = await request(peer, "GET", history + "?before=" + reply.message_id, 200);
  assert.deepEqual(older, updated);
  await request(author, "DELETE", path, 204);
  await request(author, "PATCH", path, 404, edit);
  const [deleted, quoted] = await request(peer, "GET", history, 200);
  assert.equal(deleted.content, null);
  assert.equal(deleted.edited_at, null);
  assert.equal(quoted.reply.content, null);
  await approveDeletion(author);
  await request(author, "DELETE", "/api/me", 204, { confirmation: "DELETE " + author.name });
  await request(peer, "PATCH", history + "/" + reply.message_id, 403, edit);
});

test("concurrent edits reject stale drafts and enforce request and sending limits", async () => {
  const author = await account();
  const saved = await request(author, "POST", gifRoom, 201, { content: "first" });
  const path = gifRoom + "/" + saved.message_id;
  const latest = async () => (await request(author, "GET", path + "/context", 200))
    .find(row => row.message_id === saved.message_id);
  const results = await Promise.all(["second", "third"].map(content =>
    request(author, "PATCH", path, [204, 409], { content, expected_edited_at: null })));
  assert.equal(results.filter(result => result?.error).length, 1);
  const updated = await latest();
  assert.ok(updated.edited_at);
  const body = { content: "x".repeat(2000), expected_edited_at: updated.edited_at };
  await request(author, "PATCH", path, 204, body);
  const newest = await latest();
  assert.equal(newest.content, body.content);
  assert.notEqual(newest.edited_at, updated.edited_at);
  assert.equal((await gifCounts(author)).reservations, 3);

  const edit = { content: "blocked", expected_edited_at: newest.edited_at };
  await pool.query("UPDATE user_send_limits SET blocked_until = now() + interval '1 minute' WHERE user_id = $1", [author.id]);
  assert.equal((await request(author, "PATCH", path, 429, edit)).code, "SPAM_TIMEOUT");
  await setCounter(author, "editMessage");
  assert.equal((await request(author, "PATCH", path, 429, edit)).code, "REQUEST_LIMIT");
  assert.deepEqual(await latest(), newest);
});

test("editing a GIF caption preserves the attachment and does not call the provider", async t => {
  const tab = await account();
  const provider = t.mock.method(globalThis, "fetch", verifiedGif);
  const saved = await request(tab, "POST", gifRoom, 201, gifBody);
  const path = gifRoom + "/" + saved.message_id;
  await request(tab, "PATCH", path, 204, { content: "caption" });
  const [captioned] = (await request(tab, "GET", gifRoom, 200)).slice(-1);
  assert.equal(captioned.content, "caption");
  await request(tab, "PATCH", path, 204, { content: "", expected_edited_at: captioned.edited_at });
  const [cleared] = (await request(tab, "GET", gifRoom, 200)).slice(-1);
  assert.equal(cleared.content, null);
  assert.deepEqual(cleared.attachment, saved.attachment);
  assert.equal(provider.mock.callCount(), 1);
  await pool.query("UPDATE memberships SET membership_active = FALSE WHERE user_id = $1", [tab.id]);
  await request(tab, "PATCH", path, 403, { content: "unavailable" });
});


function verifiedGif() {
  const gif = { type: "gif", slug: "fixture",
    file: { md: { gif: { url: "https://images.invalid/fixture.gif" } } } };
  return Response.json({ result: true, data: { data: [gif] } });
}

async function gifCounts(tab) {
  const { rows } = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM send_rate_events WHERE user_id = $1) AS reservations,
       (SELECT count(*)::int FROM user_send_limits
        WHERE user_id = $1 AND last_gif_at IS NOT NULL) AS cooldowns,
       (SELECT count(*)::int FROM messages JOIN memberships USING (membership_id)
        WHERE user_id = $1) AS messages,
       (SELECT count(*)::int FROM message_attachments
        JOIN messages USING (message_id) JOIN memberships USING (membership_id)
        WHERE user_id = $1) AS attachments`, [tab.id]);
  return rows[0];
}

const empty = { reservations: 0, cooldowns: 0, messages: 0, attachments: 0 };
const delivered = { reservations: 1, cooldowns: 1, messages: 1, attachments: 1 };

test("unauthorized GIFs never reach the provider, and verification failures consume no quota", async t => {
  const tab = await account();
  const provider = t.mock.method(globalThis, "fetch", () => new Response(null, { status: 503 }));
  await request(tab, "POST", "/api/rooms/98765/messages", 403, gifBody);
  assert.equal(provider.mock.callCount(), 0);
  await request(tab, "POST", gifRoom, 502, gifBody);
  provider.mock.mockImplementation(() => Response.json({ result: true, data: { data: [] } }));
  await request(tab, "POST", gifRoom, 400, gifBody);
  assert.deepEqual(await gifCounts(tab), empty);
  provider.mock.mockImplementation(verifiedGif);
  const saved = await request(tab, "POST", gifRoom, 201, gifBody);
  assert.equal(saved.attachment.url, "https://images.invalid/fixture.gif");
  await request(tab, "POST", gifRoom, 429, gifBody);
  assert.equal(provider.mock.callCount(), 3);
  assert.deepEqual(await gifCounts(tab), delivered);
});

test("concurrent GIFs release every client during verification and commit exactly once", async t => {
  const tab = await account();
  const barrier = Promise.withResolvers();
  let requests = 0, busy;
  const timer = setTimeout(barrier.resolve, 2000);
  t.after(() => clearTimeout(timer));
  t.mock.method(globalThis, "fetch", async () => {
    if (++requests === 2) {
      busy = pool.totalCount - pool.idleCount;
      barrier.resolve();
    }
    await barrier.promise;
    return verifiedGif();
  });
  const send = () => request(tab, "POST", gifRoom, [201, 429], gifBody);
  const results = await Promise.all([send(), send()]);
  assert.equal(requests, 2);
  assert.equal(busy, 0);
  assert.equal(results.filter(row => row.code === "GIF_COOLDOWN").length, 1);
  assert.equal(results.filter(row => row.attachment?.slug === "fixture").length, 1);
  assert.deepEqual(await gifCounts(tab), delivered);
});

test("a membership change during GIF verification prevents delivery", async t => {
  const tab = await account();
  t.mock.method(globalThis, "fetch", async () => {
    await pool.query("UPDATE memberships SET membership_active = FALSE WHERE user_id = $1", [tab.id]);
    return verifiedGif();
  });
  await request(tab, "POST", gifRoom, 403, gifBody);
  assert.deepEqual(await gifCounts(tab), empty);
});

test("a logout during GIF verification prevents the final reservation", async t => {
  const tab = await account();
  t.mock.method(globalThis, "fetch", async () => {
    await request({ ...tab }, "POST", "/api/logout", 204);
    return verifiedGif();
  });
  await request(tab, "POST", gifRoom, 401, gifBody);
  assert.deepEqual(await gifCounts(tab), empty);
});

test("expired OAuth state cannot complete sign-in", async t => {
  const tab = {};
  const start = await request(tab, "GET", "/auth/github", 302);
  const state = start.searchParams.get("state");
  const later = Date.now() + 6 * 60_000;
  t.mock.method(Date, "now", () => later);
  await request(tab, "GET", "/callback?state=" + state + "&code=123", 400);
  await request(tab, "GET", "/auth/registration", 410);
  await request(tab, "GET", "/api/me", 401);
});

test("a reply target deleted during GIF verification cancels the entire send", async t => {
  const author = await account(), sender = await account();
  const original = await request(author, "POST", gifRoom, 201, { content: "original" });
  t.mock.method(globalThis, "fetch", async () => {
    await request(author, "DELETE", gifRoom + "/" + original.message_id, 204);
    return verifiedGif();
  });
  await request(sender, "POST", gifRoom, 403, {
    ...gifBody, reply_to_message_id: original.message_id,
  });
  assert.deepEqual(await gifCounts(sender), empty);
});

test("the preliminary GIF check preserves a newly issued spam timeout", async t => {
  const tab = await account();
  const provider = t.mock.method(globalThis, "fetch", verifiedGif);
  for (let i = 0; i < 9; i++) {
    await request(tab, "POST", gifRoom, 201, { content: "repeated" });
  }
  const denied = await request(tab, "POST", gifRoom, 429, { ...gifBody, content: "repeated" });
  assert.equal(denied.code, "SPAM_TIMEOUT");
  assert.equal(provider.mock.callCount(), 0);
  const blocked = await request(tab, "POST", gifRoom, 429, { content: "different" });
  assert.equal(blocked.code, "SPAM_TIMEOUT");
  assert.deepEqual(await gifCounts(tab), { ...empty, reservations: 9, messages: 9 });
});

test("signup and rename normalize names consistently, reject hidden text and reserve system names", async () => {
  const tab = await signup();
  const path = "/api/me/username";
  for (const username of ["\u200b", "Deleted_user_123", "Ｓｙｓｔｅｍ", "a\nb", "a\u202Eb"]) {
    await request(tab, "POST", path, 400, { username });
  }
  const created = await request(tab, "POST", path, 200, { username: "  Rene\u0301e   Čapek " });
  assert.equal(created.username, "Renée Čapek");
  const other = await signup();
  await request(other, "POST", path, 409, { username: "renée Čapek" });
  await request(tab, "PATCH", path, 400, { username: "Admin" });
  await request(tab, "PATCH", path, 400, { username: "a\u0000b" });
  const renamed = await request(tab, "PATCH", path, 200, { username: "Ｊana 珍" });
  assert.equal(renamed.username, "Jana 珍");
});

test("HTTP headers cover unauthenticated responses, local sockets and HTTPS deployments", async () => {
  const response = await localFetch(base + "/api/me");
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "same-origin");
  assert.equal(response.headers.get("strict-transport-security"), null);
  const csp = response.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self' ws:\/\/localhost:5173/);
  assert.match(csp, /form-action 'self' https:\/\/github.com https:\/\/accounts.google.com/);
  assert.match(response.headers.get("permissions-policy"), /microphone=\(self\)/);
  await response.text();

  const { securityHeaders } = await import("../server/httpSecurity.js");
  const headers = {};
  securityHeaders("https://chat.example.test")({}, {
    set(key, value) {
      if (typeof key === "string") headers[key] = value;
      else Object.assign(headers, key);
    },
  }, () => {});
  assert.match(headers["Content-Security-Policy"], /wss:\/\/chat.example.test/);
  assert.equal(headers["Strict-Transport-Security"], "max-age=31536000");
});

test("only the documentation PDF allows same-origin framing", async () => {
  for (const path of ["/eloquence-dokumentace.pdf", "/about", "/other.pdf"]) {
    const { headers } = await localFetch(base + path, { method: "HEAD" });
    const documentation = path === "/eloquence-dokumentace.pdf";
    assert.equal(headers.get("x-frame-options"), documentation ? "SAMEORIGIN" : "DENY");
    assert.match(headers.get("content-security-policy"),
      documentation ? /frame-ancestors 'self'/ : /frame-ancestors 'none'/);
  }
});

test("parser failures and unknown endpoints return safe JSON without the request or stack trace", async () => {
  for (const [body, status, message] of [
    ['{"private-example":', 400, "Invalid request."],
    [JSON.stringify({ data: "x".repeat(2200) }), 413, "Request body is too large."],
  ]) {
    const response = await localFetch(base + "/auth/registration", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: message });
  }
  const tab = await account();
  assert.deepEqual(await request(tab, "GET", "/api/missing", 404), { error: "Not found." });
});

test("peer limits isolate addresses and allow requests again after one minute", async () => {
  const { peerLimit } = await import("../server/requestLimits.js");
  const check = peerLimit(2);
  assert.equal(check("first", 0), 0);
  assert.equal(check("first", 100), 0);
  assert.equal(check("first", 1100), 59);
  assert.equal(check("other", 1100), 0);
  assert.equal(check("first", 60_000), 0);
});

async function setCounter(tab, category, remaining = 0) {
  const { perMinute } = await import("../server/requestLimits.js");
  await pool.query(
    `INSERT INTO request_limits (user_id, category, hits, window_end)
     VALUES ($1, $2, $3, now() + interval '1 minute')
     ON CONFLICT (user_id, category) DO UPDATE SET hits = excluded.hits, window_end = excluded.window_end`,
    [tab.id, category, perMinute[category] - remaining],
  );
}

test("concurrent searches share one account limit, separate users and categories remain available", async () => {
  const tab = await account(), other = await account();
  await setCounter(tab, "search", 1);
  const path = "/api/rooms/1/messages/search?q=hello";
  const get = () => localFetch(base + path, {
    headers: { Cookie: tab.cookie, "X-Eloquence-Session": tab.marker },
  });
  const responses = await Promise.all([get(), get()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 429]);
  const limited = responses.find(r => r.status === 429);
  const denial = await limited.json();
  assert.equal(denial.code, "REQUEST_LIMIT");
  assert.ok(denial.retry_after >= 1 && denial.retry_after <= 60);
  assert.equal(limited.headers.get("retry-after"), String(denial.retry_after));
  await responses.find(r => r.status === 200).text();
  await request(other, "GET", path, 200);
  await request(tab, "GET", "/api/dms/users?search=a", 200);
  await pool.query("UPDATE request_limits SET window_end = now() WHERE user_id = $1", [tab.id]);
  await request(tab, "GET", path, 200);
});

test("limited requests stop before provider access or mutations, while account closure clears counters", async t => {
  const tab = await account();
  const provider = t.mock.method(globalThis, "fetch", verifiedGif);
  for (const category of ["people", "username", "deleteMessage", "gifs", "verifyGif"]) {
    await setCounter(tab, category);
  }
  await request(tab, "GET", "/api/dms/user?user_id=1", 429);
  await request(tab, "GET", "/api/dms/users?search=person", 429);
  await request(tab, "PATCH", "/api/me/username", 429, { username: "later" });
  await request(tab, "DELETE", gifRoom + "/1", 429);
  await request(tab, "GET", "/api/gifs", 429);
  await request(tab, "POST", gifRoom, 429, gifBody);
  assert.equal(provider.mock.callCount(), 0);
  provider.mock.restore();
  assert.deepEqual(await gifCounts(tab), empty);
  await approveDeletion(tab);
  await request(tab, "DELETE", "/api/me", 204, { confirmation: "DELETE " + tab.name });
  const counters = await pool.query("SELECT 1 FROM request_limits WHERE user_id = $1", [tab.id]);
  assert.equal(counters.rowCount, 0);
});

test("socket admission rejects other origins and returns a retry delay for account throttling", async t => {
  const tab = await account();
  await event(socket(t, tab, undefined, "https://unrelated.test"), "connect_error");
  await setCounter(tab, "socket");
  const [error] = await event(socket(t, tab), "connect_error");
  assert.equal(error.data.code, "REQUEST_LIMIT");
  assert.ok(error.data.retry_after > 0);
  await request(tab, "POST", "/api/logout", 204);
});

test("secret files accept one trailing newline and reject missing, empty or conflicting sources", async t => {
  const { readSecret } = await import("../server/secrets.js");
  const { writeFileSync } = await import("node:fs");
  const name = "ELOQUENCE_TEST_VALUE";
  const file = process.env.PGHOST + "/test-secret";
  t.after(() => {
    delete process.env[name];
    delete process.env[name + "_FILE"];
  });
  process.env[name + "_FILE"] = file;
  assert.throws(() => readSecret(name), { message: "Could not read ELOQUENCE_TEST_VALUE_FILE." });
  writeFileSync(file, "\n");
  assert.throws(() => readSecret(name), /Missing or empty/);
  writeFileSync(file, "fixture-value\n");
  assert.equal(readSecret(name), "fixture-value");
  assert.equal(process.env[name], undefined);
  process.env[name] = "conflicting";
  assert.throws(() => readSecret(name), /Configure either/);
});

test("the browser account-link form can submit its marker and follow a provider redirect", async () => {
  const tab = await account();
  const response = await localFetch(base + "/auth/google/link", {
    method: "POST",
    headers: { Origin: process.env.FRONTEND_ORIGIN, Cookie: tab.cookie },
    body: new URLSearchParams({ loginMarker: tab.marker }),
    redirect: "manual",
  });
  assert.equal(response.status, 303);
  assert.equal(new URL(response.headers.get("location")).origin, "https://github.com");
  assert.equal(response.headers.get("cache-control"), "no-store");
  await response.text();
});

test("unexpected request failures are contained and their details stay private", async t => {
  const tab = await account();
  const original = pool.query.bind(pool);
  const logs = t.mock.method(console, "error", () => {});
  t.mock.method(pool, "query", async (text, ...params) => {
    if (text.includes("INSERT INTO request_limits")) throw new Error("private diagnostic");
    return original(text, ...params);
  });
  const result = await request(tab, "GET", "/api/dms/users?search=private", 500);
  assert.deepEqual(result, { error: "Could not complete the request." });
  assert.deepEqual(logs.mock.calls.at(-1).arguments, ["Request failed with status", 500]);
});

test("same-origin polling can open a notification socket without an Origin header", async t => {
  const tab = await account();
  const client = connect(base, {
    transports: ["polling"], forceNew: true, reconnection: false,
    extraHeaders: { Cookie: tab.cookie },
    auth: { loginMarker: tab.marker },
  });
  t.after(() => client.disconnect());
  await event(client, "user:ready");
});

test("throttled sockets retry only for the current login and mounted conversation", async t => {
  const { EventEmitter } = await import("node:events");
  const { bindLogin, loginMarker } = await import("../src/composables/tabLogin.js");
  const client = new EventEmitter();
  client.connect = t.mock.fn();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  loginMarker.value = "current";
  const unbind = bindLogin(client);
  const denial = { data: { code: "REQUEST_LIMIT", retry_after: 2 } };
  client.emit("connect_error", denial);
  t.mock.timers.tick(1999);
  assert.equal(client.connect.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(client.connect.mock.callCount(), 1);
  client.emit("connect_error", denial);
  loginMarker.value = "changed";
  t.mock.timers.tick(2000);
  loginMarker.value = "current";
  client.emit("connect_error", denial);
  unbind();
  t.mock.timers.tick(2000);
  assert.equal(client.connect.mock.callCount(), 1);
  loginMarker.value = "";
});

test("the runtime role cannot manage the schema, extend sessions or read the migration ledger", async () => {
  const { assertDatabaseRole } = await import("../server/db.js");
  await assertDatabaseRole(pool, "eloquence_runtime");
  await assertDatabaseRole(owner, "eloquence_migrator");
  await assert.rejects(assertDatabaseRole(owner, "eloquence_runtime"), { code: "DATABASE_ROLE_MISMATCH" });
  await assert.rejects(assertDatabaseRole(pool, "eloquence_migrator"), { code: "DATABASE_ROLE_MISMATCH" });
  for (const sql of [
    "CREATE TABLE public.permission_test (id int)",
    "SELECT * FROM schema_migrations",
    "SELECT * FROM terms_acceptances",
    "UPDATE auth_sessions SET expires_at = now() WHERE false",
    "UPDATE messages SET membership_id = 1 WHERE false",
    "UPDATE messages SET created_at = now() WHERE false",
    "UPDATE auth_accounts SET provider_user_id = '' WHERE false",
    "DELETE FROM users WHERE false",
  ]) {
    await assert.rejects(pool.query(sql), { code: "42501" });
  }
  await owner.query("GRANT UPDATE (membership_id) ON messages TO eloquence_runtime");
  try {
    await assert.rejects(assertDatabaseRole(pool, "eloquence_runtime"), { code: "DATABASE_ROLE_MISMATCH" });
  } finally {
    await owner.query("REVOKE UPDATE (membership_id) ON messages FROM eloquence_runtime");
  }
  await owner.query("GRANT SELECT ON schema_migrations TO eloquence_runtime");
  try {
    await assert.rejects(assertDatabaseRole(pool, "eloquence_runtime"), { code: "DATABASE_ROLE_MISMATCH" });
  } finally {
    await owner.query("REVOKE SELECT ON schema_migrations FROM eloquence_runtime");
  }
  await assertDatabaseRole(pool, "eloquence_runtime");
  const { rows } = await owner.query("SELECT count(*)::int AS applied FROM schema_migrations");
  assert.equal(rows[0].applied, 14);
});

test("production cookies require HTTPS and a trusted proxy, with a localhost exception", async t => {
  const { configureSessions } = await import("../server/sessionPolicy.js");
  const { default: express } = await import("express");
  const config = { NODE_ENV: "production", FRONTEND_ORIGIN: "https://chat.test" };
  assert.throws(() => configureSessions(express(), { NODE_ENV: "production" }), /FRONTEND_ORIGIN/);
  assert.throws(() => configureSessions(express(), { FRONTEND_ORIGIN: "http://chat.test" }), /HTTPS/);
  assert.throws(() => configureSessions(express(), {
    ...config, GITHUB_CALLBACK_URL: "http://chat.test/callback",
  }), /public HTTPS origin/);
  assert.throws(() => configureSessions(express(), {
    ...config, GOOGLE_CALLBACK_URL: "https://different.test/auth/google/callback",
  }), /public HTTPS origin/);
  for (const invalid of ["true", "1", "0.0.0.0/0", "::/0", "127.0.0.1/33"]) {
    assert.throws(() => configureSessions(express(), { ...config, TRUSTED_PROXIES: invalid }), /TRUSTED_PROXIES/);
  }
  async function endpoint(env) {
    const app = express();
    const { sessionMiddleware } = configureSessions(app, env);
    app.use(sessionMiddleware);
    app.get("/", (req, res) => {
      req.session.example = true;
      res.end();
    });
    app.use((err, req, res, next) => res.status(err.status).end());
    const http = app.listen(0, "127.0.0.1");
    await once(http, "listening");
    t.after(() => http.close());
    return proto => localFetch("http://127.0.0.1:" + http.address().port, {
      headers: proto ? { "X-Forwarded-Proto": proto } : {},
    });
  }
  const local = await endpoint({ ...config, FRONTEND_ORIGIN: "http://localhost:3001" });
  const denied = await endpoint(config);
  const trusted = await endpoint({ ...config, TRUSTED_PROXIES: "127.0.0.1/32, ::1" });
  const forwarded = await endpoint({ ...config, FRONTEND_ORIGIN: "https://demo-5173.app.github.dev" });
  for (const response of [await denied("https"), await trusted(), await trusted("https,http")]) {
    assert.equal(response.status, 403);
    assert.deepEqual(response.headers.getSetCookie(), []);
  }
  for (const send of [local, trusted, forwarded]) {
    const response = await send("https");
    const cookies = response.headers.getSetCookie();
    assert.equal(response.status, 200);
    assert.equal(cookies.length, 2);
    for (const cookie of cookies) {
      assert.match(cookie, /; httponly/i);
      assert.match(cookie, /; samesite=lax/i);
      assert.match(cookie, /; path=\//i);
      assert.doesNotMatch(cookie, /; domain=/i);
      assert.equal(/; secure/i.test(cookie), send !== local);
      assert.equal(cookie.startsWith("__Host-auth"), send !== local);
    }
  }
});

const verifyDelete = "/auth/github/verify-delete";
function googleCallback(start) {
  assert.equal(start.origin, "https://accounts.google.com");
  return "/auth/google/callback?state=" + start.searchParams.get("state") +
    "&code=" + start.searchParams.get("nonce");
}

test("deletion requires the linked identity, current login, fresh approval and typed confirmation", async () => {
  const tab = await account();
  const confirm = { confirmation: "DELETE " + tab.name };
  for (const [headers, expected] of [[{ Origin: "https://other.test" }, 403], [{ "X-Eloquence-Session": "old" }, 409]]) {
    await request(tab, "POST", verifyDelete, expected, undefined, headers);
  }
  await request(tab, "POST", "/auth/google/verify-delete", 403);
  const proofRequired = async browser => {
    const result = await request(browser, "DELETE", "/api/me", 403, confirm);
    assert.equal(result.code, "REAUTH_REQUIRED");
  };
  await proofRequired(tab);
  const wrong = await request(tab, "POST", verifyDelete, 303);
  await request(tab, "GET", githubCallback(wrong, ++nextIdentity), 403);
  await proofRequired(tab);
  await request(tab, "GET", "/auth/registration", 410);

  const other = {};
  await github(other, tab.identity);
  other.marker = (await request(other, "GET", "/api/me", 200)).loginMarker;
  const before = { ...tab };
  await approveDeletion(tab);
  await proofRequired(before);
  await proofRequired(other);
  await request(tab, "DELETE", "/api/me", 400, { confirmation: "wrong" });
  await request(tab, "DELETE", "/api/me", 403, confirm, { Origin: "https://other.test" });
  await owner.query("UPDATE auth_sessions SET verification_expires_at = now() WHERE user_id = $1 AND verification_hash IS NOT NULL", [tab.id]);
  await proofRequired(tab);
  const profile = await request(tab, "GET", "/api/me", 200);
  assert.equal(profile.deletionVerified, false);
  assert.equal(profile.username, tab.name);
  assert.equal(profile.loginMarker, tab.marker);
});

test("a new verification supersedes old approvals and a link cannot authorize deletion", async () => {
  const tab = await account();
  const verify = await request(tab, "POST", verifyDelete, 303);
  const saved = { ...tab };
  await approveDeletion(tab);
  await request(saved, "GET", githubCallback(verify, tab.identity), 403);
  const approved = { ...tab };
  const target = await verifyGithub(tab, "/auth/google/link");
  await request(approved, "DELETE", "/api/me", 403, { confirmation: "DELETE " + tab.name });
  await request(tab, "DELETE", "/api/me", 403, { confirmation: "DELETE " + tab.name });
  await owner.query("UPDATE auth_sessions SET verification_expires_at = now() WHERE user_id = $1 AND verification_hash IS NOT NULL", [tab.id]);
  await request(tab, "GET", googleCallback(target), 403);
  assert.deepEqual((await request(tab, "GET", "/api/me", 200)).linkedProviders, ["github"]);
});

test("link verification checks the existing identity and consumes the approval even on conflict", async t => {
  const tab = await account();
  const wrong = await request(tab, "POST", "/auth/google/link", 303);
  await request(tab, "GET", githubCallback(wrong, ++nextIdentity), 403);
  await request(tab, "POST", "/auth/github/link", 403);

  t.mock.method(OAuth2Client.prototype, "verifyIdToken", async ({ idToken }) => ({
    getPayload: () => ({ sub: "already-linked", nonce: idToken }),
  }));
  const other = await account();
  const linked = await verifyGithub(other, "/auth/google/link");
  await request(other, "GET", googleCallback(linked), 302);
  const target = await verifyGithub(tab, "/auth/google/link");
  const saved = { ...tab };
  await request(tab, "GET", googleCallback(target), 409);
  await request(saved, "GET", googleCallback(target), 403);
  assert.deepEqual((await request(tab, "GET", "/api/me", 200)).linkedProviders, ["github"]);
});

test("Google-first accounts can verify with Google, add GitHub once and verify deletion", async t => {
  const sub = "google-first";
  t.mock.method(OAuth2Client.prototype, "verifyIdToken", async ({ idToken }) => ({
    getPayload: () => ({ sub, nonce: idToken }),
  }));
  const tab = {};
  const login = await request(tab, "GET", "/auth/google", 302);
  await request(tab, "GET", googleCallback(login), 302);
  const terms = await request(tab, "GET", "/auth/registration", 200);
  await request(tab, "POST", "/auth/registration", 204,
    { accepted: true, version: terms.version }, { "X-Registration": terms.challenge });
  tab.marker = (await request(tab, "GET", "/api/me", 200)).loginMarker;
  await request(tab, "POST", "/api/me/username", 200, { username: "google-first" });

  const original = await request(tab, "POST", "/auth/github/link", 303);
  const target = await request(tab, "GET", googleCallback(original), 302);
  const saved = { ...tab };
  await request(tab, "GET", githubCallback(target, ++nextIdentity), 302);
  await request(saved, "GET", githubCallback(target, ++nextIdentity), 403);
  assert.deepEqual((await request(tab, "GET", "/api/me", 200)).linkedProviders, ["github", "google"]);

  const deletion = await request(tab, "POST", "/auth/google/verify-delete", 303);
  const returnToChat = await request(tab, "GET", googleCallback(deletion), 302);
  assert.equal(returnToChat.search, "?confirm=delete");
  await request(tab, "DELETE", "/api/me", 204, { confirmation: "DELETE google-first" });
});

test("logout during the provider round trip invalidates the pending link", async t => {
  const tab = await account();
  const target = await verifyGithub(tab, "/auth/google/link");
  t.mock.method(OAuth2Client.prototype, "verifyIdToken", async ({ idToken }) => {
    await request({ ...tab }, "POST", "/api/logout", 204);
    return { getPayload: () => ({ sub: "after-logout", nonce: idToken }) };
  });
  await request(tab, "GET", googleCallback(target), 403);
  const result = await pool.query("SELECT provider FROM auth_accounts WHERE user_id = $1", [tab.id]);
  assert.deepEqual(result.rows, [{ provider: "github" }]);
});

test("GitHub exchanges the code with the verifier for that exact approval request", async t => {
  const { createHash } = await import("node:crypto");
  const tab = await account();
  const start = await request(tab, "POST", verifyDelete, 303);
  const provider = globalThis.fetch;
  let challenge;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://github.com/login/oauth/access_token") {
      const verifier = JSON.parse(options.body).code_verifier;
      challenge = createHash("sha256").update(verifier).digest("base64url");
    }
    return provider(url, options);
  });
  const pending = { ...tab };
  const path = githubCallback(start, tab.identity);
  await request(tab, "GET", path, 302);
  assert.equal(challenge, start.searchParams.get("code_challenge"));
  await request(pending, "GET", path, 403);
  const profile = await request(tab, "GET", "/api/me", 200);
  assert.equal(profile.deletionVerified, true);
  assert.equal(Object.hasOwn(profile, "deleteProof"), false);
  assert.equal(Object.hasOwn(profile, "token_hash"), false);
});
