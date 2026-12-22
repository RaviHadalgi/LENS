import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { createApp } from "../app";
import { hashPassword } from "../services/password.service";
import { createAuth } from "./auth.routes";

const browser = "http://localhost:4200";
const password = "a test-only passphrase";
const hint = "My test reminder";

async function fixture(t: TestContext, auth: ReturnType<typeof createAuth>) {
  const app = createApp(auth);
  app.get("/api/private-test", (_req, res) => res.json({ private: true }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return (pathname: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}/api${pathname}`, init);
}

function signIn(secret: string, origin = browser): RequestInit {
  return { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ password: secret }) };
}

test("locks the API until password setup and rejects requests from other browser origins", async (t) => {
  const request = await fixture(t, createAuth({}));
  assert.deepEqual(await (await request("/auth/session")).json(), { configured: false, expiresAt: null, hint: "" });
  for (const path of ["/life/check-ins", "/sources", "/conversations", "/tracker", "/private-test"]) {
    const denied = await request(path);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("cache-control"), "no-store");
  }
  assert.equal((await request("/auth/login", signIn(password))).status, 503);
  assert.equal((await request("/auth/login", signIn(password, "http://localhost:9999"))).status, 403);
  assert.equal((await request("/auth/logout", { method: "POST" })).status, 403);
});

test("shows the chosen hint, grants an expiring session, and revokes it on sign-out", async (t) => {
  let now = Date.now();
  const env = { LENS_PASSWORD_HASH: await hashPassword(password), LENS_PASSWORD_HINT: Buffer.from(hint).toString("base64url") };
  const request = await fixture(t, createAuth(env, () => now));
  assert.equal((await (await request("/auth/session")).json()).hint, hint);
  assert.equal((await request("/auth/login", signIn("wrong password"))).status, 401);

  async function login() {
    const response = await request("/auth/login", signIn(password));
    assert.equal(response.status, 200);
    const header = response.headers.get("set-cookie")!;
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Strict/);
    assert.match(header, /Secure/);
    assert.deepEqual(await response.json(), { configured: true, expiresAt: now + 8 * 60 * 60 * 1000, hint: "" });
    return header.split(";")[0];
  }
  const cookie = await login();
  assert.deepEqual(await (await request("/private-test", { headers: { cookie } })).json(), { private: true });
  assert.equal((await request("/auth/logout", { method: "POST", headers: { cookie, origin: browser } })).status, 204);
  assert.equal((await request("/private-test", { headers: { cookie } })).status, 401);
  const expiringCookie = await login();
  now += 8 * 60 * 60 * 1000;
  assert.equal((await request("/private-test", { headers: { cookie: expiringCookie } })).status, 401);
});

test("temporarily throttles repeated incorrect passwords", async (t) => {
  let now = Date.now();
  const request = await fixture(t, createAuth({ LENS_PASSWORD_HASH: await hashPassword(password) }, () => now));
  for (let index = 0; index < 5; index++) {
    assert.equal((await request("/auth/login", signIn("wrong password"))).status, 401);
  }
  const limited = await request("/auth/login", signIn(password));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  now += 60_001;
  assert.equal((await request("/auth/login", signIn(password))).status, 200);
});
