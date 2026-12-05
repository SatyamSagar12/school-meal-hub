// Cloudflare Pages Function: the Mid-Day Meal Manager API.
//   /auth/v1/*   sign-in (same requests as Supabase Auth)
//   /rest/v1/*   data   (same requests as Supabase's REST API, limited to the caller's school)
//   /api/*       school administration and account deletion
import { caller, handleAuth } from "../lib/auth.js";
import { ApiError, cors, json } from "../lib/http.js";
import { handleLegacyImport } from "../lib/legacy-import.js";
import { handlePlatform } from "../lib/platform.js";
import { handleRest } from "../lib/rest.js";
import { handleSchool } from "../lib/school.js";

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path.startsWith("/auth/v1/")) return handleAuth(request, env, path.slice("/auth/v1".length));

  if (path.startsWith("/rest/v1/") || path.startsWith("/api/")) {
    const who = await caller(request, env);
    if (!who) throw new ApiError(401, "Sign in again: your session has expired", "PGRST301");
    if (path.startsWith("/rest/v1/")) return handleRest(request, env, decodeURIComponent(path.slice("/rest/v1/".length)), who);
    if (path.startsWith("/api/platform/")) return handlePlatform(request, env, path, who);
    if (path.startsWith("/api/import-legacy/")) return handleLegacyImport(request, env, path, who);
    return handleSchool(request, env, path, who);
  }

  if (path === "/" || path === "/health") return json({ ok: true, service: "mdm-api" });
  throw new ApiError(404, "Not found");
}

export async function onRequest({ request, env }) {
  const headers = cors(request);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  let response;
  try {
    if (!env.DB || !env.JWT_SECRET) throw new ApiError(500, "The API is not configured (database or JWT secret missing)");
    response = await route(request, env);
  } catch (e) {
    if (e instanceof ApiError) {
      response = json({ message: e.message, code: e.code || "", details: e.details, hint: null }, e.status);
    } else {
      console.error(e);
      response = json({ message: "Something went wrong on the server", code: "500", details: null, hint: null }, 500);
    }
  }
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  return out;
}
