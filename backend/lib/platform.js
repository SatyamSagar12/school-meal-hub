// Platform overview for the app's owner (emails in the PLATFORM_ADMINS secret):
// how many schools and people use the app, and how active each school is.
// Read-only: it never shows or changes students' personal details.
//   GET /api/platform/overview
import { isPlatformAdmin } from "./auth.js";
import { ApiError, json } from "./http.js";

const DAY = 24 * 60 * 60 * 1000;
const since = (days) => new Date(Date.now() - days * DAY).toISOString();

async function one(env, sql, ...args) {
  return env.DB.prepare(sql).bind(...args).first();
}

export async function handlePlatform(request, env, path, who) {
  if (!isPlatformAdmin(env, who.email)) throw new ApiError(403, "Only the platform owner can see this");
  if (path !== "/api/platform/overview" || request.method !== "GET") throw new ApiError(404, "Not found");

  const d7 = since(7);
  const d30 = since(30);
  const today = new Date().toISOString().slice(0, 10);

  const totals = await one(
    env,
    `SELECT
       (SELECT COUNT(*) FROM schools) AS schools,
       (SELECT COUNT(*) FROM users) AS people,
       (SELECT COUNT(*) FROM students WHERE status = 'active') AS students,
       (SELECT COUNT(*) FROM users WHERE last_seen_at >= ?) AS people_active_7d,
       (SELECT COUNT(DISTINCT m.school_id) FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.last_seen_at >= ?) AS schools_active_7d,
       (SELECT COUNT(*) FROM schools WHERE created_at >= ?) AS schools_new_30d,
       (SELECT COUNT(*) FROM daily_expenses) AS meal_days,
       (SELECT COUNT(*) FROM daily_expenses WHERE expense_date = ?) AS meal_days_today,
       (SELECT COALESCE(SUM(present_count), 0) FROM daily_expenses WHERE expense_date >= ?) AS meals_30d`,
    d7,
    d7,
    d30,
    today,
    d30.slice(0, 10),
  );

  const { results: schools } = await env.DB.prepare(
    `SELECT s.id, s.name, s.created_at,
       (SELECT COUNT(*) FROM memberships m WHERE m.school_id = s.id) AS people,
       (SELECT COUNT(*) FROM students st WHERE st.school_id = s.id AND st.status = 'active') AS students,
       (SELECT MAX(u.last_seen_at) FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = s.id) AS last_seen_at,
       (SELECT MAX(expense_date) FROM daily_expenses e WHERE e.school_id = s.id) AS last_meal_date,
       (SELECT COUNT(*) FROM daily_expenses e WHERE e.school_id = s.id AND e.expense_date >= ?) AS meal_days_30d,
       (SELECT u.full_name FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.school_id = s.id AND m.role = 'admin' ORDER BY m.created_at LIMIT 1) AS admin_name,
       (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.school_id = s.id AND m.role = 'admin' ORDER BY m.created_at LIMIT 1) AS admin_email
     FROM schools s
     ORDER BY COALESCE(last_seen_at, s.created_at) DESC`,
  )
    .bind(d30.slice(0, 10))
    .all();

  const { results: signups } = await env.DB.prepare(
    `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS schools
       FROM schools WHERE created_at >= ? GROUP BY day ORDER BY day`,
  )
    .bind(d30)
    .all();

  return json({ generated_at: new Date().toISOString(), totals, schools, signups });
}
