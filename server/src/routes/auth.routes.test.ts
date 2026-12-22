import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createApp } from "../app";
import { AuthStore } from "../services/auth.store";
import { hashPassword } from "../services/password.service";
import { createAuth } from "./auth.routes";

const browser = "http://localhost:4200";
const password = "a test-only passphrase";
const hint = "My test reminder";

async function fixture(t: TestContext, env: NodeJS.ProcessEnv = {}, now = Date.now) {
  const folder = await mkdtemp(join(tmpdir(), "lens-auth-test-"));
  const path = join(folder, "auth.sqlite");
  const store = new AuthStore(path, env);
  const app = createApp(createAuth(env, now, store));
  app.get("/api/private-test", (_req, res) => res.json({ private: true }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    await rm(folder, { recursive: true, force: true });
  });
  const { port } = server.address() as AddressInfo;
  return {
    path,
    request: (pathname: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}/api${pathname}`, init),
  };
}

function signIn(secret: string, origin = browser): RequestInit {
  return { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: secret }) };
}

function cookieFrom(response: Response): string {
  return response.headers.get("set-cookie")!.split(";")[0];
}

test("locks the API before sign-in and rejects requests from other browser origins", async (t) => {
  const { request } = await fixture(t);
  assert.deepEqual(await (await request("/auth/session")).json(), {
    mustChangePassword: true, expiresAt: null, hintQuestion: "", hint: "",
  });
  for (const path of ["/life/check-ins", "/sources", "/conversations", "/tracker", "/private-test"]) {
    const denied = await request(path);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("cache-control"), "no-store");
  }
  assert.equal((await request("/auth/login", signIn(password, "http://localhost:9999"))).status, 403);
  assert.equal((await request("/auth/logout", { method: "POST" })).status, 403);
});

test("imports an existing password, grants an expiring session, and revokes it on sign-out", async (t) => {
  let now = Date.now();
  const env = { LENS_PASSWORD_HASH: await hashPassword(password), LENS_PASSWORD_HINT: Buffer.from(hint).toString("base64url") };
  const { request } = await fixture(t, env, () => now);
  assert.equal((await (await request("/auth/session")).json()).hint, hint);
  assert.equal((await request("/auth/login", signIn("wrong password"))).status, 401);

  async function login() {
    const response = await request("/auth/login", signIn(password));
    assert.equal(response.status, 200);
    const header = response.headers.get("set-cookie")!;
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Strict/);
    assert.match(header, /Secure/);
    assert.deepEqual(await response.json(), {
      mustChangePassword: false, expiresAt: now + 8 * 60 * 60 * 1000, hintQuestion: "Password hint", hint,
    });
    return cookieFrom(response);
  }
  const cookie = await login();
  assert.deepEqual(await (await request("/private-test", { headers: { cookie } })).json(), { private: true });
  assert.equal((await request("/auth/logout", { method: "POST", headers: { cookie, origin: browser } })).status, 204);
  assert.equal((await request("/private-test", { headers: { cookie } })).status, 401);
  const expiringCookie = await login();
  now += 8 * 60 * 60 * 1000;
  assert.equal((await request("/private-test", { headers: { cookie: expiringCookie } })).status, 401);
  const changed = await request("/auth/password", {
    method: "PUT",
    headers: { origin: browser, "content-type": "application/json", cookie: await login() },
    body: JSON.stringify({
      currentPassword: password, newPassword: "abcdefghijklmno", confirmPassword: "abcdefghijklmno",
      hintQuestion: "", hint: "",
    }),
  });
  assert.equal(changed.status, 200);
});

test("temporarily throttles repeated incorrect passwords", async (t) => {
  let now = Date.now();
  const { request } = await fixture(t, { LENS_PASSWORD_HASH: await hashPassword(password) }, () => now);
  for (let index = 0; index < 5; index++) {
    assert.equal((await request("/auth/login", signIn("wrong password"))).status, 401);
  }
  const limited = await request("/auth/login", signIn(password));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  now += 60_001;
  assert.equal((await request("/auth/login", signIn(password))).status, 200);
});

test("requires changing the starter password, saves the hint in SQLite, and invalidates earlier sessions", async (t) => {
  const { path, request } = await fixture(t);
  const starter = await request("/auth/login", signIn("admin"));
  assert.equal(starter.status, 200);
  const cookie = cookieFrom(starter);
  assert.equal((await starter.json()).mustChangePassword, true);
  assert.equal((await request("/private-test", { headers: { cookie } })).status, 403);
  const otherCookie = cookieFrom(await request("/auth/login", signIn("admin")));
  const newPassword = "abcde";
  const change = {
    currentPassword: "admin", newPassword, confirmPassword: newPassword,
    hintQuestion: "Which desk was it?", hint,
  };
  const update = (fields = change, session?: string) => request("/auth/password", {
    method: "PUT",
    headers: { origin: browser, "content-type": "application/json", ...(session ? { cookie: session } : {}) },
    body: JSON.stringify(fields),
  });
  assert.equal((await update()).status, 401);
  assert.equal((await update({ ...change, currentPassword: "wrong" }, cookie)).status, 401);
  assert.equal((await update({ ...change, confirmPassword: "does not match" }, cookie)).status, 400);
  assert.equal((await update({ ...change, hint: "" }, cookie)).status, 400);
  assert.equal((await update({ ...change, hint: newPassword }, cookie)).status, 400);
  for (const invalid of ["abcd", "abcdefghijklmnop"]) {
    const rejected = await update({ ...change, newPassword: invalid, confirmPassword: invalid }, cookie);
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).message, /5–15 characters/);
  }
  const changed = await update(change, cookie);
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).mustChangePassword, false);
  assert.equal((await request("/private-test", { headers: { cookie: cookieFrom(changed) } })).status, 200);
  for (const oldCookie of [cookie, otherCookie]) {
    assert.equal((await request("/private-test", { headers: { cookie: oldCookie } })).status, 401);
  }
  assert.equal((await request("/auth/login", signIn("admin"))).status, 401);
  assert.equal((await request("/auth/login", signIn(newPassword))).status, 200);

  const reopened = new AuthStore(path, {});
  try {
    const owner = await reopened.getOwner();
    assert.equal(owner.username, "admin");
    assert.notEqual(owner.passwordHash, newPassword);
    assert.equal(owner.hintQuestion, change.hintQuestion);
    assert.equal(owner.hint, change.hint);
    assert.equal(owner.mustChangePassword, 0);
  } finally {
    reopened.close();
  }
});
