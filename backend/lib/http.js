// Small HTTP helpers shared by the API handlers.

export function cors(request) {
  const origin = request.headers.get("Origin");
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers":
      request.headers.get("Access-Control-Request-Headers") ||
      "authorization,apikey,content-type,prefer,x-client-info,x-supabase-api-version,accept-profile,content-profile,range",
    "Access-Control-Expose-Headers": "content-range,x-supabase-api-version",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function json(body, status = 200, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

/** Error in the shape supabase-js reads for REST calls ({ message, code, details, hint }). */
export class ApiError extends Error {
  constructor(status, message, code = "", details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Error in the shape the Supabase auth client reads ({ msg, error_code, code }). */
export function authError(status, code, msg) {
  return json({ code: status, error_code: code, msg, error: code, error_description: msg }, status);
}

export async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "Request body is not valid JSON", "PGRST102");
  }
}

export const nowIso = () => new Date().toISOString();
