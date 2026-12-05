// A small PostgREST-compatible layer (/rest/v1/<table>) over D1, covering exactly
// what the app's Supabase client sends: select with filters, or(), order,
// limit/offset and exact counts; insert, upsert, update and delete.
// Every statement is limited to the caller's school, and only known column
// names are ever placed in SQL; all values are bound parameters.
import { ApiError, json, nowIso, readJson } from "./http.js";
import { TABLES, VIEWS, defaultOf } from "./tables.js";

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns", "or", "and"]);
const q = (name) => `"${name}"`;

/* ------------------------------ value coercion ---------------------------- */

function toDb(col, value) {
  if (value === null || value === undefined) return null;
  switch (col.type) {
    case "num":
    case "int": {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new ApiError(400, `invalid input syntax for type numeric: "${value}"`, "22P02");
      return col.type === "int" ? Math.trunc(n) : n;
    }
    case "bool":
      return value === true || value === "true" ? 1 : 0;
    case "json":
      return JSON.stringify(value);
    default:
      return String(value);
  }
}

function fromDb(type, value) {
  if (value === null || value === undefined) return null;
  if (type === "json") {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  if (type === "bool") return value === 1 || value === true;
  return value;
}

/* ---------------------------------- parsing -------------------------------- */

function resolveSource(name) {
  if (TABLES[name]) {
    const def = TABLES[name];
    const columns = {};
    for (const [c, meta] of Object.entries(def.columns)) columns[c] = { sql: q(c), type: meta.type };
    if (def.virtualId) columns.id = { sql: "1", type: "bool" }; // settings: `id = true`
    return { kind: "table", name, def, from: q(name), columns, schoolColumn: '"school_id"' };
  }
  if (VIEWS[name]) return { kind: "view", name, def: VIEWS[name], ...VIEWS[name] };
  throw new ApiError(404, `Could not find the table 'public.${name}' in the schema cache`, "PGRST205");
}

function column(src, name) {
  const c = src.columns[name];
  if (!c) throw new ApiError(400, `column ${src.name}.${name} does not exist`, "42703");
  return c;
}

/** Splits "a,b(c,d),e" at top-level commas. */
function splitTop(s) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** One condition: column + "op.value" → SQL with bound params. */
function condition(src, colName, expr, params) {
  let negate = false;
  if (expr.startsWith("not.")) {
    negate = true;
    expr = expr.slice(4);
  }
  const dot = expr.indexOf(".");
  const op = expr.slice(0, dot);
  const raw = expr.slice(dot + 1);
  const col = column(src, colName);
  // settings is addressed as `id = true`; every school has exactly one row.
  if (src.def?.virtualId && colName === "id") return "1 = 1";
  let sql;
  const bind = (v) => {
    params.push(col.type === "bool" ? (v === "true" ? 1 : 0) : v);
    return "?";
  };
  switch (op) {
    case "eq":
      sql = `${col.sql} = ${bind(raw)}`;
      break;
    case "neq":
      sql = `${col.sql} <> ${bind(raw)}`;
      break;
    case "gt":
      sql = `${col.sql} > ${bind(raw)}`;
      break;
    case "gte":
      sql = `${col.sql} >= ${bind(raw)}`;
      break;
    case "lt":
      sql = `${col.sql} < ${bind(raw)}`;
      break;
    case "lte":
      sql = `${col.sql} <= ${bind(raw)}`;
      break;
    case "like":
    case "ilike": {
      const pattern = raw.replace(/\*/g, "%");
      sql = op === "ilike" ? `lower(${col.sql}) LIKE lower(${bind(pattern)})` : `${col.sql} LIKE ${bind(pattern)}`;
      break;
    }
    case "is":
      if (raw === "null") sql = `${col.sql} IS NULL`;
      else if (raw === "true") sql = `${col.sql} = 1`;
      else if (raw === "false") sql = `${col.sql} = 0`;
      else throw new ApiError(400, `invalid "is" value: ${raw}`, "PGRST100");
      break;
    case "in": {
      const items = splitTop(raw.replace(/^\(|\)$/g, "")).map((v) => v.replace(/^"|"$/g, ""));
      if (!items.length) return negate ? "1 = 1" : "1 = 0";
      if (items.length > 80) throw new ApiError(400, "Too many values in an in() filter", "PGRST100");
      sql = `${col.sql} IN (${items.map((v) => bind(v)).join(", ")})`;
      break;
    }
    default:
      throw new ApiError(400, `Unsupported filter operator: ${op}`, "PGRST100");
  }
  return negate ? `NOT (${sql})` : sql;
}

function buildWhere(src, url, school, params) {
  const parts = [`${src.schoolColumn} = ?`];
  params.push(school);
  for (const [key, value] of url.searchParams) {
    if (key === "or" || key === "and") {
      const inner = splitTop(value.replace(/^\(|\)$/g, "")).map((piece) => {
        const m = piece.match(/^([a-z_][a-z0-9_]*)\.(.+)$/i);
        if (!m) throw new ApiError(400, `Unsupported ${key} condition: ${piece}`, "PGRST100");
        return condition(src, m[1], m[2], params);
      });
      if (inner.length) parts.push(`(${inner.join(key === "or" ? " OR " : " AND ")})`);
    } else if (!RESERVED.has(key)) {
      parts.push(condition(src, key, value, params));
    }
  }
  return parts.join(" AND ");
}

function buildOrder(src, order) {
  if (!order) return "";
  const terms = order.split(",").filter(Boolean).map((term) => {
    const [name, ...mods] = term.split(".");
    const col = column(src, name);
    const dir = mods.includes("desc") ? "DESC" : "ASC";
    const nulls = mods.includes("nullsfirst") ? " NULLS FIRST" : mods.includes("nullslast") ? " NULLS LAST" : "";
    return `${col.sql} ${dir}${nulls}`;
  });
  return terms.length ? ` ORDER BY ${terms.join(", ")}` : "";
}

function buildSelect(src, select) {
  const names = !select || select.trim() === "*" ? Object.keys(src.columns) : select.split(",").map((s) => s.trim()).filter(Boolean);
  const picked = [];
  for (const n of names) {
    if (n === "*") {
      for (const c of Object.keys(src.columns)) picked.push(c);
      continue;
    }
    if (n.includes("(") || n.includes(":")) throw new ApiError(400, `Unsupported select: ${n}`, "PGRST100");
    column(src, n);
    picked.push(n);
  }
  return picked;
}

const rowOut = (src, picked, row) => Object.fromEntries(picked.map((n) => [n, fromDb(src.columns[n].type, row[n])]));

/* --------------------------------- handlers -------------------------------- */

async function handleSelect(src, url, request, env, who) {
  const picked = buildSelect(src, url.searchParams.get("select"));
  const params = [];
  const where = buildWhere(src, url, who.schoolId, params);
  const cols = picked.map((n) => `${src.columns[n].sql} AS ${q(n)}`).join(", ");
  let sql = `SELECT ${cols} FROM ${src.from} WHERE ${where}${buildOrder(src, url.searchParams.get("order"))}`;
  const limit = url.searchParams.get("limit");
  const offset = Number(url.searchParams.get("offset") || 0);
  if (limit !== null) sql += ` LIMIT ${Math.max(0, Number(limit) | 0)} OFFSET ${Math.max(0, offset | 0)}`;
  else if (offset) sql += ` LIMIT -1 OFFSET ${Math.max(0, offset | 0)}`;

  const { results } = await env.DB.prepare(sql).bind(...params).all();
  const rows = results.map((r) => rowOut(src, picked, r));

  const headers = {};
  if (/count=exact/.test(request.headers.get("Prefer") || "")) {
    const countParams = [];
    const countWhere = buildWhere(src, url, who.schoolId, countParams);
    const total = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${src.from} WHERE ${countWhere}`).bind(...countParams).first())?.n ?? 0;
    headers["Content-Range"] = rows.length ? `${offset}-${offset + rows.length - 1}/${total}` : `*/${total}`;
  } else {
    headers["Content-Range"] = rows.length ? `${offset}-${offset + rows.length - 1}/*` : "*/*";
  }
  return json(rows, 200, headers);
}

function writableColumns(src) {
  if (src.kind !== "table") throw new ApiError(405, `${src.name} is read-only`, "PGRST120");
  return src.def.columns;
}

function checkKeys(src, obj) {
  for (const k of Object.keys(obj)) {
    if (k === "school_id") throw new ApiError(400, "school_id is set by the server", "PGRST204");
    if (k === "id" && src.def.virtualId) continue;
    if (!src.def.columns[k]) throw new ApiError(400, `Could not find the '${k}' column of '${src.name}' in the schema cache`, "PGRST204");
  }
}

function friendlyDbError(src, e) {
  const msg = String(e?.message || e);
  if (/UNIQUE constraint failed/i.test(msg)) {
    const hit = Object.entries(src.def?.conflict || {}).find(([c]) => msg.includes(`.${c}`));
    return new ApiError(409, hit ? hit[1] : `duplicate key value violates unique constraint on ${src.name}`, "23505");
  }
  if (/NOT NULL constraint failed: \w+\.(\w+)/i.test(msg)) {
    const c = msg.match(/NOT NULL constraint failed: \w+\.(\w+)/i)[1];
    return new ApiError(400, `null value in column "${c}" of relation "${src.name}" violates not-null constraint`, "23502");
  }
  if (/CHECK constraint failed/i.test(msg)) return new ApiError(400, `new row for relation "${src.name}" violates check constraint`, "23514");
  if (/FOREIGN KEY constraint failed/i.test(msg)) return new ApiError(409, `insert or update on table "${src.name}" violates foreign key constraint`, "23503");
  return null;
}

async function handleInsert(src, url, request, env, who) {
  const cols = writableColumns(src);
  if (src.def.canInsert === false) throw new ApiError(403, `new row violates row-level security policy for table "${src.name}"`, "42501");
  const body = await readJson(request);
  const rows = Array.isArray(body) ? body : [body];
  if (!rows.length) return new Response(null, { status: 201 });
  if (rows.length > 2000) throw new ApiError(413, "Too many rows in one request (max 2000)", "PGRST100");

  const prefer = request.headers.get("Prefer") || "";
  const upsert = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1];
  const conflictCols = (url.searchParams.get("on_conflict") || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const c of conflictCols) if (!cols[c]) throw new ApiError(400, `column ${src.name}.${c} does not exist`, "42703");
  const conflictTarget = conflictCols.length ? ["school_id", ...conflictCols] : src.def.key.includes("school_id") ? ["school_id"] : src.def.key;

  const statements = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") throw new ApiError(400, "Each row must be an object", "PGRST102");
    checkKeys(src, row);
    if (src.name === "audit_logs") row.user_id = who.userId; // log entries are always the caller's own
    const full = { school_id: who.schoolId };
    for (const [c, meta] of Object.entries(cols)) {
      full[c] = toDb(meta, Object.prototype.hasOwnProperty.call(row, c) ? row[c] : defaultOf(meta));
    }
    const names = Object.keys(full);
    let sql = `INSERT INTO ${q(src.name)} (${names.map(q).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`;
    if (upsert) {
      const provided = Object.keys(row).filter((c) => cols[c] && c !== "id" && c !== "created_at" && !conflictTarget.includes(c));
      if (cols.updated_at && !provided.includes("updated_at")) provided.push("updated_at");
      sql +=
        upsert === "ignore" || !provided.length
          ? ` ON CONFLICT (${conflictTarget.map(q).join(", ")}) DO NOTHING`
          : ` ON CONFLICT (${conflictTarget.map(q).join(", ")}) DO UPDATE SET ${provided.map((c) => `${q(c)} = excluded.${q(c)}`).join(", ")}`;
    }
    statements.push(env.DB.prepare(sql).bind(...names.map((n) => full[n])));
  }
  try {
    // D1 runs a batch as one transaction: all rows are saved, or none.
    for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  } catch (e) {
    throw friendlyDbError(src, e) ?? e;
  }
  return new Response(null, { status: 201 });
}

async function handleUpdate(src, url, request, env, who) {
  const cols = writableColumns(src);
  if (src.def.canUpdate === false) throw new ApiError(403, `${src.name} cannot be changed`, "42501");
  const body = await readJson(request);
  checkKeys(src, body);
  const sets = [];
  const params = [];
  for (const [c, v] of Object.entries(body)) {
    if (c === "id" && src.def.virtualId) continue;
    sets.push(`${q(c)} = ?`);
    params.push(toDb(cols[c], v));
  }
  if (cols.updated_at && !("updated_at" in body)) {
    sets.push(`"updated_at" = ?`);
    params.push(nowIso());
  }
  if (!sets.length) return new Response(null, { status: 204 });
  const where = buildWhere(src, url, who.schoolId, params);
  try {
    await env.DB.prepare(`UPDATE ${q(src.name)} SET ${sets.join(", ")} WHERE ${where}`).bind(...params).run();
  } catch (e) {
    throw friendlyDbError(src, e) ?? e;
  }
  return new Response(null, { status: 204 });
}

async function handleDelete(src, url, env, who) {
  writableColumns(src);
  if (!src.def.canDelete(who.role)) throw new ApiError(403, "Only the school admin can delete these records", "42501");
  const params = [];
  const where = buildWhere(src, url, who.schoolId, params);
  await env.DB.prepare(`DELETE FROM ${q(src.name)} WHERE ${where}`).bind(...params).run();
  return new Response(null, { status: 204 });
}

export async function handleRest(request, env, table, who) {
  const url = new URL(request.url);
  const src = resolveSource(table);
  switch (request.method) {
    case "GET":
    case "HEAD":
      return handleSelect(src, url, request, env, who);
    case "POST":
      return handleInsert(src, url, request, env, who);
    case "PATCH":
      return handleUpdate(src, url, request, env, who);
    case "DELETE":
      return handleDelete(src, url, env, who);
    default:
      throw new ApiError(405, "Method not allowed", "PGRST117");
  }
}
