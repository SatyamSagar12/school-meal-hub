// One-time copy of a school's data from the old Supabase (Lovable Cloud) database
// into D1. It runs inside Cloudflare, so student data never passes through anyone's
// computer. Protected by the MIGRATION_SECRET; send it in the X-Migration-Secret header.
//
// POST /api/admin/migrate   (or GET /api/admin/migrate?key=… using the MIGRATION_* secrets)
//   { source_url, publishable_key, email, password, signup?: boolean, temp_password }
// Creates a new school with every row copied (ids preserved). The old system's people
// (profiles + roles) are recreated as logins of that school with `temp_password`;
// passwords cannot be copied, so each person changes it after signing in.
import { createSchool, createUser, getUserByEmail } from "./auth.js";
import { ApiError, json, readJson } from "./http.js";
import { TABLES } from "./tables.js";

const COPY = ["students", "attendance", "class_attendance", "daily_expenses", "class_rates", "audit_logs"];

async function call(source, key, path, init = {}) {
  const res = await fetch(`${source}${path}`, {
    ...init,
    headers: { apikey: key, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(502, `Source ${path} failed (${res.status}): ${body?.msg || body?.message || text.slice(0, 200)}`);
  return body;
}

async function readAll(source, key, token, table) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await call(source, key, `/rest/v1/${table}?select=*&order=id.asc&limit=1000&offset=${offset}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

export async function handleMigrate(request, env) {
  const url = new URL(request.url);
  const secret = request.headers.get("X-Migration-Secret") || url.searchParams.get("key");
  if (!env.MIGRATION_SECRET || !secret || secret !== env.MIGRATION_SECRET) throw new ApiError(401, "Not allowed");
  // Opened as a link (GET): every setting comes from the deployment's secrets/variables.
  const params =
    request.method === "GET"
      ? {
          source_url: env.MIGRATION_SOURCE_URL,
          publishable_key: env.MIGRATION_SOURCE_KEY,
          email: env.MIGRATION_SOURCE_EMAIL,
          password: env.MIGRATION_SOURCE_PASSWORD,
          signup: true,
          temp_password: env.MIGRATION_TEMP_PASSWORD,
        }
      : await readJson(request);
  const { source_url, publishable_key, email, password, signup, temp_password } = params;
  if (String(temp_password || "").length < 8) throw new ApiError(400, "temp_password (8+ characters) is required");
  const source = String(source_url || "").replace(/\/+$/, "");
  if (!(/^https:\/\//.test(source) || (env.ALLOW_HTTP_SOURCE === "1" && /^http:\/\/127\.0\.0\.1/.test(source))) || !publishable_key || !email || !password) {
    throw new ApiError(400, "source_url, publishable_key, email and password are required");
  }

  const session = signup
    ? await call(source, publishable_key, "/auth/v1/signup", { method: "POST", body: JSON.stringify({ email, password }) })
    : await call(source, publishable_key, "/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email, password }) });
  const token = session.access_token;
  if (!token) throw new ApiError(502, "Could not sign in to the source database");

  const [settings] = await readAll(source, publishable_key, token, "settings");
  const profiles = await readAll(source, publishable_key, token, "profiles");
  const roles = await readAll(source, publishable_key, token, "user_roles");
  const data = {};
  for (const table of COPY) data[table] = await readAll(source, publishable_key, token, table);

  // Work out who to recreate before writing anything, so a failed check leaves no half-made school.
  const candidates = profiles
    .filter((p) => p.email && p.email.toLowerCase() !== String(email).toLowerCase())
    .map((p) => ({ ...p, role: roles.some((r) => r.user_id === p.id && r.role === "admin") ? "admin" : "staff" }));
  const taken = [];
  for (const p of candidates) if (await getUserByEmail(env, p.email)) taken.push(p.email);
  if (!candidates.some((p) => p.role === "admin" && !taken.includes(p.email))) {
    throw new ApiError(409, "The old system has no admin who can be recreated here (missing, or email already used)", "", { taken });
  }

  const schoolId = await createSchool(env, settings?.school_name || "Migrated school");
  // Recreate the old system's people with the temporary password.
  const people = [];
  for (const p of candidates) {
    if (taken.includes(p.email)) {
      people.push({ email: p.email, role: p.role, created: false, note: "email already has an account; not added" });
      continue;
    }
    await createUser(env, { email: p.email, password: temp_password, fullName: p.full_name || "", schoolId, role: p.role });
    people.push({ email: p.email, name: p.full_name, role: p.role, created: true });
  }
  const stmts = [];

  if (settings) {
    const cols = Object.keys(TABLES.settings.columns).filter((c) => settings[c] !== undefined && c !== "created_at");
    stmts.push(
      env.DB.prepare(`UPDATE settings SET ${cols.map((c) => `"${c}" = ?`).join(", ")} WHERE school_id = ?`).bind(
        ...cols.map((c) => settings[c]),
        schoolId,
      ),
    );
  }

  const counts = {};
  for (const table of COPY) {
    const cols = Object.keys(TABLES[table].columns);
    counts[table] = data[table].length;
    for (const row of data[table]) {
      const values = cols.map((c) => {
        const v = row[c];
        if (v === undefined) return null;
        if (TABLES[table].columns[c].type === "json") return v === null ? null : JSON.stringify(v);
        return v;
      });
      stmts.push(
        env.DB.prepare(`INSERT INTO "${table}" (school_id, ${cols.map((c) => `"${c}"`).join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`).bind(
          schoolId,
          ...values,
        ),
      );
    }
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));

  return json({ school_id: schoolId, school_name: settings?.school_name, people, copied: counts });
}
