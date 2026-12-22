import { randomBytes } from "node:crypto";
import { json, Router, type CookieOptions, type ErrorRequestHandler, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { maximumHintLength, maximumPasswordLength, passwordMatches, readPasswordHash } from "../services/password.service";

const cookieName = "__Secure-lens-session";
const cookieOptions: CookieOptions = { path: "/api", secure: true, httpOnly: true, sameSite: "strict" };
const sessionLength = 8 * 60 * 60 * 1000;
const failureWindow = 60_000;
const maxFailures = 5;
const signInInput = z.object({ password: z.string().min(1).max(maximumPasswordLength) });

function sessionToken(request: Request): string | undefined {
  const cookies = request.headers.cookie?.split(";");
  const cookie = cookies?.map((part) => part.trim()).find((part) => part.startsWith(cookieName + "="));
  const token = cookie?.slice(cookieName.length + 1);
  return token && /^[a-zA-Z0-9_-]{43}$/.test(token) ? token : undefined;
}

export function createAuth(env: NodeJS.ProcessEnv = process.env, now = Date.now) {
  const hash = readPasswordHash(env.LENS_PASSWORD_HASH);
  const hint = Buffer.from(env.LENS_PASSWORD_HINT ?? "", "base64url").toString("utf8").trim().slice(0, maximumHintLength);
  const appOrigin = env.LENS_APP_ORIGIN?.trim() || "http://localhost:4200";
  const sessions = new Map<string, number>();
  let failures = 0;
  let attemptWindowEnds = 0;
  let verifying = false;

  function expiresAt(req: Request): number | null {
    const token = sessionToken(req);
    if (!token) return null;
    const expires = sessions.get(token);
    if (expires !== undefined && expires > now()) return expires;
    sessions.delete(token);
    return null;
  }

  function revoke(req: Request): void {
    const token = sessionToken(req);
    if (token) sessions.delete(token);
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

  const requireSession: RequestHandler = (req, res, next) => {
    if (!expiresAt(req)) {
      res.status(401).json({ message: "Sign in to access LENS." });
      return;
    }
    next();
  };

  const router = Router();
  router.get("/session", (req, res) => {
    const expires = expiresAt(req);
    res.json({ configured: hash !== null, expiresAt: expires, hint: hash && !expires ? hint : "" });
  });
  router.post("/login", json({ limit: "4kb" }), async (req, res) => {
    if (!hash) {
      res.status(503).json({ message: "Set up your LENS password on this computer first." });
      return;
    }
    const credentials = signInInput.safeParse(req.body);
    if (!credentials.success) {
      res.status(400).json({ message: "Enter your password to continue." });
      return;
    }
    if (now() >= attemptWindowEnds) {
      attemptWindowEnds = now() + failureWindow;
      failures = 0;
    }
    if (verifying || failures >= maxFailures) {
      const delay = failures >= maxFailures ? Math.max(1, Math.ceil((attemptWindowEnds - now()) / 1000)) : 1;
      res.set("Retry-After", String(delay));
      res.status(429).json({ message: "Too many sign-in attempts. Wait a moment and try again." });
      return;
    }

    verifying = true;
    try {
      if (!await passwordMatches(credentials.data.password, hash)) {
        failures++;
        res.status(401).json({ message: "That password didn’t match." });
        return;
      }
      failures = 0;
      revoke(req);
      for (const [token, expiry] of sessions) {
        if (expiry <= now()) sessions.delete(token);
      }
      const token = randomBytes(32).toString("base64url");
      const expires = now() + sessionLength;
      sessions.set(token, expires);
      res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionLength });
      res.json({ configured: true, expiresAt: expires, hint: "" });
    } finally {
      verifying = false;
    }
  });
  router.post("/logout", (req, res) => {
    revoke(req);
    res.clearCookie(cookieName, cookieOptions);
    res.sendStatus(204);
  });
  const handleAuthError: ErrorRequestHandler = (error, _req, res, _next) => {
    const badRequest = error.status === 400 || error.status === 413;
    res.status(badRequest ? error.status : 500).json({
      message: badRequest ? "Invalid sign-in request." : "Could not sign in. Try again.",
    });
  };
  router.use(handleAuthError);

  return { router, protectApi, requireSession };
}
