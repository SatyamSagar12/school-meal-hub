// "Import from the old app": copies a school's records from the old Lovable Cloud
// (Supabase) database into the caller's school. The admin signs in with their OLD
// email and password; the copy runs inside Cloudflare, so nothing passes through
// anyone's computer. It runs in small steps the app drives one after another, which
// keeps each request well inside the Workers free-plan limits.
//
//   POST /api/import-legacy/start  { email, password }
//        -> { token, tables: { students: n, ... }, people: [{ full_name, email, role }] }
//        Signs in to the old app, checks this school is still empty and copies settings.
//   POST /api/import-legacy/chunk  { token, table, offset }
//        -> { imported, next }   (next = null when that table is done)
import { ApiError, json, nowIso, readJson } from "./http.js";
import { TABLES } from "./tables.js";

const SOURCE_URL = "https://aphrzrfcwqwmuumqnfsz.supabase.co";
const SOURCE_KEY = "sb_publishable_LfUOsnlbP8WXb7LmHbw55A_cbKOepBJ"; // public client key of the old app
// Order matters: attendance rows point at students.
export const LEGACY_TABLES = ["students", "attendance", "class_attendance", "daily_expenses", "class_rates", "audit_logs"];
const CHUNK = 200;
// Settings that belong to the school's records; its name stays as registered.
const SETTING_SKIP = new Set(["school_name", "created_at", "updated_at"]);

const source = (env) => (env.LEGACY_SOURCE_URL || SOURCE_URL).replace(/\/+$/, "");
const sourceKey = (env) => env.LEGACY_SOURCE_KEY || SOURCE_KEY;

async function call(env, path, { token, method = "GET", body, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(`${source(env)}${path}`, {
      method,
      headers: {
        apikey: sourceKey(env),
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(502, "Could not reach the old app's database. Try again in a minute.");
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { res, data };
}

function requireAdmin(who) {
  if (who.role !== "admin") throw new ApiError(403, "Only the school admin can import data");
}

async function schoolIsEmpty(env, schoolId) {
  for (const table of ["students", "attendance", "class_attendance", "daily_expenses"]) {
    const row = await env.DB.prepare(`SELECT 1 FROM "${table}" WHERE school_id = ? LIMIT 1`).bind(schoolId).first();
    if (row) return false;
  }
  return true;
}

async function countRows(env, token, table) {
  const { res } = await call(env, `/rest/v1/${table}?select=id&limit=1`, {
    token,
    headers: { Prefer: "count=exact", Range: "0-0" },
  });
  if (!res.ok) throw new ApiError(502, `Could not read ${table} from the old app (${res.status})`);
  const total = Number((res.headers.get("content-range") || "").split("/")[1]);
  return Number.isFinite(total) ? total : 0;
}

async function start(request, env, who) {
  const body = await readJson(request);
  const email = String(body.email || "").trim();
  const password = String(body.password || "");
  if (!email || !password) throw new ApiError(400, "Enter the email and password you used in the old app");

  if (!(await schoolIsEmpty(env, who.schoolId))) {
    throw new ApiError(409, "This school already has students or records. Import only works into a newly registered, empty school.");
  }

  const { res, data } = await call(env, "/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
  if (!res.ok || !data?.access_token) {
    throw new ApiError(400, res.status === 400 ? "Old app: wrong email or password" : `Old app sign-in failed (${res.status})`);
  }
  const token = data.access_token;

  // Refuse if these exact records were already imported (into this or another school).
  const first = await call(env, "/rest/v1/students?select=id&order=id.asc&limit=1", { token });
  const firstId = first.data?.[0]?.id;
  if (firstId && (await env.DB.prepare("SELECT 1 FROM students WHERE id = ?").bind(firstId).first())) {
    throw new ApiError(409, "This old data has already been imported into a school");
  }

  const tables = {};
  for (const table of LEGACY_TABLES) tables[table] = await countRows(env, token, table);

  // Settings (rates, academic year, logo) go straight in.
  const settings = (await call(env, "/rest/v1/settings?select=*&limit=1", { token })).data?.[0];
  if (settings) {
    const cols = Object.keys(TABLES.settings.columns).filter((c) => !SETTING_SKIP.has(c) && settings[c] !== undefined);
    if (cols.length) {
      await env.DB.prepare(`UPDATE settings SET ${cols.map((c) => `"${c}" = ?`).join(", ")}, updated_at = ? WHERE school_id = ?`)
        .bind(...cols.map((c) => settings[c]), nowIso(), who.schoolId)
        .run();
    }
  }

  // The old app's people, so the admin can recreate their logins in Settings.
  const profiles = (await call(env, "/rest/v1/profiles?select=id,full_name,email", { token })).data || [];
  const roles = (await call(env, "/rest/v1/user_roles?select=user_id,role", { token })).data || [];
  const people = (Array.isArray(profiles) ? profiles : []).map((p) => ({
    full_name: p.full_name || "",
    email: p.email || "",
    role: (Array.isArray(roles) ? roles : []).some((r) => r.user_id === p.id && r.role === "admin") ? "admin" : "staff",
  }));

  return json({ token, tables, people });
}

async function chunk(request, env, who) {
  const body = await readJson(request);
  const table = String(body.table || "");
  const offset = Math.max(0, Number(body.offset) || 0);
  if (!LEGACY_TABLES.includes(table)) throw new ApiError(400, "Unknown table");
  if (!body.token) throw new ApiError(400, "Start the import again");

  const { res, data } = await call(env, `/rest/v1/${table}?select=*&order=id.asc&limit=${CHUNK}&offset=${offset}`, {
    token: body.token,
  });
  if (res.status === 401) throw new ApiError(401, "The old app's sign-in expired. Start the import again.");
  if (!res.ok || !Array.isArray(data)) throw new ApiError(502, `Could not read ${table} from the old app (${res.status})`);

  const def = TABLES[table];
  const cols = Object.keys(def.columns);
  const stmts = data.map((row) =>
    env.DB.prepare(
      `INSERT OR IGNORE INTO "${table}" (school_id, ${cols.map((c) => `"${c}"`).join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
    ).bind(
      who.schoolId,
      ...cols.map((c) => {
        const v = row[c];
        if (v === undefined) {
          const d = def.columns[c].def;
          return typeof d === "function" ? d() : (d ?? null);
        }
        if (def.columns[c].type === "json") return v === null ? null : JSON.stringify(v);
        if (def.columns[c].type === "bool") return v === null ? null : v ? 1 : 0;
        return v;
      }),
    ),
  );
  let imported = 0;
  if (stmts.length) {
    const results = await env.DB.batch(stmts);
    imported = results.reduce((n, r) => n + (r.meta?.changes || 0), 0);
  }
  return json({ imported, next: data.length < CHUNK ? null : offset + CHUNK });
}

export async function handleLegacyImport(request, env, path, who) {
  requireAdmin(who);
  if (request.method !== "POST") throw new ApiError(405, "Use POST");
  if (path === "/api/import-legacy/start") return start(request, env, who);
  if (path === "/api/import-legacy/chunk") return chunk(request, env, who);
  throw new ApiError(404, "Not found");
}
