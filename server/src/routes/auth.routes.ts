import { randomBytes } from "node:crypto";
import { json, Router, type CookieOptions, type ErrorRequestHandler, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { AuthStore, type OwnerCredentials } from "../services/auth.store";
import {
  hashPassword, maximumHintLength, maximumNewPasswordLength, maximumPasswordLength,
  minimumNewPasswordLength, passwordMatches, readPasswordHash,
} from "../services/password.service";

const cookieName = "__Secure-lens-session";
const cookieOptions: CookieOptions = { path: "/api", secure: true, httpOnly: true, sameSite: "strict" };
const sessionLength = 8 * 60 * 60 * 1000;
const failureWindow = 60_000;
const maxFailures = 5;
const passwordInput = z.string().min(1).max(maximumPasswordLength);
const signInInput = z.object({ username: z.string().trim().min(1).max(80), password: passwordInput });
const passwordChangeInput = z.object({
  currentPassword: passwordInput,
  newPassword: passwordInput,
  confirmPassword: passwordInput,
  hintQuestion: z.string().trim().max(maximumHintLength),
  hint: z.string().trim().max(maximumHintLength),
});
type Session = { expiresAt: number; version: number };

function sessionToken(request: Request): string | undefined {
  const cookies = request.headers.cookie?.split(";");
  const cookie = cookies?.map((part) => part.trim()).find((part) => part.startsWith(cookieName + "="));
  const token = cookie?.slice(cookieName.length + 1);
  return token && /^[a-zA-Z0-9_-]{43}$/.test(token) ? token : undefined;
}

export function createAuth(env: NodeJS.ProcessEnv = process.env, now = Date.now, store = new AuthStore(undefined, env)) {
  const appOrigin = env.LENS_APP_ORIGIN?.trim() || "http://localhost:4200";
  const sessions = new Map<string, Session>();
  let failures = 0;
  let attemptWindowEnds = 0;
  let verifying = false;

  function activeSession(req: Request, owner: OwnerCredentials): Session | null {
    const token = sessionToken(req);
    if (!token) return null;
    const session = sessions.get(token);
    if (session && session.expiresAt > now() && session.version === owner.version) return session;
    sessions.delete(token);
    return null;
  }

  function revoke(req: Request): void {
    const token = sessionToken(req);
    if (token) sessions.delete(token);
  }

  function status(owner: OwnerCredentials, session: Session | null) {
    return {
      expiresAt: session?.expiresAt ?? null,
      mustChangePassword: Boolean(owner.mustChangePassword),
      hintQuestion: owner.hintQuestion,
      hint: owner.hint,
    };
  }

  function startSession(req: Request, res: Response, owner: OwnerCredentials): void {
    revoke(req);
    for (const [token, session] of sessions) {
      if (session.expiresAt <= now() || session.version !== owner.version) sessions.delete(token);
    }
    const token = randomBytes(32).toString("base64url");
    const session = { expiresAt: now() + sessionLength, version: owner.version };
    sessions.set(token, session);
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionLength });
    res.json(status(owner, session));
  }

  async function withPasswordCheck(res: Response, owner: OwnerCredentials, password: string, accepted: () => Promise<void>): Promise<void> {
    if (now() >= attemptWindowEnds) {
      attemptWindowEnds = now() + failureWindow;
      failures = 0;
    }
    if (verifying || failures >= maxFailures) {
      const delay = failures >= maxFailures ? Math.max(1, Math.ceil((attemptWindowEnds - now()) / 1000)) : 1;
      res.set("Retry-After", String(delay));
      res.status(429).json({ message: "Too many password attempts. Wait a moment and try again." });
      return;
    }
    const hash = readPasswordHash(owner.passwordHash);
    if (!hash) throw new Error("Invalid stored password hash");
    verifying = true;
    try {
      if (!await passwordMatches(password, hash)) {
        failures++;
        res.status(401).json({ message: "The username or password didn’t match." });
        return;
      }
      await accepted();
    } finally {
      verifying = false;
    }
  }

  const protectApi: RequestHandler = (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("Origin");
    if ((origin && origin !== appOrigin) || (!["GET", "HEAD"].includes(req.method) && origin !== appOrigin)) {
      res.status(403).json({ message: "Open LENS from its configured address." });
      return;
    }
    next();
  };

  const requireSession: RequestHandler = async (req, res, next) => {
    const owner = sessionToken(req) ? await store.getOwner() : null;
    if (!owner || !activeSession(req, owner)) {
      res.status(401).json({ message: "Sign in to access LENS." });
      return;
    }
    if (owner.mustChangePassword) {
      res.status(403).json({ message: "Change your starter password before opening LENS." });
      return;
    }
    next();
  };

  const router = Router();
  router.get("/session", async (req, res) => {
    const owner = await store.getOwner();
    res.json(status(owner, activeSession(req, owner)));
  });
  router.post("/login", json({ limit: "4kb" }), async (req, res) => {
    const credentials = signInInput.safeParse(req.body);
    if (!credentials.success) {
      res.status(400).json({ message: "Enter your username and password to continue." });
      return;
    }
    const owner = await store.getOwner();
    await withPasswordCheck(res, owner, credentials.data.password, async () => {
      if (credentials.data.username !== owner.username) {
        failures++;
        res.status(401).json({ message: "The username or password didn’t match." });
        return;
      }
      const latest = await store.getOwner();
      if (latest.version !== owner.version) {
        res.status(409).json({ message: "The password changed. Sign in again." });
        return;
      }
      failures = 0;
      if (!activeSession(req, owner)) store.recordSignIn(new Date(now()));
      startSession(req, res, owner);
    });
  });
  router.put("/password", json({ limit: "8kb" }), async (req, res) => {
    const owner = await store.getOwner();
    if (!activeSession(req, owner)) {
      res.status(401).json({ message: "Sign in before changing your password." });
      return;
    }
    const parsed = passwordChangeInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Check the password fields and keep each hint field within 160 characters." });
      return;
    }

    const { currentPassword, newPassword, confirmPassword, hintQuestion, hint } = parsed.data;
    if (newPassword !== confirmPassword) {
      res.status(400).json({ message: "The new passwords don’t match." });
      return;
    }
    if (newPassword.trim().length < minimumNewPasswordLength || newPassword.length > maximumNewPasswordLength) {
      res.status(400).json({ message: `Use ${minimumNewPasswordLength}–${maximumNewPasswordLength} characters for the new password.` });
      return;
    }
    if (newPassword === currentPassword) {
      res.status(400).json({ message: "Choose a password different from your current one." });
      return;
    }
    if (Boolean(hintQuestion) !== Boolean(hint)) {
      res.status(400).json({ message: "Enter both a hint question and a hint, or leave both blank." });
      return;
    }
    if ([hintQuestion, hint].some((text) => text.toLowerCase().includes(newPassword.trim().toLowerCase()))) {
      res.status(400).json({ message: "Keep the password itself out of the hint and question." });
      return;
    }
    await withPasswordCheck(res, owner, currentPassword, async () => {
      const updatedHash = await hashPassword(newPassword);
      if (!activeSession(req, owner) || !store.changePassword(owner.version, updatedHash, hintQuestion, hint)) {
        res.status(409).json({ message: "The session changed. Sign in again before updating the password." });
        return;
      }
      failures = 0;
      sessions.clear();
      startSession(req, res, await store.getOwner());
    });
  });
  router.post("/logout", (req, res) => {
    revoke(req);
    res.clearCookie(cookieName, cookieOptions);
    res.sendStatus(204);
  });
  const handleAuthError: ErrorRequestHandler = (error, _req, res, _next) => {
    const badRequest = error.status === 400 || error.status === 413;
    res.status(badRequest ? error.status : 500).json({
      message: badRequest ? "Invalid password request." : "Could not complete the request. Try again.",
    });
  };
  router.use(handleAuthError);

  return { router, protectApi, requireSession, listSignInBuckets: (since: string) => store.listSignInBuckets(since) };
}
