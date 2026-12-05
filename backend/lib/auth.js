// Sign-in for the API, answering the same requests as Supabase Auth (/auth/v1/*)
// so the app's Supabase client works unchanged.
import { authError, json, nowIso, readJson } from "./http.js";

const ACCESS_TTL = 60 * 60; // 1 hour
const REFRESH_TTL = 60 * 60 * 24 * 60; // 60 days
const PBKDF2_ITERATIONS = 100_000; // the Workers runtime maximum

const enc = new TextEncoder();
const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlJson = (obj) => b64url(enc.encode(JSON.stringify(obj)));
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomToken = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

/* -------------------------------- passwords ------------------------------- */

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64url(salt)}$${b64url(bits)}`;
}

async function verifyPassword(password, stored) {
  const [scheme, iter, salt, hash] = (stored || "").split("$");
  if (scheme !== "pbkdf2") return false;
  const bits = b64url(await pbkdf2(password, fromB64url(salt), Number(iter)));
  // Constant-time comparison.
  if (bits.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < bits.length; i++) diff |= bits.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

/* ----------------------------------- JWT ---------------------------------- */

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function signJwt(claims, secret) {
  const body = `${b64urlJson({ alg: "HS256", typ: "JWT" })}.${b64urlJson(claims)}`;
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export async function verifyJwt(token, secret) {
  const [h, p, s] = (token || "").split(".");
  if (!s) return null;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(s), enc.encode(`${h}.${p}`));
  if (!ok) return null;
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(p)));
  return claims.exp > Date.now() / 1000 ? claims : null;
}

/** The signed-in caller (user id, school and role) or null. */
export async function caller(request, env) {
  const header = request.headers.get("Authorization") || "";
  const claims = await verifyJwt(header.replace(/^Bearer\s+/i, ""), env.JWT_SECRET);
  if (!claims?.sub) return null;
  // Re-read membership so removed staff lose access at once.
  const m = await env.DB.prepare("SELECT school_id, role FROM memberships WHERE user_id = ?").bind(claims.sub).first();
  return m ? { userId: claims.sub, schoolId: m.school_id, role: m.role, email: claims.email } : null;
}

/** True when this email is listed in the PLATFORM_ADMINS secret (comma-separated). */
export function isPlatformAdmin(env, email) {
  const list = String(env.PLATFORM_ADMINS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return !!email && list.includes(String(email).toLowerCase());
}

/* --------------------------------- sessions ------------------------------- */

async function sha256Hex(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

function toUser(u, m) {
  return {
    id: u.id,
    aud: "authenticated",
    role: "authenticated",
    email: u.email,
    email_confirmed_at: u.created_at,
    confirmed_at: u.created_at,
    user_metadata: { full_name: u.full_name },
    app_metadata: { provider: "email", providers: ["email"], school_id: m?.school_id, school_role: m?.role },
    identities: [],
    created_at: u.created_at,
    updated_at: u.updated_at,
  };
}

async function issueSession(env, u) {
  const m = await env.DB.prepare("SELECT school_id, role FROM memberships WHERE user_id = ?").bind(u.id).first();
  const now = Math.floor(Date.now() / 1000);
  const access_token = await signJwt(
    { sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + ACCESS_TTL, session_id: randomToken(8) },
    env.JWT_SECRET,
  );
  const refresh_token = randomToken();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(
      await sha256Hex(refresh_token),
      u.id,
      now + REFRESH_TTL,
    ),
    env.DB.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").bind(nowIso(), u.id),
  ]);
  return json({
    access_token,
    token_type: "bearer",
    expires_in: ACCESS_TTL,
    expires_at: now + ACCESS_TTL,
    refresh_token,
    user: toUser(u, m),
  });
}

const getUserByEmail = (env, email) =>
  env.DB.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE").bind(String(email || "").trim()).first();

/* ------------------------------- school setup ----------------------------- */

export async function createSchool(env, name) {
  const id = crypto.randomUUID();
  const ts = nowIso();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO schools (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, ts),
    env.DB.prepare("INSERT INTO settings (school_id, school_name, created_at, updated_at) VALUES (?, ?, ?, ?)").bind(id, name, ts, ts),
  ]);
  return id;
}

export async function createUser(env, { email, password, fullName, schoolId, role }) {
  const id = crypto.randomUUID();
  const ts = nowIso();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, email, password_hash, full_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
      id, String(email).trim().toLowerCase(), await hashPassword(password), fullName || "", ts, ts,
    ),
    env.DB.prepare("INSERT INTO memberships (user_id, school_id, role, created_at) VALUES (?, ?, ?, ?)").bind(id, schoolId, role, ts),
  ]);
  return id;
}

export { getUserByEmail };

/* -------------------------------- endpoints ------------------------------- */

export async function handleAuth(request, env, path) {
  const url = new URL(request.url);

  if (path === "/signup" && request.method === "POST") {
    const body = await readJson(request);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const data = body.data || {};
    const fullName = String(data.full_name || "").trim();
    const schoolName = String(data.school_name || "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return authError(400, "validation_failed", "Enter a valid email address");
    if (password.length < 6) return authError(422, "weak_password", "Password should be at least 6 characters.");
    if (schoolName.length < 2) return authError(422, "school_required", "Enter your school's name.");
    if (await getUserByEmail(env, email)) return authError(422, "user_already_exists", "User already registered");

    // Every new account registers a new school with fresh default data and is its
    // admin. Staff are added to a school by its admin from Settings.
    const schoolId = await createSchool(env, schoolName);
    const id = await createUser(env, { email, password, fullName, schoolId, role: "admin" });
    return issueSession(env, await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first());
  }

  if (path === "/token" && request.method === "POST") {
    const grant = url.searchParams.get("grant_type");
    const body = await readJson(request);
    if (grant === "password") {
      const u = await getUserByEmail(env, body.email);
      if (!u || !(await verifyPassword(String(body.password || ""), u.password_hash))) {
        return authError(400, "invalid_credentials", "Invalid login credentials");
      }
      return issueSession(env, u);
    }
    if (grant === "refresh_token") {
      const tokenHash = await sha256Hex(String(body.refresh_token || ""));
      const row = await env.DB.prepare("SELECT user_id, expires_at FROM refresh_tokens WHERE token_hash = ?").bind(tokenHash).first();
      if (!row || row.expires_at < Date.now() / 1000) {
        return authError(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
      }
      await env.DB.prepare("DELETE FROM refresh_tokens WHERE token_hash = ?").bind(tokenHash).run();
      const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(row.user_id).first();
      if (!u) return authError(400, "user_not_found", "User not found");
      return issueSession(env, u);
    }
    return authError(400, "unsupported_grant_type", "Unsupported grant type");
  }

  if (path === "/user") {
    const header = request.headers.get("Authorization") || "";
    const claims = await verifyJwt(header.replace(/^Bearer\s+/i, ""), env.JWT_SECRET);
    if (!claims?.sub) return authError(401, "bad_jwt", "Invalid or expired session");
    if (request.method === "PUT") {
      const body = await readJson(request);
      if (body.password !== undefined) {
        if (String(body.password).length < 6) return authError(422, "weak_password", "Password should be at least 6 characters.");
        await env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
          .bind(await hashPassword(String(body.password)), nowIso(), claims.sub)
          .run();
      }
      if (body.data?.full_name !== undefined) {
        await env.DB.prepare("UPDATE users SET full_name = ?, updated_at = ? WHERE id = ?")
          .bind(String(body.data.full_name), nowIso(), claims.sub)
          .run();
      }
    }
    const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(claims.sub).first();
    if (!u) return authError(403, "user_not_found", "User from sub claim in JWT does not exist");
    const m = await env.DB.prepare("SELECT school_id, role FROM memberships WHERE user_id = ?").bind(u.id).first();
    return json(toUser(u, m));
  }

  if (path === "/logout") {
    const header = request.headers.get("Authorization") || "";
    const claims = await verifyJwt(header.replace(/^Bearer\s+/i, ""), env.JWT_SECRET);
    if (claims?.sub && url.searchParams.get("scope") !== "local") {
      await env.DB.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").bind(claims.sub).run();
    }
    return new Response(null, { status: 204 });
  }

  if (path === "/recover") {
    // No e-mail service: passwords are reset by the school's admin in Settings.
    return authError(
      400,
      "admin_reset_only",
      "Ask your school admin to reset your password. They can set a new one in Settings → School staff.",
    );
  }

  if (path === "/settings") {
    return json({ external: { email: true }, disable_signup: false, mailer_autoconfirm: true });
  }

  return authError(404, "not_found", "Not found");
}
